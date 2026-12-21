# Docs Kit

In a Next.js 16 App Router site with React 19, install `@mui/internal-docs-kit`, `@next/mdx` (match your Next.js version), `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`.

## Configure the app

Create `docs-kit.config.mjs` beside `next.config.mjs`. With webpack, it can't use top-level `await`.

```js
const navigation = {
  Guides: [{ url: '/guide' }, { url: '/price', title: 'Pricing' }],
};

/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Append the site name to page titles inferred from MDX headings.
  titleSuffix: ' | Docs',

  // Optional. Map navigation URLs to searchable MDX files.
  pages: Object.values(navigation)
    .flat()
    .map((page) => ({ ...page, file: `src/app${page.url}/page.mdx` })),
};

export default docsConfig;
```

If Next.js uses a workspace root above the docs app, set `root: import.meta.dirname` in `docs-kit.config.mjs`.

In `next.config.mjs`, add the Docs Kit plugins and wrap your Next.js config.

```js
import createMDX from '@next/mdx';
import { withDocs } from '@mui/internal-docs-kit/nextjs';
import docs from './docs-kit.config.mjs';

const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm', '@mui/internal-docs-kit/remark'],
  },
});

const nextConfig = { pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'] };
export default withDocs(withMDX(nextConfig), docs);
```

Keep your own plugins in the same arrays. For Turbopack, use package names or absolute paths with serializable options. For static export, add `output: 'export'` to `nextConfig`.

### Add shared deployment settings

MUI docs sites can add the Next.js and Netlify settings they share with `withDeploymentConfig`. Apply it first. Your own settings take precedence.

```js
import { withDeploymentConfig, withDocs } from '@mui/internal-docs-kit/nextjs';

export default withDocs(withMDX(withDeploymentConfig(nextConfig)), docs);
```

It sets `DEPLOY_ENV` to `production`, `staging`, `pull-request` or `development`, and `SHOW_PRIVATE_PAGES` to `'false'` in production and staging. `process.env` has both as soon as the module is imported.

## Register MDX components

Import `@mui/internal-docs-kit/syntax.css` in the root layout. Register your site's renderers in `src/mdx-components.tsx` or `mdx-components.tsx`.

```tsx
import { CodeBlock, Demo } from './renderers';

export function useMDXComponents() {
  return { CodeBlock, Demo };
}
```

Use `useDemo` and `useCodeBlock` from `@mui/internal-docs-kit` in client renderers.

## Add a demo

Reference a demo module from MDX.

```mdx
<Demo src="./demos/hero.ts" />
```

Use `eager` to prehighlight the source or `eager={false}` to defer highlighting. Omit it to follow `prehighlightDemoCount`.

List variants in display order in `demos/hero.ts`.

```ts
import CssModules from './hero/css-modules';
import Tailwind from './hero/tailwind';

export default { CssModules, Tailwind };
```

## Run

Add `.docs-kit/` to `.gitignore` and update your scripts in `package.json`.

```json
{
  "scripts": {
    "dev": "docs-kit generate --watch -- next dev",
    "build": "docs-kit generate && next build"
  }
}
```

For API data alone, run `pnpm exec docs-kit generate --mode types`.

## Use search data

Import the listed pages from the config file. In development, the import updates when generation finishes.

```tsx
import search from '../docs-kit.config.mjs?search';
```

Declare the module once for TypeScript.

```ts
declare module '*/docs-kit.config.mjs?search' {
  const pages: import('@mui/internal-docs-kit').SearchPage[];
  export default pages;
}
```

[How Docs Kit works](./HOW_IT_WORKS.md)
