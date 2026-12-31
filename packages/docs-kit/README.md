# Docs Kit

In a Next.js 16 App Router site with React 19, install `@mui/internal-docs-kit`, `@next/mdx` (match your Next.js version), `@mdx-js/loader`, `@mdx-js/react` and `remark-gfm`.

## Configure the app

Create `docs-kit.config.mjs` beside `next.config.mjs`. With webpack, it can't use top-level `await`. Restart the dev server after changing it.

```js
const navigation = {
  Guides: [{ url: '/guide' }, { url: '/price', title: 'Pricing' }],
};

/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Append the site name to page titles inferred from MDX headings.
  titleSuffix: ' | Docs',

  // Optional. Map navigation URLs to searchable MDX files and group them by section.
  pages: Object.entries(navigation).flatMap(([group, pages]) =>
    pages.map((page) => ({ ...page, group, file: `src/app${page.url}/page.mdx` })),
  ),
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
    rehypePlugins: ['@mui/internal-docs-kit/rehype'],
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
import { Reference } from './Reference';

export function useMDXComponents() {
  return { CodeBlock, Demo, Reference };
}
```

Use `useDemo` and `useCodeBlock` from `@mui/internal-docs-kit` in client renderers. `Reference` receives `data: null` while API extraction is pending.

Inline code that names a documented export links to its API reference as `<code><a href>…</a></code>`. To render it differently, register `TypeLink`. It receives `href`, `name` and `children`. Unlinked inline code renders through `code`.

```tsx
function TypeLink({ href, name, children }) {
  return (
    <a href={href} className="type-link" data-type={name}>
      <code>{children}</code>
    </a>
  );
}
```

## Add a demo and API reference

Reference a demo module and a package your TypeScript project can resolve.

```mdx
<Demo src="./demos/hero.ts" />

<Reference of="@base-ui/react/dialog" part="Root" />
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
    "build": "docs-kit prepare && next build",
    "docs:api": "docs-kit generate"
  }
}
```

Commit the `reference/` folder. It holds the API data as YAML, one file per module, and `next build` uses it without reading types. The dev script updates it as types change. Set `referenceDir` to move it.

In CI, run `docs-kit generate --check` to fail when the committed files are outdated.

## Use search data

Import the listed pages. In development, the import updates when generation finishes.

```tsx
import search from '@mui/internal-docs-kit/search-index';
```

To search pages, headings and API entries from a client component, pass a loader to `useSearch`. Pages are grouped by their `group`, or under `Pages`. Set `visibility: 'all'` to include private pages. `error` is set when the data or index fails to load; the next mount retries.

```tsx
'use client';
import { useSearch } from '@mui/internal-docs-kit';

const loadPages = () => import('@mui/internal-docs-kit/search-index');

const { results } = useSearch({ pages: loadPages, query });
```

The index loads on mount. To load it when search first opens, pass `pages: open ? loadPages : undefined`.

[How Docs Kit works](./HOW_IT_WORKS.md)
