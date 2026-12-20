# Docs Kit

Docs Kit compiles MDX pages for Next.js App Router sites. The CLI generates API data, search, navigation and Markdown. The page loaders only read files.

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
  components: 'src/mdx-components.tsx',
  types: { tsconfig: 'tsconfig.json' },
  pageIndexes: { Components: 'src/app/components/page.mdx' },
  variants: {
    CssModules: { label: 'CSS Modules' },
    Tailwind: { label: 'Tailwind CSS' },
  },
  eagerDemos: 2,
  eagerCodeBlocks: 2,
};
```

In `next.config.mjs`, add `mdx` to `pageExtensions` and register the MDX loader for each bundler you use. `withDocs` leaves these settings to your site.

```js
import { withDocs } from '@mui/internal-docs-kit/nextjs';
import docs from './docs-kit.config.mjs';

const mdxLoader = '@mui/internal-docs-kit/loader-mdx';

export default withDocs(
  {
    output: 'export',
    pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'],
    turbopack: {
      rules: {
        '*.mdx': { loaders: [mdxLoader], as: '*.js' },
      },
    },
    webpack(config) {
      config.module.rules.push({ test: /\.mdx$/, use: mdxLoader });
      return config;
    },
  },
  docs,
);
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

Create `demos/hero/index.ts` to list the variants in display order.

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

Markdown emits fenced code blocks in variant order, entry file first. Use `serializers.Demo` for custom headings, prose or file order.

API references preserve export names by default. Set `types.formatExportName` to change display names. Use `types.propParameterTypes` to map callback parameters to nested component types. For example, `{ onChange: { event: 'ChangeEvent' } }` uses `Button.ChangeEvent` when the component exports it.

Index pages contain ordered Markdown lists of route links. Append `[New]`, `[Preview]` or `[External]` to a list item to label it.

## Loader flow

The site registers `mdxLoader` for `*.mdx`. `withDocs` registers `demoLoader` for `*.{tsx,ts,jsx,js}?demo=…` and `typesLoader` for `docs-kit.config.mjs?types=…`. Both bundlers select the loader before it runs.

```mermaid
flowchart TD
  Next["Next.js requests page.mdx"] --> MDX["mdxLoader compiles MDX"]
  MDX --> Remark["remarkDocs reads index.ts<br/>for each demo and emits<br/>the page's imports"]
  Remark --> Links["rehypeTypeLinks uses<br/>links.json for inline code"]
  Links --> Page["Bundler resolves imports"]
  Remark -->|"Code fences"| Code["CodeBlock gets source<br/>and optional HTML"]

  Page -->|"Plain import"| Live["Next.js compiles<br/>the live component"]
  Page -->|"?demo=CssModules"| Source["demoLoader calls collectDemo<br/>to follow source imports"]
  Page -->|"?types=module"| Types["typesLoader reads the<br/>API snapshot"]

  Live --> Demo["Demo gets live variants<br/>and their source files"]
  Source --> Demo
  Types --> Reference["Reference gets the<br/>selected part or null"]
  Demo --> Render["Next.js renders the page<br/>with useMDXComponents"]
  Reference --> Render
  Code --> Render
```

Each variant generates two imports of the same file. For example, `./Button.tsx` provides the live component. `./Button.tsx?demo=CssModules&eager` provides its source files and highlights the entry file. `useCodeBlock` highlights deferred code near the viewport.

A `Reference` generates an import of `docs-kit.config.mjs?types=...` for its module. While the CLI generates the first snapshots, a pending snapshot yields `null` and a pending `links.json` leaves inline code unlinked. The MDX and types loaders track these files so the bundler can update the page when they appear.

During development, editing a demo's `index.ts` changes the page's imports. Editing a variant updates its live component and displayed source through Fast Refresh.

## Commands

Run the CLI from the docs directory and ignore `.docs-kit/` and generated public files in Git.

- `docs-kit generate --watch -- next dev` starts Next immediately and refreshes cached data in the background. On a clean checkout, pages, demos and navigation load first. API tables, inline type links and API search results update as extraction finishes. Demo edits go directly through the bundler.
- `docs-kit generate --types` updates only the API snapshots and type links.
- `docs-kit generate && next build --webpack` generates all data, including per-page Markdown and `llms.txt`, before the static export.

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
