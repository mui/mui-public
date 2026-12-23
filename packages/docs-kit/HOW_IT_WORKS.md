# How Docs Kit works

[Setup](./README.md)

## Syntax highlighting

- `prehighlightCodeBlockCount` selects the first N fenced code blocks. Remark highlights them directly and passes the HTML to `CodeBlock`.

`useCodeBlock` observes the element attached to its `ref`. Deferred blocks display plain source until the element comes within 300px of the viewport and highlighting finishes.

Put a highlight comment after the code or on the line above it. Docs Kit removes these comments from the displayed source.

- `@highlight` marks a line. `@highlight-start` and `@highlight-end` mark a range. Both boundary lines are included when they contain code.
- `@highlight-text "open" 'close'` marks every occurrence of either string.

Displayed code also omits `prettier-ignore`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` comments, and the semicolon Prettier adds after a JSX expression in `jsx` and `tsx` blocks.

The Prettylights theme follows the system preference unless `<html>` sets `data-mode="light"` or `data-mode="dark"`. Group colors use `--color-prettylights-syntax-*` variables. A `--dk-<token>` override takes precedence for a single token class.

Tag brackets (`--dk-html-bracket`, `--dk-jsx-bracket`), JSX text (`--dk-jsx-text`), and general punctuation (`--dk-bracket`, `--dk-delimiter`) inherit the surrounding color by default. Attribute equals signs use `--dk-attr-equals`.
