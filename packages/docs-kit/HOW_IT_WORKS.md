# How Docs Kit works

[Setup](./README.md)

## Generation

The CLI reads the included MDX pages and writes API snapshots, `links.json` and `search.json` to `.docs-kit/`. The `types` mode skips search and navigation.

In watch mode, Next.js starts alongside generation. On a clean checkout, the CLI writes navigation first. API tables, inline links and API search results update when extraction finishes. Unchanged files retain their timestamps. Demo edits go straight through Fast Refresh.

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

A `Reference` generates an import of `docs-kit.config.mjs?types=...` for its module. While the CLI generates the first snapshots, a pending snapshot yields `null` and a pending `links.json` leaves inline code unlinked. The links and types loaders track these files so the bundler can update the page when they appear.

During development, editing a demo's index file updates the list of variants. Editing a variant updates its live component and displayed source through Fast Refresh.

## Demo variants

MDX and Markdown look for `index.ts`, `index.tsx`, `index.js`, `index.jsx`, `index.mts` and `index.mjs` in that order. Docs Kit parses the default export without executing the module. Only listed variants appear. The first is the default. Each key serves as its label unless `variants` overrides it.

`useDemo` returns the selected variant, source file and controls for switching files and copying code. Demos with the same ordered variant names share a saved preference. An explicit list of names lets `useDemo` and `usePreference` share preferences across different subsets.

A variant's `getMetadata(programs, Visitor)` callback receives the parsed JavaScript and TypeScript files and Rolldown's visitor. The returned JSON becomes `variant.metadata`.

Next.js resolves live imports. Markdown generation resolves aliases through TypeScript's `paths`. Bare imports outside the docs root or in `node_modules` stay package dependencies.

Files inside a demo keep their paths and relative imports. For example, `import './utils'` still loads `utils/index.ts`. Files from outside the demo use their basename, with parent folders added only to avoid collisions. An `_index.*` file drops the underscore when the corresponding `index.*` name is available.

## API references

The types loader selects a snapshot by module specifier and looks up the requested `name` and `part`. A single top-level export needs neither. The resulting `ReferencePart` identifies a component, function, class or additional type through `data.kind`.

`types.formatExportName` changes display names. `types.propParameterTypes` maps callback parameters to nested component types. For example, `{ onChange: { event: 'ChangeEvent' } }` uses `Button.ChangeEvent` when the component exports it.

## Navigation and search

Each configured index becomes a group in `search.json`. Markdown links determine order and labels, including `[New]`, `[Preview]` and `[External]` tags.

The index check covers direct public children. Route groups such as `(guides)` do not add a level. For example, `overview/page.mdx` should link to `overview/releases/page.mdx`. Individual versions under `overview/releases/` only need links if that directory has its own configured index.

When a link is missing, `docs-kit generate` prints the suggested Markdown and fails. Watch mode warns and keeps running. Docs Kit leaves index files unchanged. It skips configured indexes, private folders and pages with `metadata.other.audience` set to `'private'`.

`useSearch` calls the site's sitemap loader. Once the data arrives, it loads ZBSearch and builds an index. Hooks using the same sitemap object and visibility share that index.

## Syntax highlighting

The two prehighlight counts apply independently per MDX page. Each defaults to `2`. A count of `0` defers all highlighting of that kind.

- `prehighlightDemoCount` selects the first N demos. Remark imports each selected demo as `./hero/index.ts?variants&eager`. The variants loader forwards `&eager` only to the first variant's source import, such as `./Button.tsx?demo=CssModules&eager`. The demo loader highlights its entry file. All variants still import their live components and source files.
- `prehighlightCodeBlockCount` selects the first N fenced code blocks. Remark highlights them directly and passes the HTML to `CodeBlock`.

`useCodeBlock` observes the element attached to its `ref`. Deferred blocks display plain source until the element comes within 300px of the viewport and highlighting finishes.

The Prettylights theme follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`. Group colors use `--color-prettylights-syntax-*` variables. A `--dk-<token>` override takes precedence for a single token class.

## Markdown exports

Markdown publishing runs separately from the docs build. The `@mui/internal-docs-kit/node` entry point exposes three helpers for a site's export script.

- `preparePages` reads the configured pages and extracts API snapshots in memory.
- `mdxToMarkdown` converts a page using those snapshots. The default demo serializer emits fenced blocks in variant order, entry file first. Custom serializers receive the MDX node and context and return Markdown nodes.
- `writeChanged` writes files such as `public/llms.txt` only when their contents change.
