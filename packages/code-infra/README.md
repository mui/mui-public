# @mui/internal-code-infra

Scripts and configs to be used across MUI repos.

## Documentation

This is stored in the `docs` top-level directory.

[Read in Markdown](../../docs/app/code-infra/page.mdx)

[Read in Browser](https://mui-internal.netlify.app/code-infra)

## Publishing packages

1. Go to the publish action -

- [Base UI](https://github.com/mui/base-ui/actions/workflows/publish.yml)
- [Core](https://github.com/mui/material-ui/actions/workflows/publish.yml)
- [MUI X](https://github.com/mui/mui-x/actions/workflows/publish.yml)

2. Choose "Run workflow" dropdown

   > - **Branch:** master
   > - **Commit SHA to release from:** the commit that contains the merged release on master. This commit is linked to the GitHub release.
   > - **Run in dry-run mode:** Used for debugging.
   > - **Create GitHub release:** Keep selected if you want a GitHub release to be automatically created from the changelog.
   > - **npm dist tag to publish to** Use to publish legacy or canary versions. The publish fails before it publishes anything when a dist-tag would move to a lower version. `latest` and `latest-*` also cannot move to a prerelease unless they already point to one, and `latest-*` cannot change its major.

3. Click "Run workflow"
4. Refresh the page to see the newly created workflow, and click it.
5. The next screen shows "@username requested your review to deploy to npm-publish", click "Review deployments" and authorize your workflow run. **Never approve workflow runs you didn't initiaite.**

> [!NOTE]
> A CI dry run (`code-infra publish --ci --dry-run`) runs the same dist-tag check. On a branch that does not publish to `latest`, pass the dist-tag of the release to it, for example `--tag next` for prereleases or `--tag latest-v8` for a previous major.

> [!IMPORTANT]
> Go through the below steps if there is an error that says `The following packages are new and need to be published manually first` in the publish flow.

### Adding and publishing new packages

Whenever new packages are added to the repo (that will get published to npm) or a private package is turned into a public one, follow the below steps before invoking the publish workflow of the previous section.

> [!NOTE]
> This applies to packages published to npm, which is where Trusted Publishing needs the package to already exist. Packages that set `publishConfig.registry` to another registry are skipped by this check and need none of these steps.

1. Go to your repo's code base on your system, then log in to npm using

```bash
npm login
```

2. Once logged-in, open terminal and run:

```bash
pnpm code-infra publish-new-package
```

This command detects the new public packages in the repo and asks for your confirmation before publishing them to the npm registry. Add the `--dryRun` flag to skip the actual publishing.
If publishing fails with npm asking for `otp`, run the command again with 6 digit auth code from your authenticator app where you've added npm; Google Authenticator, Authy or similar:

```bash
pnpm code-infra publish-new-package --otp=123456
```

3. Go to the settings link for each package, for example, `https://www.npmjs.com/package/<pkg-name>/access`, and setup `Trusted Publisher`.
4. In the `Select your publisher` step in the above link, click on the `GitHub Actions` button to configure GitHub Actions-based trusted publishing.
5. Fill in the details of the repo -
   1. `Organization or user` as `mui`,
   2. `Repository` as per the new package
   3. `Workflow filename*` should be `publish.yml`
   4. `Environment name` should be `npm-publish` or `npm-publish-internal` based on whether the package is user facing package or internal package respectively.
6. In the `Publishing access` section, toggle the recommended option of `Require two-factor authentication and disallow tokens`.
7. Finally, save the changes by clicking on `Update Package Settings` button.

After following these steps, the `Publish` workflow can be invoked again.

## Agent skills

The agent skills previously shipped with this package now live at the repository root. See [Install instructions](../../README.md#agent-skills).

## Building packages

`code-infra build` and `code-infra build-new` look for `babel.config.js` at the workspace root,
then `babel.config.mjs`, then use the built-in Babel config. The built-in config hoists static JSX
outside test files and adds development display names for React, Base UI and MUI X component wrappers.
Both commands inline `process.env.MUI_RELEASE_DATE` alongside `process.env.MUI_VERSION` and its parts.
The date is a decimal string of milliseconds since the Unix epoch at local midnight on the build day,
computed once for all bundles.

### Minifying errors

- `--error-codes-path` points to a JSON file relative to the package being built. The built-in
  config uses `docs/data/error-codes.json` if present. This is also the default output of
  `code-infra extract-error-codes`, relative to the directory where you run it.
- `--error-codes-detection opt-in` (default) minifies errors marked with `/* minify-error */`.
  Use `opt-out` to minify all eligible errors except those marked with `/* minify-error-disabled */`.
  Match the `--detection` setting used to extract the codes.

For example, a package two levels below the workspace root can use a shared file with
`code-infra build --error-codes-path ../../docs/data/error-codes.json --error-codes-detection opt-out`.
Map `#formatErrorMessage` in the package's `imports` to the formatter. Without a workspace config,
the build requires an error codes file if the package declares that import or you pass either flag.

A workspace config controls error minification itself. Remove it in the same change that adds the
flags. Support for workspace configs is transitional and can be removed once Material UI, Base UI
and MUI X have deleted theirs.

## Upcoming tsdown builds

`code-infra build-new` is experimental. It compiles the `src` modules behind the package's
`exports`, `imports` and `bin`, plus every module they import, to the `publishConfig.directory` with
tsdown, keeping every package import external. Modules loaded with
`new URL('./file', import.meta.url)`, such as workers, are built too, and the URL points at their
output. It copies files with tsdown's `copy` option using the same `--copy` rules as
`code-infra build`. It writes the same `package.json` as `code-infra build` (the deprecated
`--no-expand` keeps `exports`/`imports` patterns). Every JavaScript file starts with the package's
license header. Oxc strips types, compiles JSX and lowers syntax for the `stable` (ESM) and `node`
(CJS) browserslist environments, and `MUI_VERSION` variables are inlined. Babel runs the selected
config with `getBaseConfig` reduced to transforms Oxc lacks, including static JSX hoisting,
error minification when configured, display names, React
pure annotations, prop-types removal and clsx optimization, plus the React compiler with
`--enableReactCompiler`. Babel helpers, and the helpers Oxc's lowering needs, are imported from the
`@babel/runtime` version the package depends on; the build fails when the output imports them
without that dependency. Declarations come from tsdown's `dts` with the workspace TypeScript 7 `tsc`
and the package's `tsconfig.build.json` (`--no-buildTypes` skips them); hand-written `.d.ts` files
need explicit exports. The output keeps `export * as` and `import * as` namespaces, which Rolldown
turns into `<name>_exports` objects in unbundled builds. A namespace stays an object when Rolldown
inlines its constants into it, when the module reads it itself, or, in JavaScript, when it is
imported next to a default import or by a quoted name. The output is validated with publint, as in
`code-infra build`. The output isn't minified, and CJS files start with `"use strict"`. With
`--cjsCopy`, imported `.cjs` sources are emitted unchanged and imported as-is, as in
`code-infra build`, and the local modules they `require` are built at the paths they name; the build
fails when no bundle outputs a module at that path. `--cjsCopy` is deprecated: only
`@mui/material-nextjs` needs it, until `next` has an `exports` map
([vercel/next.js#77200](https://github.com/vercel/next.js/issues/77200)). Continue using
`code-infra build` for package builds.
