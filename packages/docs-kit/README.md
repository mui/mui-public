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

Export `useMDXComponents` from the components file. Register `Demo`, `Reference`, `CodeBlock`, `Subtitle` and `Meta` there. A custom demo can use `useDemo` to control the variant, file, expansion and clipboard. A reference renderer receives a discriminated `ReferencePart` as `data`.

For each custom MDX tag, register its React component in the same file and a matching function in `docs-kit.config.mjs` under `serializers`. The function receives the MDX node and context and returns an array of Markdown nodes. A site can supply `markdown({ pages, writeChanged })` for its own file layout and aggregate documents.

## Pages

```mdx
# Dialog

<Demo src="./demos/hero" />

## Root

<Reference of="@base-ui/react/dialog" part="Root" />
```

Each variant folder under `demos/hero` contains a default export in `index.tsx`. Docs Kit follows relative imports and tracks shared files. The first variant in config order is the default. A reference uses the same package specifier as the site's TypeScript project. Omit `part` for a single top-level export. Use `name` to disambiguate exports.

Index pages contain ordered Markdown lists of route links. Append `[New]`, `[Preview]` or `[External]` to a list item to label it.

## Commands

Run the CLI from the docs directory and ignore `.docs-kit/` and generated public files in Git.

- `docs-kit generate --watch -- next dev` starts Next immediately and refreshes cached data in the background. On a clean checkout, pages, demos and navigation load first. API tables, inline type links and API search results update as extraction finishes. Demo edits go directly through the bundler.
- `docs-kit generate --types` updates only the API snapshots and type links.
- `docs-kit generate && next build --webpack` generates all data, including per-page Markdown and `llms.txt`, before the static export.

The first two demos and fenced blocks receive syntax highlighting at build time. Other blocks render as plain code until near the viewport. The theme uses `.dk-k` for keywords, `.dk-s` for strings, `.dk-c` for comments, `.dk-n` for constants, `.dk-t` for types and tags, `.dk-f` for functions, `.dk-a` for attributes and `.dk-p` for punctuation. Highlight directives use `.dk-h` for lines and `.dk-m` for text.
