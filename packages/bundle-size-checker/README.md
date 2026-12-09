# Bundle size checker

A tool to check and track the bundle size of MUI packages.

## Features

- Measures minified and gzipped bundle sizes of packages and components
- Compares bundle sizes between versions
- Generates Markdown reports
- Uploads snapshots to S3 for persistent storage and comparison

## Usage

### CLI

```bash
bundle-size-checker [options]
```

Options:

- `--analyze`: creates a report for each bundle (using `rollup-plugin-visualizer`)
- `--debug`: builds with readable output (no name mangling or whitespace collapse, but still tree-shakes)
- `--verbose`: shows more detailed information during compilation
- `--output`, `-o`: path to output the size snapshot JSON file
- `--filter`, `-F`: filters entry points by glob patterns applied to their IDs
- `--concurrency`, `-c`: number of workers to use for parallel processing

### Configuration

Create a `bundle-size-checker.config.js` or `bundle-size-checker.config.mjs` file:

```js
import { defineConfig } from '@mui/internal-bundle-size-checker';

export default defineConfig(async () => {
  return {
    entrypoints: [
      // String entries (simple format)
      '@mui/material', // Will bundle `import * as ... from '@mui/material'`
      '@mui/material/Button', // Will bundle `import * as ... from '@mui/material/Button'`
      '@mui/material#Button', // Will bundle `import { Button } from '@mui/material'`

      // Object entries (advanced format)
      {
        id: 'custom-button',
        code: `import Button from '@mui/material/Button'; console.log(Button);`,
      },
      // Object entries with import and importedNames
      {
        id: 'material-button-icons',
        import: '@mui/material',
        importedNames: ['Button', 'IconButton'],
      },
      // Object entry with custom externals
      {
        id: 'custom-externals',
        import: '@mui/material',
        importedNames: ['Button'],
        externals: ['react', 'react-dom', '@emotion/styled'],
      },
      // Object entry that automatically extracts externals from package.json peer dependencies
      {
        id: 'auto-externals',
        import: '@mui/material',
        importedNames: ['Button'],
        // When externals is not specified, peer dependencies will be automatically excluded
      },
      // Expand a package into one entry per export from its package.json.
      // Wildcard subpath exports (e.g. `"./*"`) are expanded against the files
      // present in the installed package directory.
      { id: '@mui/material', expand: true },
      // Expand with glob exclusions (matched against the export subpath, e.g. `styles/colors`)
      {
        id: '@mui/material',
        expand: { exclude: ['styles/**', 'internal/*'] },
      },
      // ...
    ],
    // Optional upload configuration
    upload: {
      project: 'organization/repository',
      branch: 'main', // Optional, defaults to current git branch
      isPullRequest: false, // Optional, defaults to false
    },
  };
});
```

### S3 upload

When you provide the `upload` configuration, the CLI uploads the snapshot to S3 after generation.

The snapshot is uploaded to:

```bash
s3://mui-org-ci/artifacts/{project}/{commit-sha}/size-snapshot.json
```

The following tags are applied:

- `isPullRequest`: `'yes'` or `'no'`
- `branch`: the branch name

Required AWS environment variables:

- `AWS_ACCESS_KEY_ID` or `AWS_ACCESS_KEY_ID_ARTIFACTS`
- `AWS_SECRET_ACCESS_KEY` or `AWS_SECRET_ACCESS_KEY_ARTIFACTS`
- `AWS_REGION` or `AWS_REGION_ARTIFACTS` (defaults to `'eu-central-1'`)

If the upload fails, the CLI exits with an error code.

## API

The library exports the following functions:

- `defineConfig()`: helper for defining configuration with TypeScript support
- `loadConfig()`: loads configuration from a file
- `calculateSizeDiff()`: calculates size differences between snapshots
- `renderMarkdownReport()`: generates Markdown reports from size comparisons
- `fetchSnapshot()`: fetches size snapshots from S3
