# Docs Kit

In a Next.js 16 App Router site with React 19, install `@mui/internal-docs-kit`, `@next/mdx` (match your Next.js version), `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`.

## Configure the app

Create `docs-kit.config.mjs` beside `next.config.mjs`.

```js
/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Append the site name to page titles inferred from MDX headings.
  titleSuffix: ' | Docs',
};

export default docsConfig;
```

In `next.config.mjs`, add the Docs Kit plugins and wrap your Next.js config.

```js
import createMDX from '@next/mdx';

const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm', '@mui/internal-docs-kit/remark'],
  },
});

const nextConfig = { pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'] };
export default withMDX(nextConfig);
```

Keep your own plugins in the same arrays. For Turbopack, use package names or absolute paths with serializable options. For static export, add `output: 'export'` to `nextConfig`.

## Register MDX components

Import `@mui/internal-docs-kit/syntax.css` in the root layout. Register your site's renderers in `src/mdx-components.tsx` or `mdx-components.tsx`.

```tsx
import { CodeBlock } from './renderers';

export function useMDXComponents() {
  return { CodeBlock };
}
```

Use `useCodeBlock` from `@mui/internal-docs-kit` in your client renderer.

[How Docs Kit works](./HOW_IT_WORKS.md)
