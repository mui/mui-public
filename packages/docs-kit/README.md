# Docs Kit

In a Next.js 16 App Router site with React 19, install `@mui/internal-docs-kit`, `@next/mdx` (match your Next.js version), `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`.

## Configure the app

Create `docs-kit.config.mjs` beside `next.config.mjs`.

```js
/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
export default { titleSuffix: ' | Docs' };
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
