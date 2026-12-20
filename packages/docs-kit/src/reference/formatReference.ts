import type { Documentation, SyntaxOnlyModuleNode } from '@mui/internal-typescript-api-extractor';
import type {
  AdditionalType,
  ReferenceConfig,
  ReferenceInput,
  ReferenceOrdering,
  ReferencePart,
  ReferenceReplacement,
  ReferenceRow,
  ReferenceSignature,
} from './referenceTypes.js';

type ModelExport = SyntaxOnlyModuleNode['exports'][number];

type ModelType = ModelExport['type'];

type ModelFunction = Extract<ModelType, { kind: 'function' }>;

type ModelCall = ModelFunction['callSignatures'][number];

type TypeParameter = Extract<ModelType, { kind: 'typeParameter' }>;

type TypeView = 'summary' | 'detail';

type Aliases = ReadonlyMap<string, string>;

interface FormatContext {
  formatExportName?: ReferenceConfig['formatExportName'];
  aliases: Aliases;
  publicNames?: Aliases;
  replacements: readonly ReferenceReplacement[];
}

interface PartContext extends FormatContext {
  ordering: ReferenceOrdering;
}

interface CallableContext extends PartContext {
  classNames: ReadonlySet<string>;
}

interface RowInput {
  name: string;
  type: ModelType;
  documentation?: Documentation;
  optional: boolean;
  defaultValue?: unknown;
  readonly?: boolean;
  isStatic?: boolean;
}

interface EnumMember {
  name: string;
  type: Extract<ModelType, { kind: 'literal' }>;
  documentation?: Documentation;
}

const FALLBACK_ORDER = '__EVERYTHING_ELSE__';
const enumSuffixes = { dataAttributes: 'DataAttributes', cssVariables: 'CssVariables' };

function order<T>(items: [string, T][], ranks: readonly string[] = []) {
  const fallback = ranks.includes(FALLBACK_ORDER) ? ranks.indexOf(FALLBACK_ORDER) : ranks.length;

  const rank = (name: string) => {
    const index = ranks.indexOf(name);

    return index < 0 ? fallback : index;
  };

  return items.sort(([left], [right]) => {
    if (left === right) {
      return 0;
    }

    return rank(left) - rank(right) || (left < right ? -1 : 1);
  });
}

function visible({ documentation }: { documentation?: Documentation }) {
  return (
    documentation?.visibility !== 'internal' &&
    documentation?.visibility !== 'private' &&
    !documentation?.hasTag('ignore')
  );
}

function description(
  documentation: Documentation | undefined,
  replacements: readonly ReferenceReplacement[],
) {
  return replacements.reduce(
    (result, { pattern, replacement, flags }) =>
      result.replace(new RegExp(pattern, flags), replacement),
    String(documentation?.description ?? ''),
  );
}

export function makeTypeAliases(
  modules: ReadonlyMap<string, readonly ModelExport[]>,
  formatExportName?: ReferenceConfig['formatExportName'],
) {
  const aliases = new Map<string, string>();

  for (const entries of modules.values()) {
    for (const entry of entries) {
      if (!entry.name.includes('.') || !entry.isPublic()) {
        continue;
      }

      const name = formatExportName?.(entry.name) ?? entry.name;
      aliases.set(entry.name, name);
      aliases.set(name.replaceAll('.', ''), name);
      const [namespace, ...rest] = name.split('.');

      if (rest.length > 1) {
        aliases.set(`${namespace}${rest[0]}.${rest.slice(1).join('.')}`, name);
      }

      if (entry.reexportedFrom && !aliases.has(entry.reexportedFrom)) {
        aliases.set(entry.reexportedFrom, name);
      }
    }
  }

  return aliases;
}

function formatAlias(text: string, aliases?: Aliases) {
  if (!aliases?.size) {
    return text;
  }

  return text.replace(/[\w$]+(?:\.[\w$]+)*/g, (name) => aliases.get(name) ?? name);
}

function stripUndefined(type: ModelType): readonly ModelType[] {
  return type.kind === 'union'
    ? type.types.filter((entry) => entry.kind !== 'intrinsic' || entry.intrinsic !== 'undefined')
    : [type];
}

