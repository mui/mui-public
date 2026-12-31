import ts from 'typescript';
import type { Documentation, ResolvedModuleNode } from '@mui/internal-typescript-api-extractor';
import type {
  AdditionalType,
  ReferenceConfig,
  ReferenceOrdering,
  ReferencePart,
  ReferenceReplacement,
  ReferenceRow,
  ReferenceSignature,
} from './referenceTypes.js';

type ModelExport = ResolvedModuleNode['exports'][number];

type ModelType = ModelExport['type'];

type ModelFunction = Extract<ModelType, { kind: 'function' }>;

type ModelCall = ModelFunction['callSignatures'][number];

type ModelClass = Extract<ModelType, { kind: 'class' }>;

type TypeParameter = Extract<ModelType, { kind: 'typeParameter' }>;

type TypeView = 'summary' | 'detail' | 'inlineCallbacks';

type Aliases = ReadonlyMap<string, string>;

interface FormatContext {
  formatExportName?: ReferenceConfig['formatExportName'];
  aliases: Aliases;
  publicNames: Aliases;
  sharedLabels: ReadonlySet<string>;
  propParameterTypes?: ReferenceConfig['propParameterTypes'];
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

const builtinNamespaces = new Set(['React', 'JSX', 'HTML', 'CSS', 'SVG']);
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

export function isPart(entry: ModelExport) {
  return (
    entry.isValue &&
    entry.isPublic() &&
    ['component', 'function', 'class'].includes(entry.type.kind)
  );
}

function getExamples(doc?: Documentation) {
  const examples = doc?.tags.flatMap(({ name, value }) =>
    name === 'example' && value ? [value] : [],
  );

  return examples?.length ? examples : undefined;
}

function linkUrl(url: string, label?: string) {
  const host = URL.parse(url)?.hostname.replace(/^www\./, '');

  return `[${label || host || url}](${url})`;
}

function seeAlso(doc?: Documentation) {
  const lines = doc?.tags.flatMap(({ name, value }) => {
    if (name !== 'see' || !value?.trim()) {
      return [];
    }

    const text = value
      .trim()
      .replace(/\{@link\s+([^|}\s]+)(?:\s*\|\s*([^}]+))?\}/g, (_, url: string, label?: string) =>
        linkUrl(url, label),
      )
      .replace(/^https?:\/\/\S+/, (url) => linkUrl(url));

    return [`- See ${text}`];
  });

  return lines?.join('\n') || undefined;
}

function description(doc: Documentation | undefined, context: FormatContext) {
  const text = ts.getTextOfJSDocComment(doc?.description) ?? '';

  const linked = text.replace(
    /\{@link(?:code|plain)?\s+([^|}\s]+)(?:\s*\|?\s*([^}]*))?\}/g,
    (_, symbol: string, label?: string) => {
      if (/^https?:\/\//.test(symbol)) {
        return linkUrl(symbol, label);
      }

      const name = context.publicNames.get(symbol);
      const code = label || `\`${name ?? symbol}\``;

      if (!name) {
        return code;
      }

      const [parent] = name.split('.');
      const short = withoutNamespace(name);
      const isFull = context.publicNames.has(parent) || context.sharedLabels.has(short);
      const target = isFull ? name : short;

      return `[${code}](#${target.toLowerCase()})`;
    },
  );

  return context.replacements.reduce(
    (result, { pattern, replacement, flags }) =>
      result.replace(new RegExp(pattern, flags), replacement),
    formatAlias(linked, context.publicNames),
  );
}

