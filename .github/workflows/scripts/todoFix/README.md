# Writing comments the workaround fix workflow can act on

The [workaround fix workflow](../../todo-fix-workflow.md) removes a workaround once the thing it waits for is done. It finds comments that ask for a change and say when to make it. Once that is the case, it opens a draft pull request, or lists the item in the tracking issue when a person has to act.

A comment it doesn't recognize is never looked at, so the wording matters. The bracket syntax below is read exactly; free-form wording is recognized by patterns.

## Recommended form

Write the condition in brackets, in the syntax that the `todoConditions` option of `@mui/internal-code-infra`'s ESLint config lints (`unicorn/expiring-todo-comments`):

```js
// TODO [<condition>]: <what to do>
```

`FIXME` and `XXX` work the same way, in any case, and an author can come before the bracket: `TODO @alice [acme/lib#17]: …`. Separate several conditions with commas: any one is enough.

| Condition                   | Example                                           | Met when                                                          | Checked by |
| :-------------------------- | :------------------------------------------------ | :---------------------------------------------------------------- | :--------- |
| Issue or pull request       | `TODO [acme/lib#17]: …`, `TODO [#17]: …`          | It is finished, as below                                          | Collector  |
| GitHub issue or PR URL      | `TODO [https://github.com/acme/lib/issues/17]: …` | It is finished, as below                                          | Collector  |
| Date                        | `TODO [2027-01-01]: …`                            | The date has passed, in UTC                                       | Collector  |
| This package's version      | `TODO [>=9]: …`                                   | `version` reaches it                                              | Collector  |
| Node.js version             | `TODO [engine:node@>=24]: …`                      | The lowest version `engines.node` allows reaches it               | Collector  |
| Minimum peer version        | `TODO [peer:react@>=20]: …`                       | The lowest version in `peerDependencies` reaches it               | Collector  |
| Dependency version          | `TODO [next@>=16]: …`                             | The lowest version in `dependencies` or `devDependencies` does    | Collector  |
| Dependency added or removed | `TODO [+foo]: …`, `TODO [-foo]: …`                | The package is in, or not in, `dependencies` or `devDependencies` | Collector  |
| Anything else checkable     | `TODO [when: all index files are migrated]: …`    | The agent finds it true                                           | Agent      |

- Versions are read from the nearest `package.json`, the package the file is in. A version or dependency that isn't declared there is never met.
- A range the collector can't read simply, such as `catalog:`, `workspace:` or `*`, goes to the agent. So does any other text in the brackets.
- A pre-release meets a partial version: `[>=10]` is met by `10.0.0-alpha.0`, `[>=10.0.0]` isn't.
- Only the first line needs the bracket; the message can continue on the next lines.
- The message says what to do. It doesn't need the removal wording that free-form comments need.

Comments without a bracket are read as before, below, so a repository can migrate one comment at a time.

## Free-form comments

```js
// TODO: remove <what> once <owner>/<repo>#<number> is fixed
// TODO: remove <what> once <a condition this repository's files can show>
```

## Free-form wording that is recognized

### Waiting on a GitHub issue or pull request

The comment is held back until the link is finished: an issue closed as completed or as a duplicate, or a merged pull request. An issue closed as not planned, a pull request closed without merging, and a link that can't be read all stay held back.

| Comment                                                                                  | Acted on                                                                             |
| :--------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| `// TODO: remove once acme/lib#17 is fixed`                                              | When #17 is finished                                                                 |
| `// TODO: remove once #17 is fixed`                                                      | When #17 in this repository is finished                                              |
| `// TODO: remove once https://github.com/acme/lib/pull/17 is released`                   | When #17 is merged and the installed version contains it                             |
| `// Workaround for https://github.com/acme/lib/issues/17`                                | When #17 is finished; `Workaround for` plus a link needs no other wording            |
| `// TODO: remove once acme/lib#17 and acme/lib#18 are fixed`                             | When both are finished                                                               |
| `// TODO: remove once acme/lib#17 or acme/lib#18 is fixed`                               | When either is finished                                                              |
| `// TODO: remove once acme/lib#17, acme/lib#18, and acme/lib#19 are fixed`               | Unclear, so avoid it: only plain `and` or `or` between links is interpreted reliably |
| `// TODO: remove once acme/lib#17 is fixed and Node 24 is the minimum supported version` | When #17 is finished and Node.js 24 is the minimum supported version                 |

### Waiting on something else

The condition is checked against the repository's own files on every run.

| Comment                                                                       | Waits for                                   |
| :---------------------------------------------------------------------------- | :------------------------------------------ |
| `// TODO: remove this fallback once Node 24 is the minimum supported version` | `engines`                                   |
| `// TODO: drop the override once @babel/core stops depending on semver@6`     | Installed versions                          |
| `// TODO: once React 20 is the minimum supported version, simplify this`      | `peerDependencies`; the wait can come first |
| `// FIXME: re-enable this rule after we enable eslint-plugin-foo`             | The lint configuration                      |
| `// TODO v9: remove the deprecated prop`                                      | The repository reaching v9                  |

### Background links

A link introduced by `see`, `background:`, `context:`, `reference:` or `more info:` supports the condition and doesn't hold the comment back.

