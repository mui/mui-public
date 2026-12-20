export interface ReferenceRow {
  id: string;
  name: string;
  type?: string;
  detailedType?: string;
  optional?: boolean;
  description?: string;
  defaultValue?: string;
  example?: string;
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
  props?: readonly string[];
  dataAttributes?: readonly string[];
  cssVariables?: readonly string[];
  typeSuffixes?: readonly string[];
  namespaceParts?: readonly string[];
}

export interface ReferenceReplacement {
  pattern: string;
  replacement: string;
  flags?: string;
}

export interface ReferenceConfig {
  propParameterTypes?: Record<string, Record<string, string>>;
  formatExportName?: (name: string) => string;
  tsconfig?: string;
  rootDir?: string;
  ordering?: ReferenceOrdering;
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