function literalValue(value: EnumMember['type']['value']) {
  if (typeof value !== 'string') {
    return String(value);
  }

  const text: unknown = value.startsWith('"') && value.endsWith('"') ? JSON.parse(value) : value;

  if (typeof text !== 'string') {
    throw new Error('Expected the extracted literal to contain a string.');
  }

  return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n')}'`;
}

function formatGenerics(parameters: readonly TypeParameter[] | undefined, aliases: Aliases) {
  const generics = parameters
    ?.map((parameter) => {
      const bound = parameter.constraint
        ? ` extends ${formatType(parameter.constraint, aliases)}`
        : '';

      const initializer = parameter.defaultValue
        ? ` = ${formatType(parameter.defaultValue, aliases)}`
        : '';

      return `${parameter.name}${bound}${initializer}`;
    })
    .join(', ');

  return generics ? `<${generics}>` : '';
}

function formatSignature(signature: ModelCall, aliases: Aliases, view: TypeView) {
  const generics = formatGenerics(signature.typeParameters, aliases);

  const parameters = signature.parameters
    .map(
      (parameter) =>
        `${parameter.name}${parameter.optional ? '?' : ''}: ${formatType(parameter.type, aliases, parameter.optional ? 'optional' : undefined, view)}`,
    )
    .join(', ');

  return `${generics}(${parameters}) => ${formatType(signature.returnValueType, aliases, undefined, view)}`;
}

function isLiteralUnion(type: ModelType): boolean {
  if (type.kind !== 'union') {
    return false;
  }

  const [first, second] = type.types;

  if (
    type.types.length === 2 &&
    first.kind === 'union' &&
    second.kind === 'intrinsic' &&
    second.intrinsic === 'undefined'
  ) {
    return isLiteralUnion(first);
  }

  return type.types.every((member) => member.kind === 'literal');
}

function displayName(type: ModelType, view: TypeView = 'summary') {
  if (type.kind === 'array') {
    return undefined;
  }

  if (
    type.kind === 'function' &&
    type.callSignatures.length === 1 &&
    (view === 'detail' || type.typeName?.typeArguments?.length)
  ) {
    return undefined;
  }

  if (view === 'detail' && isLiteralUnion(type)) {
    return undefined;
  }

  return 'typeName' in type ? type.typeName : undefined;
}

function unionMembers(member: ModelType, aliases: Aliases): readonly ModelType[] {
  if (member.kind === 'typeParameter' && member.constraint && aliases.has(member.name)) {
    const bound = member.constraint;

    return bound.kind === 'union' && bound.typeName ? [bound] : stripUndefined(bound);
  }

  return [member];
}

function formatType(
  type: ModelType,
  aliases: Aliases,
  mode?: 'optional' | 'declaration',
  view: TypeView = 'summary',
): string {
  const typeName = mode === 'declaration' ? undefined : displayName(type, view);

  if (typeName) {
    const { name, namespaces = [], typeArguments = [] } = typeName;
    const qualified = [...namespaces, name].join('.');
    const args = typeArguments.some((arg) => arg.equalToDefault === false) ? typeArguments : [];

    const suffix = args.length
      ? `<${args.map(({ type: argument }) => formatType(argument, aliases, undefined, view)).join(', ')}>`
      : '';

    return `${aliases.get(qualified) ?? qualified}${suffix}`;
  }

  if (type.kind === 'union' || type.kind === 'intersection') {
    const members =
      type.kind === 'union'
        ? (mode === 'optional' ? stripUndefined(type) : type.types).flatMap((member) =>
            unionMembers(member, aliases),
          )
        : type.types;

    const parts = members.map((member) => {
      const rendered = formatType(member, aliases, undefined, view);

      const grouped =
        !displayName(member, view) &&
        (member.kind === 'function' || (type.kind === 'intersection' && member.kind === 'union'));

      return grouped ? `(${rendered})` : rendered;
    });

    // TypeScript can reorder structural unions after an incremental edit.
    if (
      view === 'summary' &&
      type.kind === 'union' &&
      members.every((item) => ['object', 'intersection', 'external'].includes(item.kind))
    ) {
      parts.sort();
    }

    return [...new Set(parts)].join(type.kind === 'union' ? ' | ' : ' & ') || 'undefined';
  }

  if (type.kind === 'literal') {
    return literalValue(type.value);
  }

  if (type.kind === 'object' && !type.propertiesOmitted && type.properties.length) {
    return formatObject(type, aliases, 'inline', view);
  }

  if (type.kind === 'function') {
    return type.callSignatures
      .map((signature) => formatSignature(signature, aliases, view))
      .join(' | ');
  }

  if (type.kind === 'array') {
    const item = formatType(type.elementType, aliases, undefined, view);

    const groupItem =
      !displayName(type.elementType, view) &&
      ['union', 'intersection', 'function'].includes(type.elementType.kind);

    return `${type.isReadonly ? 'readonly ' : ''}${groupItem ? `(${item})` : item}[]`;
  }

  const text =
    mode === 'declaration' && 'typeName' in type && type.typeName
      ? String({ ...type, typeName: undefined, toString: type.toString })
      : String(type);

  return formatAlias(text, aliases);
}

function makeRow(entry: RowInput, owner: string, context: FormatContext): ReferenceRow {
  const { aliases, replacements } = context;
  const doc = entry.documentation;
  const defaultValue = entry.defaultValue ?? doc?.defaultValue;
  const override = doc?.getTagValue('type');
  const mode = entry.optional ? 'optional' : undefined;
  const type = override ?? formatType(entry.type, aliases, mode);
  const detailedType = override ?? formatType(entry.type, aliases, mode, 'detail');

  return {
    id: `${owner}-${entry.name}`,
    name: entry.name,
    type,
    detailedType: detailedType === type ? undefined : detailedType,
    optional: entry.optional,
    description: formatAlias(description(doc, replacements), context.publicNames),
    defaultValue: defaultValue === undefined ? undefined : String(defaultValue),
    example: doc?.getTagValue('example'),
    readonly: entry.readonly,
    isStatic: entry.isStatic,
  };
}

function rows(
  entries: readonly RowInput[],
  owner: string,
  context: FormatContext,
  rank?: readonly string[],
): Record<string, ReferenceRow> {
  const items = entries.flatMap<[string, ReferenceRow]>((entry) =>
    visible(entry) ? [[entry.name, makeRow(entry, owner, context)]] : [],
  );

  return Object.fromEntries(rank ? order(items, rank) : items);
}

function enumMembers(
  exports: readonly ModelExport[],
  name: string,
  originalName: string,
  category: keyof typeof enumSuffixes,
) {
  const suffix = enumSuffixes[category];
  const publicPrefix = `${name.replaceAll('.', '')}${suffix}.`;
  const publicMembers = exports.filter((entry) => entry.name.startsWith(publicPrefix));

  if (publicMembers.length) {
    return publicMembers;
  }

  const originalPrefix = `${originalName}${suffix}.`;

  return exports.filter((entry) => entry.name.startsWith(originalPrefix));
}

function getEnums(
  entries: readonly ModelExport[],
  owner: string,
  category: keyof typeof enumSuffixes,
  context: PartContext,
): Record<string, ReferenceRow> {
  return Object.fromEntries(
    order(
      entries.flatMap<[string, ReferenceRow]>((entry) => {
        if (!entry.isPublic() || entry.type.kind !== 'literal') {
          return [];
        }

        if (typeof entry.type.value !== 'string') {
          throw new Error(`Expected "${entry.name}" to contain a string literal.`);
        }

        const value: unknown = JSON.parse(entry.type.value);

        if (typeof value !== 'string') {
          throw new Error(`Expected "${entry.name}" to contain a string literal.`);
        }

        const defaultValue = entry.documentation?.defaultValue;

        return [
          [
            value,
            {
              id: `${owner}-${value}`,
              name: value,
              type: entry.documentation?.getTagValue('type'),
              description: description(entry.documentation, context.replacements),
              defaultValue: typeof defaultValue === 'string' ? defaultValue : undefined,
            },
          ],
        ];
      }),
      context.ordering[category],
    ),
  );
}

type ObjectType = Extract<ModelType, { kind: 'object' }>;

interface ObjectMembers {
  properties: readonly RowInput[];
  indexSignature?: ObjectType['indexSignature'];
}

function formatObject(
  type: ObjectMembers,
  aliases: Aliases,
  mode: 'inline' | 'declaration',
  view: TypeView = 'detail',
) {
  const properties = type.properties.filter(visible).map((entry) => {
    const doc = entry.documentation?.description?.replaceAll('*/', '* /');

    const modifier = entry.optional ? '?' : '';
    const text = formatType(entry.type, aliases, entry.optional ? 'optional' : undefined, view);
    const property = `${entry.readonly ? 'readonly ' : ''}${entry.name}${modifier}: ${text}`;

    if (mode === 'inline') {
      return property;
    }

    const comment = doc?.includes('\n')
      ? `  /**\n   * ${doc.replaceAll('\n', '\n   * ')}\n   */\n`
      : `  /** ${doc} */\n`;

    return `${doc ? comment : ''}  ${property};`;
  });

  if (type.indexSignature) {
    const { keyName = 'key', keyType, valueType } = type.indexSignature;
    const index = `[${keyName}: ${keyType}]: ${formatType(valueType, aliases)}`;
    properties.push(mode === 'inline' ? index : `  ${index};`);
  }

  if (mode === 'inline') {
    return `{ ${properties.join('; ')} }`;
  }

  return properties.length === 0 ? '{}' : `{\n${properties.join('\n')}\n}`;
}

function formatObjectUnion(type: Extract<ModelType, { kind: 'union' }>, aliases: Aliases) {
  const variants: ObjectMembers[] = [];

  for (const member of type.types) {
    if (
      (member.kind !== 'object' && member.kind !== 'intersection') ||
      !member.properties?.length ||
      ('indexSignature' in member && member.indexSignature)
    ) {
      return undefined;
    }

    variants.push({ properties: member.properties });
  }

  if (variants.length < 2) {
    return undefined;
  }

  const shared = variants[0].properties.filter((prop) =>
    variants.every(({ properties }) =>
      properties.some(
        (other) =>
          other.name === prop.name &&
          other.optional === prop.optional &&
          other.readonly === prop.readonly &&
          String(other.type) === String(prop.type),
      ),
    ),
  );

  if (
    shared.length < 2 ||
    variants.every((variant) => variant.properties.length === shared.length)
  ) {
    return variants.map((variant) => formatObject(variant, aliases, 'inline')).join(' | ');
  }

  const common = new Set(shared.map((prop) => prop.name));

  const union = variants.map((variant) => {
    const properties = variant.properties.filter((prop) => !common.has(prop.name));

    return formatObject({ properties }, aliases, 'inline');
  });

  return `(${union.join(' | ')}) & ${formatObject({ properties: shared }, aliases, 'declaration')}`;
}

function declaration(entry: ModelExport, context: FormatContext) {
  const { type } = entry;
  const name = entry.name.replaceAll('.', '');
  const typeName = 'typeName' in type ? type.typeName : undefined;

  const parameters = typeName?.typeArguments
    ?.map((argument) => argument.type)
    .filter((argument) => argument.kind === 'typeParameter');

  const generic = formatGenerics(parameters, context.aliases);

  if (type.kind === 'object' && !type.propertiesOmitted) {
    return `type ${name}${generic} = ${formatObject(type, context.aliases, 'declaration')};`;
  }

  const union = type.kind === 'union' ? formatObjectUnion(type, context.aliases) : undefined;
  const text = union ?? formatType(type, context.aliases, 'declaration');

  return text ? `type ${name}${generic} = ${text};` : undefined;
}

function rawType(entry: ModelExport, context: FormatContext, partName?: string): AdditionalType {
  const name = context.formatExportName?.(entry.name) ?? entry.name;
  const label = partName?.includes('.') ? name.slice(name.indexOf('.') + 1) : name;
  const id = label.toLowerCase();
  const suffix = name.split('.').at(-1);

  return {
    id,
    name,
    label,
    aliases: [entry.name, name.replaceAll('.', '')],
    code: suffix === 'Props' && partName ? undefined : declaration(entry, context),
    reExportOf: suffix === 'Props' && partName ? partName : undefined,
  };
}

function enumTypes(exports: readonly ModelExport[]): AdditionalType[] {
  const grouped = new Map<string, EnumMember[]>();

  for (const entry of exports) {
    if (entry.type.kind !== 'literal' || !entry.isPublic()) {
      continue;
    }

    const [group, member] = entry.name.split('.');

    if (!member || !Object.values(enumSuffixes).some((suffix) => group.endsWith(suffix))) {
      continue;
    }

    const members = grouped.get(group) ?? [];
    members.push({ name: member, type: entry.type, documentation: entry.documentation });
    grouped.set(group, members);
  }

  return Array.from(grouped, ([name, members]) => ({
    id: name.toLowerCase(),
    name,
    label: name,
    aliases: [],
    code: `declare namespace ${name} {\n${members
      .map((entry) => {
        const prose = entry.documentation?.description?.replaceAll('*/', '* /');

        const tags =
          entry.documentation?.tags.map(({ name: tag, value }) => `@${tag} ${value ?? ''}`) ?? [];

        const lines = [...(prose?.split('\n') ?? []), ...tags];
        let doc = '';

        if (lines.length > 1) {
          doc = `  /**\n${lines.map((line) => `   * ${line}`).join('\n')}\n   */\n`;
        } else if (lines.length === 1) {
          doc = `  /** ${lines[0]} */\n`;
        }

        const value = literalValue(entry.type.value);

        return `${doc}  const ${entry.name}: ${value};`;
      })
      .join('\n')}\n}`,
  }));
}

function getAdditional(
  entry: ModelExport | undefined,
  exports: readonly ModelExport[],
  context: PartContext,
  scope: 'part' | 'module',
) {
  const partName = entry && (context.formatExportName?.(entry.name) ?? entry.name);
  const prefix = entry ? `${entry.name}.` : '';

  const others = exports.filter(
    (candidate) => candidate.isType && !candidate.isValue && candidate.isPublic(),
  );

  const titled =
    scope === 'part'
      ? others.filter((candidate) => candidate.name.startsWith(prefix))
      : others.filter(
          (candidate) =>
            !candidate.name.includes('.') &&
            !context.aliases.has(candidate.name) &&
            !(
              candidate.name.endsWith('Props') &&
              exports.some((item) => item.isValue && `${item.name}Props` === candidate.name)
            ),
        );

  return order(
    titled.map((item) => [item.name.slice(prefix.length), item]),
    context.ordering.typeSuffixes,
  ).map(([, item]) => rawType(item, context, partName));
}

function getCallable(
  type: Pick<ModelFunction, 'callSignatures'>,
  name: string,
  context: CallableContext,
) {
  const signatures: ReferenceSignature[] = type.callSignatures.map((signature) => {
    const { parameters, returnValueType } = signature;
    const aliases = new Map(context.aliases);

    for (const parameter of signature.typeParameters ?? []) {
      if (parameter.constraint && displayName(parameter.constraint)) {
        aliases.set(parameter.name, formatType(parameter.constraint, aliases));
      }
    }

    const local = { ...context, aliases };

    const object =
      parameters.length === 1 &&
      parameters[0].type.kind === 'object' &&
      parameters[0].type.properties.length > 0
        ? parameters[0].type
        : undefined;

    const expandedProperties = object ? rows(object.properties, name, local) : undefined;

    const returnType = formatType(returnValueType, aliases);
    const isClassReturn = context.classNames.has(returnType.split('<')[0]);

    return {
      parameters: parameters.map((parameter) => makeRow(parameter, name, local)),
      expandedTypeName: object?.typeName
        ? formatAlias(String(object.typeName), aliases)
        : undefined,
      expandedProperties,
      returnValue: {
        type: returnType,
        properties:
          !isClassReturn &&
          returnValueType.kind === 'object' &&
          returnValueType.properties.length > 0
            ? rows(returnValueType.properties, name, local)
            : undefined,
      },
    };
  });

  return { signatures };
}

function propAliases(
  type: Extract<ModelType, { kind: 'component' }>,
  originalName: string,
  name: string,
  additionalTypes: readonly AdditionalType[],
  aliases: Aliases,
  propParameterTypes: ReferenceConfig['propParameterTypes'],
) {
  const local = new Map(aliases);
  local.set('React.ReactElement', 'ReactElement');

  for (const parameter of type.typeParameters ?? []) {
    if (parameter.constraint) {
      local.set(parameter.name, formatType(parameter.constraint, aliases, 'optional'));
    }
  }

  for (const item of additionalTypes) {
    const suffix = item.name.slice(name.length);
    local.set(`${originalName}${suffix}`, item.name);
    local.set(`${originalName}${suffix.replaceAll('.', '')}`, item.name);
  }

  for (const prop of type.props) {
    const parameterTypes = propParameterTypes?.[prop.name];
    const members = prop.type.kind === 'union' ? prop.type.types : [prop.type];

    for (const member of members) {
      if (member.kind === 'typeParameter' && member.constraint) {
        local.set(member.name, formatType(member.constraint, aliases, 'optional'));
      }

      if (!parameterTypes || member.kind !== 'function') {
        continue;
      }

      for (const parameter of member.callSignatures[0]?.parameters ?? []) {
        const suffix = parameterTypes[parameter.name];
        const source = displayName(parameter.type);

        if (suffix && source && additionalTypes.some((item) => item.name === `${name}.${suffix}`)) {
          local.set(String(source), `${name}.${suffix}`);
        }
      }
    }
  }

  return local;
}

export function getModuleTypes(
  exports: readonly ModelExport[],
  aliases: Aliases,
  config: ReferenceConfig,
  parts: ReadonlyMap<string, ReferencePart>,
): AdditionalType[] {
  const context = {
    aliases,
    formatExportName: config.formatExportName,
    ordering: config.ordering ?? {},
    replacements: config.descriptionReplacements ?? [],
  };

  const rendered = new Set(
    Array.from(parts.values()).flatMap((part) => part.additionalTypes.map((entry) => entry.name)),
  );

  return [...enumTypes(exports), ...getAdditional(undefined, exports, context, 'module')]
    .filter((entry) => !rendered.has(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name, 'en'));
}

export function createPart(
  entry: ModelExport | undefined,
  exports: readonly ModelExport[],
  aliases: Aliases,
  config: ReferenceConfig,
  reference: Pick<ReferenceInput, 'name' | 'part'>,
): ReferencePart {
  const publicNames = new Map<string, string>();

  for (const item of exports) {
    if (!item.isType || item.isValue || !item.isPublic() || item.name.includes('.')) {
      continue;
    }

    const source = item.reexportedFrom ?? displayName(item.type)?.name;

    if (source && source !== item.name) {
      publicNames.set(source, item.name);
    }
  }

  const context = {
    publicNames,
    aliases,
    classNames: new Set(exports.flatMap((item) => (item.type.kind === 'class' ? [item.name] : []))),
    formatExportName: config.formatExportName,
    ordering: config.ordering ?? {},
    replacements: config.descriptionReplacements ?? [],
  };

  const additionalTypes = entry ? getAdditional(entry, exports, context, 'part') : [];

  if (!entry || (!reference.name && !reference.part)) {
    additionalTypes.push(
      ...enumTypes(exports),
      ...getAdditional(undefined, exports, context, 'module'),
    );
  }

  if (!entry) {
    return { kind: 'additional', name: '', aliases: [], additionalTypes };
  }

  const { type } = entry;
  const name = context.formatExportName?.(entry.name) ?? entry.name;
  const originalName = entry.reexportedFrom ?? entry.name;

  const common = {
    name,
    aliases: [...new Set([entry.name, originalName])],
    description: description(entry.documentation, context.replacements),
    additionalTypes,
  };

  if (type.kind === 'component') {
    const local = propAliases(
      type,
      originalName,
      name,
      additionalTypes,
      aliases,
      config.propParameterTypes,
    );

    const declared = exports.find((item) => item.name === `${entry.name}.Props`)?.type;

    const props = rows(
      type.props.filter(
        (prop) =>
          declared?.kind !== 'object' ||
          declared.propertiesOmitted ||
          declared.properties.some((item) => item.name === prop.name),
      ),
      entry.name.replace('.', ''),
      { ...context, aliases: local },
      context.ordering.props,
    );

    return {
      ...common,
      kind: 'component',
      props,
      dataAttributes: getEnums(
        enumMembers(exports, entry.name, originalName, 'dataAttributes'),
        name,
        'dataAttributes',
        context,
      ),
      cssVariables: getEnums(
        enumMembers(exports, entry.name, originalName, 'cssVariables'),
        name,
        'cssVariables',
        context,
      ),
    };
  }

  if (type.kind === 'class') {
    return {
      ...common,
      kind: 'class',
      constructorParameters:
        type.constructSignatures[0]?.parameters.map((parameter) =>
          makeRow(parameter, name, context),
        ) ?? [],
      properties: rows(type.properties, name, context),
      methods: Object.fromEntries(
        type.methods.filter(visible).map((method) => [
          method.name,
          {
            id: `${name}-${method.name}`,
            name: method.name,
            isStatic: method.isStatic,
            description: description(method.documentation, context.replacements),
            ...getCallable(method, name, context),
            returnValueDescription: method.documentation?.getTagValue('returns'),
          },
        ]),
      ),
    };
  }

  if (type.kind === 'function') {
    const local = new Map([...aliases, ...publicNames]);

    return {
      ...common,
      kind: 'function',
      ...getCallable(type, name.replace('.', ''), { ...context, aliases: local }),
    };
  }

  throw new Error(`Unsupported reference export "${entry.name}".`);
}
