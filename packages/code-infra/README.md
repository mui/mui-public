# @mui/internal-code-infra

Scripts and configs to be used across MUI repos.

## Documentation

This is stored in the `docs` top-level directory.

[Read in Markdown](../../docs/app/code-infra/page.mdx)

[Read in Browser](https://mui-internal.netlify.app/code-infra)

## Base UI utility lint rules

Pass `baseUiUtils: true` to `createBaseConfig` from `@mui/internal-code-infra/eslint` to
enable the `mui` rules for realm-sensitive DOM APIs, shadow DOM traversal, global
timers, and React layout effects. The preset applies to package source under
`packages/*/src` and excludes tests, specs, and test helpers. TypeScript's project
service needs a tsconfig that includes the linted source files.

The `mui/no-event-target` rule recommends `getTarget(event)` for native DOM
events to recover the original target across shadow roots. If you intentionally
need the retargeted value, use a targeted ESLint exemption.

ESLint can fix direct React layout-effect calls when the React import has
another use and the utility import can be added or reused safely.

When a utility implements one of the recommended APIs, an inline prehydration
script runs before imports are available, or a shared scheduler intentionally
outlives a component, disable only the applicable rule at the call site and
explain why the native behavior is needed.

```ts
// eslint-disable-next-line mui/no-global-timers -- This shared scheduler outlives individual components.
setTimeout(flushQueue, 0);
```

### Use a lint-only DOM deprecation overlay

To use `@typescript-eslint/no-deprecated` for `closest`, `contains`, and
`activeElement`, add an `eslint-env.d.ts` file at the repository root with the
following import. Include this file only in the ESLint TypeScript project.

```ts
import '@mui/internal-code-infra/eslint/base-ui-dom-deprecations';
```

Create a lint-only `tsconfig.eslint.json` that extends the compiler options used
by your package source. Include the overlay import and every source file the
preset lints. Adjust the source patterns and inherited exclusions for your
repository. Enable `allowJs` if the preset lints JavaScript sources.

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "allowJs": true },
  "include": ["eslint-env.d.ts", "packages/*/src/**/*"],
  "exclude": ["**/*.test.*", "**/*.spec.*"]
}
```

Set `baseUiUtilsProject` to enable the preset with that config. The project path
is relative to `baseDirectory`. Set `baseUiUtils: false` to disable the preset.

```js
import { createBaseConfig } from '@mui/internal-code-infra/eslint';

export default createBaseConfig({
  baseDirectory: import.meta.dirname,
  baseUiUtilsProject: './tsconfig.eslint.json',
});
```

In this mode, `no-deprecated` replaces the three native member rules. It also
reports other deprecated APIs and can flag method references as well as calls.
Update targeted exemptions for intentional uses of these members to
`@typescript-eslint/no-deprecated`. The realm, timer, constructor, event target, and React
rules continue to use their own checks. Keep the overlay out of build and
editor tsconfigs to scope the deprecation annotations to linting.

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

`code-infra build` and `code-infra build-new` use `babel.config.mjs` at the workspace root
when present. Otherwise, the built-in Babel config hoists static JSX in packages that list `react` in `dependencies` or `peerDependencies`, and adds development display names for React, Base UI and MUI X component wrappers.

### Minifying errors

`extract-error-codes` always extracts error codes. `build` and
`build-new` minify errors in packages that declare `#formatErrorMessage` in `imports`, which
minified errors call. They reject error-code flags in any other package. Without flags, they use `docs/data/errors/error-codes.json` at
the workspace root and `opt-out` detection. Pass the same values to every command when the
defaults don't fit:

```bash
code-infra build --error-codes-path docs/src/error-codes.json --error-codes-detection opt-in
code-infra extract-error-codes --path docs/src/error-codes.json --detection opt-in
```

- `--error-codes-path` (`--path` for extraction) selects the JSON file. Bare paths start at the
  workspace root. Prefix a path with `./` or `../` to resolve it from the current directory instead.
  `--errorCodesPath` is a deprecated alias of `--path`.
- `--error-codes-detection` (`--detection` for extraction) defaults to `opt-out`, which minifies
  all eligible errors except those marked with `/* minify-error-disabled */`. Use `opt-in` to
  minify only errors marked with `/* minify-error */`.

Code-infra owns error minification: workspace Babel configs must not add
`@mui/internal-babel-plugin-minify-errors` themselves. Support for workspace configs can be
removed once MUI X has deleted its own.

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
config with `getBaseConfig` reduced to transforms Oxc lacks, including static JSX hoisting for React packages,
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
