import path from 'node:path';

export const demoExtensions = ['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs'];

const extensions = demoExtensions.map((extension) => `.${extension}`);

export async function resolveDemoEntry(src: string) {
  if (!path.isAbsolute(src)) {
    throw new Error(`Relative demo path "${src}" requires an absolute config.root.`);
  }

  if (extensions.includes(path.extname(src))) {
    return src;
  }

  const { ResolverFactory } = await import('rolldown/experimental');
  const resolver = new ResolverFactory({ extensions, symlinks: false });
  const result = await resolver.async(path.dirname(src), src);

  if (!result.path || !extensions.includes(path.extname(result.path))) {
    throw new Error(`Cannot resolve demo "${src}"`);
  }

  return result.path;
}
