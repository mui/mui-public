# How Docs Kit works

[Setup](./README.md)

## Syntax highlighting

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

Put a highlight comment after the code or on the line above it. Docs Kit removes these comments from the displayed source.

- `@highlight` marks a line. `@highlight-start` and `@highlight-end` mark a range. Both boundary lines are included when they contain code.
- `@highlight-text "open" 'close'` marks every occurrence of either string.

Displayed code also omits `prettier-ignore`, `eslint-disable`, `eslint-enable`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` comments, and the semicolon Prettier adds after a JSX expression in `jsx` and `tsx` blocks.

The Prettylights theme follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`. Group colors use `--color-prettylights-syntax-*` variables. A `--dk-<token>` override takes precedence for a single token class.

Tag brackets, JSX text, general punctuation and CSS property names inherit the surrounding color and get no markup of their own. Attribute equals signs use `--dk-attr-equals`.
