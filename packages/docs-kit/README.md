# Docs Kit

Docs Kit compiles MDX pages for Next.js App Router sites. The CLI generates API data, search and navigation. The page loaders only read files.

## Setup

When working from a checkout, run `pnpm -F @mui/internal-docs-kit build` and use the package in `packages/docs-kit/build`.

Import the syntax theme once in your root layout. It follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`.

```ts
import '@mui/internal-docs-kit/syntax.css';
```

Create `docs-kit.config.mjs` beside `next.config.mjs`.

```js
/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
export default {
  include: ['src/app/**/page.mdx'],
  types: { tsconfig: 'tsconfig.json' },
  pageIndexes: { Components: 'src/app/components/page.mdx' },
  variants: {
    CssModules: { label: 'CSS Modules' },
    Tailwind: { label: 'Tailwind CSS' },
  },
  prehighlightDemoCount: 2,
  prehighlightCodeBlockCount: 2,
};
```

Install `@next/mdx` matching your Next.js version, `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`. In `next.config.mjs`, configure the MDX plugins through `withMDX`.

```js
import createMDX from '@next/mdx';
import { withDocs } from '@mui/internal-docs-kit/nextjs';
import docs from './docs-kit.config.mjs';

const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm', '@mui/internal-docs-kit/remark'],
    rehypePlugins: ['@mui/internal-docs-kit/rehype'],
  },
});

const nextConfig = {
  output: 'export',
  pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'],
};

export default withDocs(withMDX(nextConfig), docs);
```

Add your own plugins to these arrays. For Turbopack, use package names or absolute paths with serializable options.

Export `useMDXComponents` from `src/mdx-components.tsx` or `mdx-components.tsx`. Register your site's `Demo`, `CodeBlock`, `Reference`, `Subtitle` and `Meta` components there. Docs Kit supplies the data and hooks. Your site owns the markup, controls and loading states.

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

Register custom MDX tags in the same file.

## Pages

```mdx
# Dialog

<Demo src="./demos/hero" />

## Root

<Reference of="@base-ui/react/dialog" part="Root" />
```

Create an index file in `demos/hero` to list the variants in display order. MDX and Markdown look for `index.ts`, `index.tsx`, `index.js`, `index.jsx`, `index.mts` and `index.mjs` in that order.

```ts
import CssModules from './css-modules';
import Tailwind from './tailwind';

export default { CssModules, Tailwind };
```

Docs Kit reads this object without running the module. Each value must be a default import. You can import any component file, such as `./Example.tsx`, and give it a key with `export default { Plain: Example }`. The first key is the default variant. Keys double as labels unless overridden in `variants`. Unlisted files and folders are ignored.

Demos with the same ordered variant names share a saved preference. Pass the full list of names to `useDemo(props, names)` and `usePreference(names)` to share a preference across demos that offer different subsets.

A variant can supply `getMetadata(programs, Visitor)` to inspect the parsed JavaScript and TypeScript files with Rolldown's visitor. Return a JSON object to make it available as `variant.metadata` in the renderer.

A reference uses the same package specifier as the site's TypeScript project. Omit `part` for a single top-level export. Use `name` to disambiguate exports.

Docs Kit tracks shared demo files and rewrites local imports to relative paths. Next resolves imports for live demos. Use `paths` in `tsconfig.json` for aliases that should also work in generated Markdown. Bare imports outside the docs root or in `node_modules` stay package dependencies.

Files inside a demo keep their paths and relative imports. For example, `import './utils'` still loads `utils/index.ts`. Files from outside the demo use their basename, with parent folders added only to avoid collisions. An `_index.*` file drops the underscore when the corresponding `index.*` name is available.

API references preserve export names by default. Set `types.formatExportName` to change display names. Use `types.propParameterTypes` to map callback parameters to nested component types. For example, `{ onChange: { event: 'ChangeEvent' } }` uses `Button.ChangeEvent` when the component exports it.

Index pages contain ordered Markdown lists of route links. Append `[New]`, `[Preview]` or `[External]` to a list item to label it.

List each public page directly under a configured index in one of the navigation lists. Route groups such as `(guides)` do not add a level. For example, `overview/page.mdx` should link to `overview/releases/page.mdx`. Individual versions under `overview/releases/` only need links if that directory has its own configured index.

When a link is missing, `docs-kit generate` prints the suggested Markdown and fails. Watch mode warns and keeps running. Docs Kit leaves index files unchanged. It skips configured indexes, private folders and pages with `metadata.other.audience` set to `'private'`.

## Loader flow

`withMDX` compiles the page. The Docs Kit plugins emit imports that Next.js tracks for Fast Refresh. `withDocs` registers loaders for those imports in Turbopack and webpack.

```mermaid
flowchart TD
  Next["Next.js requests page.mdx"] --> MDX["@next/mdx compiles the page"]
  MDX --> Remark["remarkDocs"]
  Remark --> Rehype["rehypeTypeLinks"]
  Remark -->|"Code fences"| Code["CodeBlock gets source<br/>and optional HTML"]
  Remark -->|"index.ts?variants"| Variants["Resolve variant imports"]
  Remark -->|"?types=module"| Types["Read the API snapshot"]
  Rehype -->|"?links"| Links["Look up inline code<br/>in links.json"]

  Variants -->|"Plain import"| Live["Compile the live component"]
  Variants -->|"?demo=CssModules"| Source["collectDemo follows<br/>source imports"]
  Live --> Demo["Demo gets live variants<br/>and their source files"]
  Source --> Demo
  Types --> Reference["Reference gets the<br/>selected part or null"]
  Demo --> Render["Next.js renders the page<br/>with useMDXComponents"]
  Reference --> Render
  Links --> Render
  Code --> Render
