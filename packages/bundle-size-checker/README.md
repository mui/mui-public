# Bundle Size Checker

A tool to check and track the bundle size of MUI packages.

## Features

- Measures minified and gzipped bundle sizes of packages and components
- Compares bundle sizes between versions
- Generates markdown reports
- Uploads snapshots to S3 for persistent storage and comparison

## Usage

### CLI

```bash
bundle-size-checker [options]
```

Options:

- `--analyze`: Creates a `treemap.html` (using rollup-plugin-visualizer) and a `modules.json` for each bundle, in its folder under `build/`. `modules.json` lists each module's size before minification and what imports it
- `--debug`: Build with readable output (no name mangling or whitespace collapse, but still tree-shake)
- `--verbose`: Show more detailed information during compilation
- `--output`, `-o`: Path to output the size snapshot JSON file
- `--filter`, `-F`: Filter entry points by glob pattern(s) applied to their IDs
- `--concurrency`, `-c`: Number of workers to use for parallel processing
- `--no-upload`: Only measure, even when the configuration enables uploads and PR comments. Needed in CI environments other than CircleCI

#### Compare two snapshots

```bash
bundle-size-checker compare <base> <head>
```

Checks that the head snapshot is a saving over the base snapshot, prints the changes as Markdown and exits with code 1 when it isn't. It fails when:

- No entry saves at least `--min-saving` gzipped bytes (default: `100`).
- An entry grows by more than `--max-growth` times the largest saving (default: `0.1`).
- An entry is in only one of the snapshots.

Use `--json` to get every changed entry. Both snapshots have to come from the same configuration and `--filter`.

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

### S3 Upload

When the `upload` configuration is provided, the snapshot will be uploaded to S3 after generation.

The snapshot will be uploaded to:

```bash
s3://mui-org-ci/artifacts/{project}/{commit-sha}/size-snapshot.json
```

The following tags will be applied:

- `isPullRequest`: 'yes' or 'no'
- `branch`: The branch name

Required AWS environment variables:

- `AWS_ACCESS_KEY_ID` or `AWS_ACCESS_KEY_ID_ARTIFACTS`
- `AWS_SECRET_ACCESS_KEY` or `AWS_SECRET_ACCESS_KEY_ARTIFACTS`
- `AWS_REGION` or `AWS_REGION_ARTIFACTS` (defaults to 'eu-central-1')

If the upload fails, the CLI will exit with an error code.

## API

The library exports the following functions:

- `defineConfig`: Helper for defining configuration with TypeScript support
- `loadConfig`: Loads configuration from file
