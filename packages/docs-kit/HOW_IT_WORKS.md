# How Docs Kit works

[Setup](./README.md)

## Generation

API data goes through two steps:

1. `docs-kit generate` extracts types and writes one YAML file per module to `reference/`. Commit these files. Files for modules that no page uses are removed.
2. `docs-kit prepare` reads the YAML and the configured pages, and writes what the loaders need to `.docs-kit/`: linked API snapshots, `links.json` and `search.json`. It doesn't load TypeScript. It fails when a page uses an export that the YAML lacks.

`generate` also does the second step. The `types` mode skips `search.json`. Links are left out of the YAML because they change with page URLs and headings.

With `--watch -- next dev`, Next.js starts immediately and serves the committed data. Types are then extracted in the background, and pages with outdated data reload. Until the first `search.json` exists, `@mui/internal-docs-kit/search-index` returns page results without API data, and the bundler rebuilds them when the file appears. Watch mode rereads edited pages and reuses the API data for prose-only edits.

`docs-kit generate --check` extracts every module and lists the YAML files that differ, without changing them. Formatting is ignored.

When an edit affects several modules, the one on the most recently opened page is extracted and written first. The rest are written together. Next.js refreshes the open page when any visited page changes, so one edit can refresh it twice. In development, a page records the date each time it renders on the server. The browser's back button shows a page without rendering it, so the first edit after going back can still start with another module. That edit refreshes the page, which records it.

Extracted types are also saved in `.docs-kit/.cache/`. The next `generate` extracts only modules whose sources changed. A new file, an upgraded package or a changed setting extracts everything again.

## Loader flow

`withMDX` compiles the page. The Docs Kit plugins emit imports that Next.js tracks for Fast Refresh. `withDocs` registers loaders for those imports in Turbopack and webpack.

```mermaid
flowchart TD
  Next["Next.js requests page.mdx"] --> MDX["@next/mdx compiles the page"]
  MDX --> Remark["remarkDocs"]
  Remark --> Rehype["rehypeTypeLinks"]
  Remark -->|"Code fences"| Code["CodeBlock gets source<br/>and optional HTML"]
  Remark -->|"?variants"| Variants["Resolve variant imports"]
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

A `Reference` generates an import of `docs-kit.config.mjs?types=...` for its module. While the CLI writes the first snapshots, a pending snapshot yields `null` and a pending `links.json` leaves inline code unlinked. The links and types loaders track these files so the bundler can update the page when they appear.

During development, editing a demo's index file updates the list of variants. Editing a variant updates its live component and displayed source through Fast Refresh.

## Demo variants

`./hero` resolves to a file before a directory index, trying `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.mjs` in order. Use `./hero/` for the directory or name the file explicitly (`./hero.ts`, `./hero/index.ts`).

MDX and Markdown resolve paths relative to the page. `variantsFor(src, config)` accepts an absolute path or a path relative to an absolute `config.root`.

Docs Kit reads the module without executing it. The default export sets variant order. The first variant is the default. Configure labels and metadata with `variants`.

`useDemo` exposes the live variant, its files and controls. Demos with the same ordered variant names share a saved preference. Pass an explicit list to share across subsets.

Local files keep their paths. Shared files use their basename plus enough parent folders to avoid collisions. `_index.*` becomes `index.*` when available.

Next.js resolves live imports. Markdown generation resolves aliases through TypeScript's `paths`. Bare imports outside the docs root or in `node_modules` stay package dependencies.

## API references

The types loader selects a snapshot by module specifier and looks up the requested `name` and `part`. A single top-level export needs neither. The resulting `ReferencePart` identifies a component, function, class or additional type through `data.kind`.

When `<Reference of="…" />` is the only reference to a module, its `additionalTypes` also include the types the module exports on their own, such as `ButtonDataAttributes`. Otherwise, add `<Reference of="…" part="$additional" />` to show them.

`types.formatExportName` changes display names. `types.propParameterTypes` maps callback parameters to nested component types. For example, `{ onChange: { event: 'ChangeEvent' } }` uses `Button.ChangeEvent` when the component exports it.

Props inherited from an installed package are left out. To document some of them, list them by the type that declares them: `types.inheritedExternalProps: { ElementProps: { from: 'some-package', props: ['className'] } }`.

## Search data

`await generateSearch(docsConfig)` from `@mui/internal-docs-kit/node` reads only the files listed in `pages`, relative to `root`. It returns a `SearchPage[]` in list order. Use `scope: 'pages'` to skip API references.

The [example config](./test/site/docs-kit.config.mjs) maps URLs from [navigation.mjs](./test/site/src/navigation.mjs) to files. An optional `title` sets the search title and slug. Otherwise, Docs Kit uses `metadata.title`, the first H1 or the URL, in that order. Omit `file` to index a URL without an MDX page, such as `/llms.txt`.

Remark and search use the same heading IDs. Repeated headings get suffixes such as `#setup-1` and `#setup-2`. To change them, set `getHeadingId`. An ID set by another remark plugin is kept on the page, but search doesn't see it. It receives the heading's `title`, `depth` and the titles of its `parents`.

