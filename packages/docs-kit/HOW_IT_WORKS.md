# How Docs Kit works

[Setup](./README.md)

## Demo variants

MDX looks for `index.ts`, `index.tsx`, `index.js`, `index.jsx`, `index.mts` and `index.mjs` in that order. Docs Kit parses the default export without executing the module. Only listed variants appear. The first is the default. Each key serves as its label unless `variants` overrides it.

`useDemo` returns the selected variant, source file and controls for switching files and copying code. Demos with the same ordered variant names share a saved preference. An explicit list of names lets `useDemo` and `usePreference` share preferences across different subsets.

A variant's `getMetadata(programs, Visitor)` callback receives the parsed JavaScript and TypeScript files and Rolldown's visitor. The returned JSON becomes `variant.metadata`.

Files inside a demo keep their paths and relative imports. For example, `import './utils'` still loads `utils/index.ts`. Files from outside the demo use their basename, with parent folders added only to avoid collisions. An `_index.*` file drops the underscore when the corresponding `index.*` name is available.

## Syntax highlighting

The two prehighlight counts apply independently per MDX page. Each defaults to `2`. A count of `0` defers all highlighting of that kind.

- `prehighlightDemoCount` selects the first N demos. Remark imports each selected demo as `./hero/index.ts?variants&eager`. The variants loader forwards `&eager` only to the first variant's source import, such as `./Button.tsx?demo=CssModules&eager`. The demo loader highlights its entry file. All variants still import their live components and source files.
- `prehighlightCodeBlockCount` selects the first N fenced code blocks. Remark highlights them directly and passes the HTML to `CodeBlock`.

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

Put a marker comment on its own line in fenced code. Docs Kit removes it from the displayed source. `//`, `/* */`, `{/* */}` and `<!-- -->` all work.

- `@highlight` highlights the next line. `@highlight-start` and `@highlight-end` highlight the lines between them.
- `@highlight-text "open" 'close'` highlights every occurrence of either string in the next line.
- `@focus` picks the next line as the collapsed preview. `@focus-start` and `@focus-end` pick the lines between them. A block can have one focus region.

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
const { line, count } = focus ?? { line: 0, count: 6 };

<div style={expanded ? undefined : { overflow: 'hidden', height: `${count}lh` }}>
  <pre style={{ margin: 0, marginTop: expanded ? 0 : `${-line}lh` }}>…</pre>
</div>;
```

The `div` and `pre` need the same font size and line height.

Displayed code also omits `prettier-ignore`, `eslint-disable`, `eslint-enable`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` comments, and the semicolon Prettier adds after a JSX expression in `jsx` and `tsx` blocks.

The Prettylights theme follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`. Group colors use `--color-prettylights-syntax-*` variables. A `--dk-<token>` override takes precedence for a single token class.

Tag brackets, JSX text, general punctuation and CSS property names inherit the surrounding color and get no markup of their own. Attribute equals signs use `--dk-attr-equals`.
