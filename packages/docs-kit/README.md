# Docs Kit

In a Next.js 16 App Router site with React 19, install `@mui/internal-docs-kit`, `@next/mdx` (match your Next.js version), `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`.

From a checkout, run `pnpm -F @mui/internal-docs-kit build` and use `packages/docs-kit/build`.

## Configure the app

Create `docs-kit.config.mjs` beside `next.config.mjs`.

```js
/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
export default {
  include: ['src/app/**/page.mdx'],
  types: { tsconfig: 'tsconfig.json' },
};
```

For navigation and search, add `pageIndexes: { Components: 'src/app/components/page.mdx' }`. List each public child in that file, for example `- [Dialog](/components/dialog)`.

In `next.config.mjs`, add the Docs Kit plugins and wrap your Next.js config.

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

const nextConfig = { pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'] };
export default withDocs(withMDX(nextConfig), docs);
```

Keep your own plugins in the same arrays. For Turbopack, use package names or absolute paths with serializable options. For static export, add `output: 'export'` to `nextConfig`.

## Register MDX components

Import `@mui/internal-docs-kit/syntax.css` in the root layout. Register your site's renderers in `src/mdx-components.tsx` or `mdx-components.tsx`.

```tsx
import { CodeBlock, Demo } from './renderers';
import { Reference } from './Reference';

export function useMDXComponents() {
  return { CodeBlock, Demo, Reference };
}
```

Use `useDemo` and `useCodeBlock` from `@mui/internal-docs-kit` in client renderers. `Reference` receives `data: null` while API extraction is pending.

## Add a demo and API reference

In `src/app/components/dialog/page.mdx`, reference a demo directory and a package your TypeScript project can resolve.

```mdx
<Demo src="./demos/hero" />

<Reference of="@base-ui/react/dialog" part="Root" />
```

List variants in display order in the page's `demos/hero/index.ts`.

```ts
import CssModules from './css-modules';
import Tailwind from './tailwind';

export default { CssModules, Tailwind };
```

## Run

Add `.docs-kit/` to `.gitignore` and update the scripts in `package.json`.

```json
{
  "scripts": {
    "dev": "docs-kit generate --watch -- next dev",
    "build": "docs-kit generate && next build"
  }
}
```

Run `pnpm dev` or `pnpm build` from the app root. For API data alone, run `pnpm exec docs-kit generate --mode types`.

[How Docs Kit works](./HOW_IT_WORKS.md)