```js
getHeadingId: ({ title, depth, parents }) =>
  depth === 3 ? toSlug(`${parents.at(-1)} ${title}`) : undefined,
```

`useSearch` calls the site's loader for `@mui/internal-docs-kit/search-index`. Once the data arrives, it loads ZBSearch and builds an index. Hooks using the same search data and visibility share that index.

Results whose name, title or slug equals the query come first, then those that start with it, then those that contain it. Within each tier, better matches come first and equal ones follow the order of `pages`.

## Syntax highlighting

Each page prehighlights the first two demos and first two code blocks by default.

- `prehighlightDemoCount` counts demos in page order, including those with an `eager` override. Remark adds `&eager` to selected `?variants` imports. The loaders highlight only the first variant's entry file. All live components and sources still load.
- `prehighlightCodeBlockCount` controls how many fenced blocks receive HTML from Remark.

`useCodeBlock` observes the element attached to its `ref`. Deferred blocks display plain source until the element comes within 300px of the viewport and highlighting finishes.

To highlight other code at build time, such as an API example, call `highlightCode` in a server component and pass the HTML to your client renderer.

```tsx
import { highlightCode } from '@mui/internal-docs-kit/highlight';

async function Example({ source }) {
  const html = await highlightCode({ source, language: 'tsx' });

  return <CodeBlock source={source} language="tsx" html={html} />;
}
```

### Diffs

A `diff` block colors added and removed lines and highlights the code inside them as TSX. Set another language with `lang`:

````md
```diff lang="css"
-.Popup { gap: 1px; }
+.Popup { gap: 2px; }
```
````

Added lines get the class `dk-added` and removed lines get `dk-removed`. Change their backgrounds with `--dk-added` and `--dk-removed`.

### Highlight and focus lines

Put a marker comment on its own line, in demo files or fenced code. Docs Kit removes it from the displayed, copied and exported source. `//`, `/* */`, `{/* */}` and `<!-- -->` all work.

- `@highlight` highlights the next line. `@highlight-start` and `@highlight-end` highlight the lines between them.
- `@highlight-text "open" 'close'` highlights every occurrence of either string in the next line.
- `@focus` picks the next line as the collapsed preview. `@focus-start` and `@focus-end` pick the lines between them. A file can have one focus region.

```tsx
export default function Example() {
  return (
    // @focus-start
    // @highlight
    <Dialog.Root open>
      <Dialog.Trigger />
    </Dialog.Root>
    // @focus-end
  );
}
```

The renderer receives the region as `focus: { line, count }`, where `line` starts at 0. It is `undefined` without a marker. The site chooses its preview. This one shows the focused lines, or the first six, before and after highlighting:

```tsx
const { line, count } = file.focus ?? { line: 0, count: 6 };

<div style={expanded ? undefined : { overflow: 'hidden', height: `${count}lh` }}>
  <pre style={{ margin: 0, marginTop: expanded ? 0 : `${-line}lh` }}>…</pre>
</div>;
```

The `div` and `pre` need the same font size and line height.

Displayed code also omits `prettier-ignore`, `eslint-disable`, `eslint-enable`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` comments, and the semicolon Prettier adds after a JSX expression in `jsx` and `tsx` blocks.

The Prettylights theme follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`. Group colors use `--color-prettylights-syntax-*` variables. A `--dk-<token>` override takes precedence for a single token class.

Tag brackets, JSX text, general punctuation and CSS property names inherit the surrounding color and get no markup of their own. Attribute equals signs use `--dk-attr-equals`.

## Markdown exports

Markdown publishing runs separately from the docs build. The `@mui/internal-docs-kit/node` entry point exposes three helpers for a site's export script.

- `preparePages` reads the MDX files in the configured `pages` and the committed API data.
- `mdxToMarkdown` converts a page using those snapshots. The default demo serializer emits fenced blocks in variant order, entry file first. Custom serializers receive the MDX node and context and return Markdown nodes.
- `writeChanged` writes files such as `public/llms.txt` only when their contents change.
