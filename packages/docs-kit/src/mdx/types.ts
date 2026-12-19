export interface DocsLoader {
  resourcePath: string;
  resourceQuery: string;
  getOptions(): { root: string };
  addDependency(file: string): void;
  addMissingDependency(file: string): void;
  addContextDependency(directory: string): void;
}
