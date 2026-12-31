export interface ReferenceRow {
  id: string;
  name: string;
  type?: string;
  detailedType?: string;
  optional?: boolean;
  description?: string;
  defaultValue?: string;
  examples?: string[];
  see?: string;
  readonly?: boolean;
  isStatic?: boolean;
}

export interface ReferenceMethod {
  id: string;
  name: string;
  isStatic: boolean;
  description?: string;
  signatures: ReferenceSignature[];
  returnValueDescription?: string;
}

export interface AdditionalType {
  id: string;
  name: string;
  label: string;
  aliases: string[];
  description?: string;
  code?: string;
  reExportOf?: string;
}

interface ReferenceBase {
  name: string;
  aliases: string[];
  description?: string;
  additionalTypes: AdditionalType[];
  links?: Record<string, string>;
}

interface ReferenceComponent extends ReferenceBase {
  kind: 'component';
  props: Record<string, ReferenceRow>;
  dataAttributes: Record<string, ReferenceRow>;
  cssVariables: Record<string, ReferenceRow>;
}

export interface ReferenceSignature {
  parameters: ReferenceRow[];
  expandedTypeName?: string;
  expandedProperties?: Record<string, ReferenceRow>;
  returnValue: {
    type: string;
    properties?: Record<string, ReferenceRow>;
  };
}

interface ReferenceFunction extends ReferenceBase {
  kind: 'function';
  signatures: ReferenceSignature[];
}

interface ReferenceClass extends ReferenceBase {
  kind: 'class';
  constructorParameters: ReferenceRow[];
  properties: Record<string, ReferenceRow>;
  methods: Record<string, ReferenceMethod>;
}

interface ReferenceAdditional extends ReferenceBase {
  kind: 'additional';
}

export type ReferencePart =
  ReferenceComponent | ReferenceFunction | ReferenceClass | ReferenceAdditional;

export interface ReferenceProps {
  data: ReferencePart | null;
  hideDescription?: boolean;
  showAdditionalTypes?: string[];
}

export interface ReferenceInput {
  of: string;
  name?: string;
  part?: string;
  file?: string;
  path?: string;
  line?: number;
  url?: string;
  anchor?: string;
}

export interface ReferenceOrdering {
  /** Prop names in display order. */
  props?: readonly string[];

  /** Data attributes in display order, including the data- prefix. */
  dataAttributes?: readonly string[];

  /** CSS variables in display order, including the -- prefix. */
  cssVariables?: readonly string[];

  /** Additional type names without the owning export prefix, such as State or Actions. */
  typeSuffixes?: readonly string[];

  /** Currently unused. */
  namespaceParts?: readonly string[];
}

export interface ReferenceReplacement {
  /** Regular expression source without delimiters. */
  pattern: string;

  /** Replacement text. Use $1, $2, etc. for captured groups. */
  replacement: string;

  /** Regular expression flags. Use g to replace every match. */
  flags?: string;
}

export interface InheritedProps {
  /** Package that declares the type. */
  from: string;
  props: readonly string[];
}

export interface ReferenceConfig {
  /** Map callback prop names and parameter names to type suffixes, e.g. { render: { state: 'State' } }. */
  propParameterTypes?: Record<string, Record<string, string>>;

  /** Inherited props to document, by the type that declares them. Props from packages are otherwise left out. */
  inheritedExternalProps?: Record<string, InheritedProps>;

  /** Convert an exported name to the name shown in API tables and type links. */
  formatExportName?: (name: string) => string;

  /** TypeScript project path relative to the docs root. Defaults to tsconfig.json. */
  tsconfig?: string;

  /** Override the TypeScript project's rootDir relative to the docs root. */
  rootDir?: string;

  /** Use __EVERYTHING_ELSE__ to place unlisted names. Otherwise they follow listed names. */
  ordering?: ReferenceOrdering;

  /** Rewrite documentation descriptions in array order. */
  descriptionReplacements?: readonly ReferenceReplacement[];
}

export interface ReferenceSupplement {
  extras: Record<string, ReferencePart>;
  additionalTypes: AdditionalType[];
}

export interface ReferenceSnapshot extends ReferenceSupplement {
  version: 1;
  parts: Record<string, ReferencePart>;
}

export interface ReferenceGeneration {
  modules: Record<string, ReferenceSnapshot>;
  links: Record<string, string>;
  files: string[];
}
