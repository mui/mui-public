import path from 'node:path';

export const demoExtensions = ['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs'];

const extensions = demoExtensions.map((extension) => `.${extension}`);

export async function resolveDemoEntry(src: string) {
  const request = path.isAbsolute(src) ? src : path.join(process.cwd(), src);

  if (extensions.includes(path.extname(request))) {
    return request;
  }

  const { ResolverFactory } = await import('rolldown/experimental');
  const resolver = new ResolverFactory({ extensions, symlinks: false });
  const result = await resolver.async(process.cwd(), request);

  if (!result.path || !extensions.includes(path.extname(result.path))) {
    throw new Error(`Cannot resolve demo "${src}"`);
  }

  return result.path;
}
