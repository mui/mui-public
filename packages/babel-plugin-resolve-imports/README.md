# @mui/internal-babel-plugin-resolve-imports

A Babel plugin that resolves import specifiers written for the Node.js resolution algorithm to specifiers that follow the ESM resolution algorithm.

See [Mandatory file extensions](https://nodejs.org/docs/v20.16.0/api/esm.html#mandatory-file-extensions) in the Node.js docs:

> A file extension must be provided when using the import keyword to resolve relative or absolute specifiers. Directory indexes (For example './startup/index.js') must also be fully specified.
>
> This behavior matches how import behaves in browser environments, assuming a typically configured server.

This changes imports in the build output from

```tsx
// packages/mui-material/build/index.js
export * from './Accordion';

// packages/mui-material/build/Breadcrumbs/BreadcrumbCollapsed.js
import MoreHorizIcon from '../internal/svg-icons/MoreHoriz';
```

to

```tsx
// packages/mui-material/build/index.js
export * from './Accordion/index.js';

// packages/mui-material/build/Breadcrumbs/BreadcrumbCollapsed.js
import MoreHorizIcon from '../internal/svg-icons/MoreHoriz.js';
```

## Options

- `outExtension`: The extension to use when writing the output.
  Careful: if you don't specify it, this plugin doesn't replace extensions at all, and your bundles are likely broken.
  It's optional so you can use this plugin together with the aliasing to source that the MUI repositories use everywhere.
  That way, it can stay in the pipeline even when it isn't strictly necessary.
