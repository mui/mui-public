import type { DocsLoader } from './mdx/types.js';

interface LoaderContext extends DocsLoader {
  cacheable(): void;
  async(): (error: Error | null, result?: string) => void;
}

function docsLoader(this: LoaderContext, source: string) {
  const done = this.async();
  this.cacheable();
  import('./mdx/compile.js')
    .then(({ compileResource }) => compileResource(this, source))
    .then((result) => done(null, result), done);
}

export { docsLoader as default, docsLoader as 'module.exports' };
