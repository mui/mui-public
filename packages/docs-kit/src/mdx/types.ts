export interface DocsLoader {
  resourcePath: string;
  resourceQuery: string;
  getResolve(
    options: Record<string, never>,
  ): (directory: string, request: string) => Promise<string | false>;
  getOptions(): { root: string };
  addDependency(file: string): void;
  addMissingDependency(file: string): void;
  addContextDependency(directory: string): void;
}
