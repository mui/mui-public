# Docs Kit

Docs Kit compiles MDX pages for Next.js App Router sites. The CLI generates API data, search, navigation and Markdown. The page loaders only read files.

## Setup

When working from a checkout, run `pnpm -F @mui/internal-docs-kit build` and use the package in `packages/docs-kit/build`.

Create `docs-kit.config.mjs` beside `next.config.mjs`.

```js
/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
export default {
  include: ['src/app/**/page.mdx'],
  components: 'src/mdx-components.tsx',
  types: { tsconfig: 'tsconfig.json' },
  pageIndexes: { Components: 'src/app/components/page.mdx' },
  variants: {
    'css-modules': { name: 'CssModules', label: 'CSS Modules' },
    tailwind: { name: 'Tailwind', label: 'Tailwind CSS' },
  },
  eagerDemos: 2,
  eagerCodeBlocks: 2,
};
```

In `next.config.mjs`, register the adapter.

```js
import { withDocs } from '@mui/internal-docs-kit/next';
import docs from './docs-kit.config.mjs';

export default withDocs({ output: 'export' }, docs);
```

Next awaits the config during startup. If you need to modify the result yourself, use `await withDocs(...)`.

Export `useMDXComponents` from the components file. Register your site's `Demo`, `CodeBlock`, `Reference`, `Subtitle` and `Meta` components there. Docs Kit supplies the data and hooks. Your site owns the markup, controls and loading states.

Use the hooks in client components. For example, this demo renders the selected variant and file.

```tsx
'use client';

import { useCodeBlock, useDemo } from '@mui/internal-docs-kit';
import type { CodeBlockProps, DemoProps } from '@mui/internal-docs-kit';

export function CodeBlock(props: CodeBlockProps) {
  const { ref, source, language, html } = useCodeBlock(props);
  return (
    <pre>
      {html === undefined ? (
        <code ref={ref} data-language={language}>
          {source}
        </code>
      ) : (
        <code ref={ref} data-language={language} dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </pre>
  );
}

export function Demo(props: DemoProps) {
  const { variant, file, setFile, copy, copied } = useDemo(props);
  return (
    <section>
      {variant.live}
      {variant.files.map(({ name }) => (
        <button key={name} type="button" onClick={() => setFile(name)}>
          {name}
        </button>
      ))}
      <button type="button" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      <CodeBlock {...file} />
    </section>
  );
}
```

Attach `ref` to the element that enters the viewport. Render `source` as text until `html` is available. Only pass trusted highlighter output as `html`.

`Reference` can stay a server component. The loader provides `ReferenceProps.data` as a `ReferencePart` or `null` while the first snapshot is pending. Handle `null` in your renderer and use `data.kind` to choose a table.

For each custom MDX tag, register its React component in the same file and a matching function in `docs-kit.config.mjs` under `serializers`. The function receives the MDX node and context and returns an array of Markdown nodes. A site can supply `markdown({ pages, writeChanged })` for its own file layout and aggregate documents.

## Pages

```mdx
# Dialog

<Demo src="./demos/hero" />

## Root

<Reference of="@base-ui/react/dialog" part="Root" />
```

Each variant folder under `demos/hero` contains a default export in `index.tsx`. The first variant in config order is the default. A reference uses the same package specifier as the site's TypeScript project. Omit `part` for a single top-level export. Use `name` to disambiguate exports.

Docs Kit tracks shared demo files and rewrites local imports to relative paths. Next resolves imports for live demos. Use `paths` in `tsconfig.json` for aliases that should also work in generated Markdown. Bare imports outside the docs root or in `node_modules` stay package dependencies.

Shared files keep their basename. When names collide, local files keep their paths and shared files get a parent folder prefix, such as `shared-icon.ts`. To preserve existing file links, `sharedDemoFileName(file, localFiles)` can return a preferred basename. It receives the repository-relative path and the set of local filenames. Return `undefined` for the default.

Markdown lists the entry file first. Set `markdownFirstFile` on a variant to show a different file first when present.

Index pages contain ordered Markdown lists of route links. Append `[New]`, `[Preview]` or `[External]` to a list item to label it.

## Commands

Run the CLI from the docs directory and ignore `.docs-kit/` and generated public files in Git.

- `docs-kit generate --watch -- next dev` starts Next immediately and refreshes cached data in the background. On a clean checkout, pages, demos and navigation load first. API tables, inline type links and API search results update as extraction finishes. Demo edits go directly through the bundler.
- `docs-kit generate --types` updates only the API snapshots and type links.
- `docs-kit generate && next build --webpack` generates all data, including per-page Markdown and `llms.txt`, before the static export.

The first two demos and fenced blocks receive syntax highlighting at build time. Other blocks render as plain code until near the viewport. The theme uses `.dk-k` for keywords, `.dk-s` for strings, `.dk-c` for comments, `.dk-n` for constants, `.dk-t` for types and tags, `.dk-f` for functions, `.dk-a` for attributes and `.dk-p` for punctuation. Highlight directives use `.dk-h` for lines and `.dk-m` for text.