```

Both counts apply independently per MDX page and default to `2`. Set either to `0` to defer all highlighting of that kind.

- `prehighlightDemoCount` selects the first N demos. Remark imports each selected demo as `./hero/index.ts?variants&eager`. The variants loader forwards `&eager` only to the first variant's source import, such as `./Button.tsx?demo=CssModules&eager`. The demo loader highlights its entry file. All variants still import their live components and source files.
- `prehighlightCodeBlockCount` selects the first N fenced code blocks. Remark highlights them directly and passes the HTML to `CodeBlock`.

`useCodeBlock` highlights deferred code near the viewport.

A `Reference` generates an import of `docs-kit.config.mjs?types=...` for its module. While the CLI generates the first snapshots, a pending snapshot yields `null` and a pending `links.json` leaves inline code unlinked. The links and types loaders track these files so the bundler can update the page when they appear.

During development, editing a demo's index file updates the list of variants. Editing a variant updates its live component and displayed source through Fast Refresh.

## Commands

Run the CLI from the docs directory and ignore `.docs-kit/` in Git. The default mode is `docs`.

- `docs-kit generate --watch -- next dev` starts Next immediately and refreshes cached data in the background. On a clean checkout, pages, demos and navigation load first. API tables, inline type links and API search results update as extraction finishes. Demo edits go directly through the bundler.
- `docs-kit generate --mode types` updates only the API snapshots and type links.
- `docs-kit generate && next build --webpack` generates API data, navigation and search before the static export.

## Syntax highlighting

The first two demos and fenced blocks receive syntax highlighting at build time. Other blocks render as plain code until near the viewport.

The theme follows Base UI's Prettylights palette. Override a Prettylights color for a group or set `--dk-<token>` for a single token class.

```css
pre {
  --color-prettylights-syntax-constant: royalblue;
  --dk-number: teal;
  --dk-jsx: rebeccapurple;
}
```

Here booleans stay royal blue, numbers turn teal, and JSX component names turn purple.

## Markdown exports

Use `@mui/internal-docs-kit/node` in a separate script to publish Markdown. `preparePages` reads the configured pages and extracts API snapshots in memory. It works without a prior build.

```js
import path from 'node:path';
import { mdxToMarkdown, preparePages, writeChanged } from '@mui/internal-docs-kit/node';
import config from './docs-kit.config.mjs';

const { pages, snapshots } = await preparePages(config);
const links = [];

for (const { file, source, tree, url } of pages) {
  const { title, markdown } = await mdxToMarkdown(source, file, { ...config, tree, snapshots });
  const href = url === '/' ? '/index.md' : `${url}.md`;
  await writeChanged(path.join('public', href), markdown);
  links.push(`- [${title}](${href})`);
}

await writeChanged('public/llms.txt', `${links.join('\n')}\n`);
```

Pass `remarkPlugins` and `serializers` to `mdxToMarkdown` to customize the output. Each serializer receives the MDX node and context and returns an array of Markdown nodes. The default `Demo` serializer emits fenced code blocks in variant order, entry file first. Use `variantsFor` and `collectDemo` to control file order and labels.

Run your script before the static export to include the files in the deployment.