export function makeTypeAliases(
  entries: readonly ModelExport[],
  formatExportName?: ReferenceConfig['formatExportName'],
) {
  const aliases = new Map<string, string>();
  const names = new Set(entries.map((entry) => entry.name));

  for (const entry of entries) {
    if (!entry.name.includes('.') || !entry.isPublic()) {
      continue;
    }

    const name = formatExportName?.(entry.name) ?? entry.name;
    const flat = entry.name.replaceAll('.', '');
    const [namespace, ...rest] = entry.name.split('.');

    if (rest.length > 1) {
      aliases.set(`${namespace}${rest[0]}.${rest.slice(1).join('.')}`, name);
    }

    if (!aliases.has(entry.name)) {
      aliases.set(entry.name, name);
      aliases.set(flat, name);
    }
  }

  for (const entry of entries) {
    if (!entry.isPublic()) {
      continue;
    }

    const name = aliases.get(entry.name) ?? entry.name;

    const sources = [entry.reexportedFrom];

    if (aliases.has(entry.name)) {
      for (const base of entry.extendsTypes ?? []) {
        sources.push(base.name, base.resolvedName);
      }
    }

    for (const source of sources) {
      if (source && !names.has(source) && !aliases.has(source)) {
        aliases.set(source, name);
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

function formatSignature(
  signature: ModelCall,
  aliases: Aliases,
  view: TypeView,
  separator: ' => ' | ': ' = ' => ',
) {
  const generics = formatGenerics(signature.typeParameters, aliases);

  const parameters = signature.parameters
    .map((parameter) => {
      const { type, optional } = parameter;

      const input =
        type.kind === 'typeParameter' && type.constraint && !generics ? type.constraint : type;

      const text = formatType(input, aliases, optional ? 'optional' : undefined, view);

      return `${parameter.name}${optional ? '?' : ''}: ${text}`;
    })
    .join(', ');

  return `${generics}(${parameters})${separator}${formatType(signature.returnValueType, aliases, undefined, view)}`;
}

function isSimpleUnion(type: ModelType): boolean {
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
    return isSimpleUnion(first);
  }

  return type.types.every((member) => member.kind === 'literal' || member.kind === 'intrinsic');
}

function displayName(type: ModelType, view: TypeView = 'summary', aliases?: Aliases) {
  if (type.kind === 'array') {
    return undefined;
  }

  if (type.kind === 'function' && type.callSignatures.length === 1 && view !== 'summary') {
    return undefined;
  }

  const typeName = 'typeName' in type ? type.typeName : undefined;

  if (!typeName || view === 'summary' || !isSimpleUnion(type)) {
    return typeName;
  }

  const { name, namespaces = [] } = typeName;
  const isDocumented = aliases?.has([...namespaces, name].join('.'));

  return view === 'inlineCallbacks' && isDocumented ? typeName : undefined;
}

function unionMembers(member: ModelType, aliases: Aliases): readonly ModelType[] {
  if (member.kind === 'typeParameter' && member.constraint && aliases.has(member.name)) {
    const bound = member.constraint;

    const isPublic = bound.kind === 'union' && aliases.has(bound.typeName?.name ?? '');

    return isPublic ? [bound] : stripUndefined(bound);
  }

  return [member];
}

function formatType(
  type: ModelType,
  aliases: Aliases,
  mode?: 'optional' | 'declaration',
  view: TypeView = 'summary',
): string {
  const typeName = mode === 'declaration' ? undefined : displayName(type, view, aliases);

  if (type.kind === 'typeOperator' && type.resolutionKind === 'exact' && !typeName) {
    const operand = displayName(type.type);

    if (operand?.namespaces?.some((name) => builtinNamespaces.has(name))) {
      return `${type.operator} ${operand}`;
    }

    return formatType(type.resolvedType, aliases, undefined, view);
  }

  if (typeName) {
    if (typeName.name === 'ReactElement' && typeName.namespaces?.[0] === 'React') {
      return 'ReactElement';
    }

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
        !displayName(member, view, aliases) &&
        (member.kind === 'function' || (type.kind === 'intersection' && member.kind === 'union'));

      return grouped ? `(${rendered})` : rendered;
    });

    // TypeScript can reorder structural unions after an incremental edit.
    if (
      view === 'summary' &&
      type.kind === 'union' &&
      members.every(
        (item) =>
          ['object', 'intersection', 'external'].includes(item.kind) ||
          (item.kind === 'array' && item.elementType.kind === 'object'),
      )
    ) {
      parts.sort();
    }

    return [...new Set(parts)].join(type.kind === 'union' ? ' | ' : ' & ') || 'undefined';
  }

  if (type.kind === 'literal') {
    return literalValue(type.value);
  }

  if (type.kind === 'object' && !type.propertiesOmitted) {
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
      !displayName(type.elementType, view, aliases) &&
      ['union', 'intersection', 'function', 'object'].includes(type.elementType.kind);

    return `${type.isReadonly ? 'readonly ' : ''}${groupItem ? `(${item})` : item}[]`;
  }

  if (type.kind === 'tuple') {
    const items = type.types.map((item) => formatType(item, aliases, undefined, view));

    return `${type.isReadonly ? 'readonly ' : ''}[${items.join(', ')}]`;
  }

  const text =
    mode === 'declaration' && 'typeName' in type && type.typeName
      ? String({ ...type, typeName: undefined, toString: type.toString })
      : String(type);

  return formatAlias(text, aliases);
}

function makeRow(entry: RowInput, owner: string, context: FormatContext): ReferenceRow {
  const { aliases } = context;
  const doc = entry.documentation;
  const defaultValue = entry.defaultValue ?? doc?.defaultValue;
  const override = doc?.getTagValue('type');
  const mode = entry.optional ? 'optional' : undefined;
  const view = context.propParameterTypes?.[entry.name] ? 'inlineCallbacks' : 'summary';
  const text = formatType(entry.type, aliases, mode, view);

  const type =
    override ?? (entry.type.kind === 'function' && !entry.type.typeName ? `(${text})` : text);

  const detailedType = override ?? formatType(entry.type, aliases, mode, 'detail');

  return {
    id: `${owner}-${entry.name}`,
    name: entry.name,
    type,
    detailedType: detailedType === type ? undefined : detailedType,
    optional: entry.optional,
    description: description(doc, context),
    defaultValue: defaultValue === undefined ? undefined : String(defaultValue),
    examples: getExamples(doc),
    see: seeAlso(doc),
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
              description: description(entry.documentation, context),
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
  methods?: ModelClass['methods'];
  indexSignature?: ObjectType['indexSignature'];
}

function propertyComment(doc?: Documentation) {
  if (!doc) {
    return '';
  }

  const lines = ts.getTextOfJSDocComment(doc.description)?.split('\n') ?? [];

  if (doc.defaultValue !== undefined) {
    lines.push(`@default ${String(doc.defaultValue)}`);
  }

  for (const { name, value } of doc.tags) {
    lines.push(value ? `@${name} ${value}` : `@${name}`);
  }

  const text = lines.join('\n').replaceAll('*/', '* /');

  if (!text) {
    return '';
  }

  if (!text.includes('\n')) {
    return `  /** ${text} */\n`;
  }

  const body = text.split('\n').map((line) => `   * ${line}`.trimEnd());

  return `  /**\n${body.join('\n')}\n   */\n`;
}

function formatObject(
  type: ObjectMembers,
  aliases: Aliases,
  mode: 'inline' | 'declaration',
  view: TypeView = 'inlineCallbacks',
) {
  const properties = type.properties.filter(visible).map((entry) => {
    const modifier = entry.optional ? '?' : '';
    const text = formatType(entry.type, aliases, entry.optional ? 'optional' : undefined, view);
    const property = `${entry.readonly ? 'readonly ' : ''}${entry.name}${modifier}: ${text}`;

    if (mode === 'inline') {
      return property;
    }

    return `${propertyComment(entry.documentation)}  ${property};`;
  });

  for (const method of type.methods?.filter(visible) ?? []) {
    const overloads = method.callSignatures.map(
      (signature) => `  ${method.name}${formatSignature(signature, aliases, view, ': ')};`,
    );

    properties.push(`${propertyComment(method.documentation)}${overloads.join('\n')}`);
  }

  if (type.indexSignature) {
    const { keyName = 'key', keyType, valueType } = type.indexSignature;
    const index = `[${keyName}: ${keyType}]: ${formatType(valueType, aliases)}`;
    properties.push(mode === 'inline' ? index : `  ${index};`);
  }

  if (mode === 'inline') {
    return properties.length ? `{ ${properties.join('; ')} }` : '{}';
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

function classDeclaration(type: ModelClass, name: string, aliases: Aliases) {
  const properties = type.properties.filter((entry) => !entry.isStatic);
  const methods = type.methods.filter((entry) => !entry.isStatic);

  // `{}` would accept any value, but a class without public members doesn't.
  if (![...properties, ...methods].some(visible)) {
    return undefined;
  }

  const parameters = type.typeParameters?.map((parameter) => parameter.name).join(', ');
  const generic = parameters ? `<${parameters}>` : '';

  return `type ${name}${generic} = ${formatObject({ properties, methods }, aliases, 'declaration')};`;
}

function declaration(entry: ModelExport, context: FormatContext) {
  const { type } = entry;

  // The extractor names an external type after its alias. The generator adds the source.
  if (type.kind === 'external') {
    return undefined;
  }

  const name = entry.name.replaceAll('.', '');

  if (type.kind === 'class') {
    return classDeclaration(type, name, context.publicNames);
  }

  const typeName = 'typeName' in type ? type.typeName : undefined;

  const parameters = typeName?.typeArguments
    ?.map((argument) => argument.type)
    .filter((argument) => argument.kind === 'typeParameter');

  const generic = formatGenerics(parameters, context.publicNames);

  if (type.kind === 'object' && !type.propertiesOmitted) {
    return `type ${name}${generic} = ${formatObject(type, context.publicNames, 'declaration')};`;
  }

  const union = type.kind === 'union' ? formatObjectUnion(type, context.publicNames) : undefined;
  const text = union ?? formatType(type, context.publicNames, 'declaration', 'inlineCallbacks');

  return text ? `type ${name}${generic} = ${text};` : undefined;
}

function withoutNamespace(name: string) {
  return name.slice(name.indexOf('.') + 1);
}

function rawType(
  entry: ModelExport,
  context: FormatContext,
  isShort: boolean,
  partName?: string,
): AdditionalType {
  const name = context.formatExportName?.(entry.name) ?? entry.name;
  const label = isShort ? withoutNamespace(name) : name;
  const id = label.toLowerCase();
  const suffix = name.split('.').at(-1);

  return {
    id,
    name,
    label,
    aliases: [entry.name, name.replaceAll('.', '')],
    description: description(entry.documentation, context) || undefined,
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
        const doc = propertyComment(entry.documentation);
        const value = literalValue(entry.type.value);

        return `${doc}  const ${entry.name}: ${value};`;
      })
      .join('\n')}\n}`,
  }));
}

function isTypeOnly(entry: ModelExport) {
  return entry.isType && !entry.isValue && entry.isPublic();
}

/** Types that belong to no part. */
function getModuleEntries(exports: readonly ModelExport[], aliases: Aliases) {
  // A part such as Menu.Trigger can also be exported flat, as MenuTrigger.
  const owners = exports
    .filter(isPart)
    .flatMap(({ name }) => [`${name}.`, `${name.replaceAll('.', '')}.`]);

  const hasOwner = (name: string) => owners.some((owner) => name.startsWith(owner));

  return exports.filter(
    (candidate) =>
      isTypeOnly(candidate) &&
      (candidate.name.includes('.') ? !hasOwner(candidate.name) : !aliases.has(candidate.name)) &&
      !(
        candidate.name.endsWith('Props') &&
        exports.some((item) => item.isValue && `${item.name}Props` === candidate.name)
      ),
  );
}

/** Labels that need the namespace, because several module types would share them. */
function findSharedLabels(
  exports: readonly ModelExport[],
  aliases: Aliases,
  formatExportName?: ReferenceConfig['formatExportName'],
) {
  const labels = new Set<string>();
  const shared = new Set<string>();

  for (const { name } of getModuleEntries(exports, aliases)) {
    const label = withoutNamespace(formatExportName?.(name) ?? name);

    if (labels.has(label)) {
      shared.add(label);
    }

    labels.add(label);
  }

  return shared;
}

function getAdditional(
  entry: ModelExport | undefined,
  exports: readonly ModelExport[],
  context: PartContext,
) {
  const partName = entry && (context.formatExportName?.(entry.name) ?? entry.name);
  const prefix = entry ? `${entry.name}.` : '';

  const titled = entry
    ? exports.filter((item) => isTypeOnly(item) && item.name.startsWith(prefix))
    : getModuleEntries(exports, context.aliases);

  const isShort = (item: ModelExport) =>
    partName
      ? partName.includes('.')
      : !context.sharedLabels.has(
          withoutNamespace(context.formatExportName?.(item.name) ?? item.name),
        );

  return order(
    titled.map((item) => [item.name.slice(prefix.length), item]),
    context.ordering.typeSuffixes,
  ).map(([, item]) => rawType(item, context, isShort(item), partName));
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
      if (parameter.constraint) {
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

  for (const parameter of type.typeParameters ?? []) {
    if (parameter.constraint) {
      local.set(parameter.name, formatType(parameter.constraint, aliases, 'optional'));
    }
  }

  for (const item of additionalTypes) {
    const suffix = item.name.slice(name.length);
    local.set(`${originalName}${suffix}`, item.name);
  }

  for (const prop of type.props) {
    const parameterTypes = originalName.includes('.') ? undefined : propParameterTypes?.[prop.name];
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

        // Several parts can alias the same package type, so each part uses its own name.
        const isTaken = parameter.type.kind !== 'external' && aliases.has(String(source));

        if (!suffix || !source || isTaken) {
          continue;
        }

        if (additionalTypes.some((item) => item.name === `${name}.${suffix}`)) {
          local.set(String(source), `${name}.${suffix}`);
        }
      }
    }
  }

  return local;
}

// An alias of Readonly<Options> isn't another name for Readonly.
function getAliasTarget(type: ModelType) {
  const typeName = displayName(type);

  return typeName?.typeArguments?.length ? undefined : typeName?.name;
}

function getPublicNames(
  exports: readonly ModelExport[],
  aliases: Aliases,
  config: ReferenceConfig,
) {
  const publicNames = new Map(aliases);

  for (const item of exports) {
    if (!item.isPublic()) {
      continue;
    }

    if (!publicNames.has(item.name)) {
      publicNames.set(item.name, config.formatExportName?.(item.name) ?? item.name);
    }

    if (!item.isType || item.isValue || item.name.includes('.')) {
      continue;
    }

    const source = item.reexportedFrom ?? getAliasTarget(item.type);

    if (source && source !== item.name && !publicNames.has(source)) {
      publicNames.set(source, publicNames.get(item.name) ?? item.name);
    }
  }

  return publicNames;
}

export function getModuleTypes(
  exports: readonly ModelExport[],
  aliases: Aliases,
  config: ReferenceConfig,
  parts: ReadonlyMap<string, ReferencePart>,
): AdditionalType[] {
  const context = {
    aliases,
    publicNames: getPublicNames(exports, aliases, config),
    sharedLabels: findSharedLabels(exports, aliases, config.formatExportName),
    formatExportName: config.formatExportName,
    ordering: config.ordering ?? {},
    replacements: config.descriptionReplacements ?? [],
  };

  const rendered = new Set(
    Array.from(parts.values()).flatMap((part) => part.additionalTypes.map((entry) => entry.name)),
  );

  return [...enumTypes(exports), ...getAdditional(undefined, exports, context)]
    .filter((entry) => !rendered.has(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name, 'en'));
}

export function createPart(
  entry: ModelExport | undefined,
  exports: readonly ModelExport[],
  aliases: Aliases,
  config: ReferenceConfig,
): ReferencePart {
  const publicNames = getPublicNames(exports, aliases, config);

  const context = {
    publicNames,
    aliases,
    sharedLabels: findSharedLabels(exports, aliases, config.formatExportName),
    classNames: new Set(exports.flatMap((item) => (item.type.kind === 'class' ? [item.name] : []))),
    formatExportName: config.formatExportName,
    ordering: config.ordering ?? {},
    replacements: config.descriptionReplacements ?? [],
  };

  if (!entry) {
    const additionalTypes = [...enumTypes(exports), ...getAdditional(undefined, exports, context)];

    return { kind: 'additional', name: '', aliases: [], additionalTypes };
  }

  const additionalTypes = getAdditional(entry, exports, context);
  const { type } = entry;
  const name = context.formatExportName?.(entry.name) ?? entry.name;
  const originalName = entry.reexportedFrom ?? entry.name;

  const common = {
    name,
    aliases: [...new Set([entry.name, originalName])],
    description: description(entry.documentation, context),
    additionalTypes,
  };

  if (type.kind === 'component') {
    const local = propAliases(
      type,
      originalName,
      name,
      additionalTypes,
      publicNames,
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
      { ...context, aliases: local, propParameterTypes: config.propParameterTypes },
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
          makeRow(parameter, entry.name, context),
        ) ?? [],
      properties: rows(type.properties, entry.name, context),
      methods: Object.fromEntries(
        type.methods.filter(visible).map((method) => [
          method.name,
          {
            id: `${entry.name}-${method.name}`,
            name: method.name,
            isStatic: method.isStatic,
            description: description(method.documentation, context),
            ...getCallable(method, entry.name, context),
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
      ...getCallable(type, entry.name.replace('.', ''), { ...context, aliases: local }),
    };
  }

  throw new Error(`Unsupported reference export "${entry.name}".`);
}
