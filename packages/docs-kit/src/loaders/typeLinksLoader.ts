import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isPending } from '../generation/isPending.js';
import { createLoader } from './createLoader.js';
import type { DocsLoader } from './createLoader.js';

async function readLinks(input: string, loader: DocsLoader) {
  if (isPending(input)) {
    loader.addMissingDependency(input);

    return {};
  }

  loader.addDependency(input);

  try {
    const value: unknown = JSON.parse(await readFile(input, 'utf8'));

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Invalid type links in ${input}.`);
    }

    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Missing ${input}. Run "docs-kit generate --mode types".`);
    }

    throw error;
  }
}

const typeLinksLoader = createLoader(async (loader, config) => {
  const links = await readLinks(path.join(config.generatedDir, 'links.json'), loader);

  return `import { createElement } from 'react';
import { useMDXComponents } from 'next-mdx-import-source-file';
const links = ${JSON.stringify(links)};
export default function DocsTypeLink({ children }) {
  const { TypeLink, code = 'code' } = useMDXComponents();
  if (!Object.hasOwn(links, children)) {
    return createElement(code, null, children);
  }

  const href = links[children];
  if (TypeLink) {
    return createElement(TypeLink, { href, name: children }, children);
  }

  return createElement(code, null, createElement('a', { href }, children));
}`;
});

export { typeLinksLoader as default, typeLinksLoader as 'module.exports' };