| Comment                                                                                         | Result                                                                    |
| :---------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ |
| `// TODO: remove this fallback once Node 24 is the minimum supported version (see acme/lib#42)` | When the Node.js condition is met; the state of #42 is taken into account |
| `// TODO: remove this fallback once Node 24 is the minimum supported version. See acme/lib#42`  | When the Node.js condition is met; #42 is not looked up                   |

If the link is what you wait for, put it in the condition. Write `once acme/lib#42 is fixed`, not `once fixed (see acme/lib#42)`.

### Wording

- **Markers:** `TODO`, `FIXME`, `HACK`, `WORKAROUND` and `@todo` in any case; `XXX`, `TEMP` and `TEMPORARY` in uppercase only. The marker must come first in the comment. `TODO(alice):` works.
- **Actions:** remove, drop, delete, revert, clean up, get rid of, enable, re-enable, uncomment, restore, replace, undo, unpin, bump, upgrade, switch, migrate, simplify. Keep the words of an action together: `clean up this`, not `clean this up`.
- **Waits:** when, after, once, until, as soon as, so we can, so it can. The action and the wait must be within 80 characters of each other, in either order.
- **Without a marker,** only an instruction counts: remove, drop, delete, revert, clean up or get rid of must start the comment or a sentence, followed by `once` or `until` within 60 characters on the same line. For example, `// Remove this shim once acme/lib#17 is fixed`.

### Comment syntax

`//`, `#`, `/* */`, `{/* */}` and `<!-- -->` all work, also after code on the same line. A comment can continue over up to four lines from its first matching line:

```js
// TODO: remove this fallback once the fix in
// acme/lib#17 is released
```

In a multi-line block comment, start each line with `*`:

```js
/**
 * TODO: remove this fallback once acme/lib#17 is fixed
 */
```

After a lint directive, add a marker:

```js
// eslint-disable-next-line no-console -- TODO: remove once acme/lib#17 is fixed
```

## Free-form wording that is not recognized

| Comment                                                         | Problem                                     | Write instead                                                                   |
| :-------------------------------------------------------------- | :------------------------------------------ | :------------------------------------------------------------------------------ |
| `// TODO: clean this up`                                        | No condition                                | `// TODO: clean up this fallback once Node 24 is the minimum supported version` |
| `// TODO: acme/lib#17`                                          | No action or wait                           | `// TODO: remove once acme/lib#17 is fixed`                                     |
| `// See acme/lib#17`                                            | Only a reference                            | `// Workaround for acme/lib#17`                                                 |
| `// Workaround for a Safari bug`                                | No link or condition                        | `// Workaround for acme/lib#17`                                                 |
| `// TODO: remove in v9`                                         | `in` is not a wait                          | `// TODO [>=9]: remove this`                                                    |
| `// TODO(v9): remove this`                                      | The version must follow the marker directly | `// TODO [>=9]: remove this`                                                    |
| `// TODO: remove if React 20 is the minimum supported version`  | `if` is not a wait                          | `// TODO: remove once React 20 is the minimum supported version`                |
| `// Remove this when React 20 is the minimum supported version` | `when` needs a marker                       | `// TODO: remove this when React 20 is the minimum supported version`           |
| `// We should remove this once acme/lib#17 is fixed`            | Not an instruction, and no marker           | `// TODO: remove this once acme/lib#17 is fixed`                                |

This one is recognized but works poorly:

| Comment                                                                      | Problem                                                            | Write instead                  |
| :--------------------------------------------------------------------------- | :----------------------------------------------------------------- | :----------------------------- |
| `// TODO: remove once https://github.com/acme/lib/discussions/17 is settled` | The discussion is not looked up, only issues and pull requests are | Link the issue or pull request |

Comments in these files are skipped:

- Changelogs, release notes, lockfiles, snapshots, fixtures and vendored code.
- `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` and `CODEOWNERS`.

The full list is `EXCLUDES` in [`collect.mjs`](./collect.mjs).

## What is only reported

Comments in top-level dot-folders, such as `.github/`, and in `DESIGN.md`, `AGENTS.md` and `CLAUDE.md` are recognized like any other, but the workflow never opens pull requests for them. This is deliberate: automation should not edit CI configuration or agent instructions. Once the condition is met, the tracking issue lists the change for a person to make.

## One pull request or several

- Comments waiting on the same link share one pull request, across files. Use the same link for every part of a workaround that should go together.
- Comments waiting to enable the same thing also share one, for example `once we enable eslint-plugin-foo`. A scope after the name, introduced by `in`, `for` or `on`, keeps them apart: `enable react-compiler in docs` and `enable react-compiler in dashboard` are separate. Single-word names, such as `enable prettier`, are not grouped.
- Bracket comments that only list links share one the same way. Other bracket comments get their own, unless they wait to enable the same thing, as in `[when: we enable eslint-plugin-foo]`.
- Comments in files that are only reported are tracked apart from the ones in source code, even with the same link.
- Any other condition gets its own pull request, unless the same file repeats the exact comment.

## Keeping a workaround

Closing the pull request doesn't stop the workflow from proposing the change again. Edit the comment on the default branch: update what it waits for, or drop the request and only explain why the code is there.
