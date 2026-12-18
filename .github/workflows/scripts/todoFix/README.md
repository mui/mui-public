# Writing comments the workaround fix workflow can act on

The [workaround fix workflow](../../todo-fix-workflow.md) acts on a TODO comment once the condition it waits for is met. It opens a draft pull request that does what the comment says, or lists the item in the tracking issue when a person has to act.

## Syntax

The workflow reads only the syntax that the `todoConditions` option of `@mui/internal-code-infra`'s ESLint config lints (`unicorn/expiring-todo-comments`). Turn the option on, so lint keeps the comments well-formed:

```js
// TODO [<condition>]: <what to do>
```

`FIXME` and `XXX` work the same way, in any case. The marker must start the comment, and the bracket must follow it, with an optional author in between: `TODO @alice [acme/lib#17]: …`. Separate several conditions with commas: any one is enough. The message says what to do; it can continue on the next lines.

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

- A link is finished when the issue closed as completed or as a duplicate, or the pull request merged. An issue closed as not planned, a pull request closed without merging, and a link that can't be read are not. The agent still checks that the fix is released and installed before it acts.
- A bare `#17` always means the repository the comment is in, so never use it for an upstream issue.
- Versions are read from the nearest `package.json`, the package the file is in. A version condition on a package that isn't declared there is never met.
- A range the collector can't read simply, such as `catalog:`, `workspace:` or `*`, goes to the agent. So does any other text in the brackets, including links to anything but an issue or pull request.
- A pre-release meets a partial version: `[>=10]` is met by `10.0.0-alpha.0`, `[>=10.0.0]` isn't.

`//`, `#`, `/* */`, `{/* */}` and `<!-- -->` all work, also after code on the same line. In a multi-line block comment, start each line with `*`:

```js
/**
 * TODO [acme/lib#17]: remove this fallback
 * and the option that enables it.
 */
```

## What is not read

| Comment                                                       | Problem                               | Write instead                        |
| :------------------------------------------------------------ | :------------------------------------ | :----------------------------------- |
| `// TODO: remove once acme/lib#17 is fixed`                   | No bracket                            | `// TODO [acme/lib#17]: remove this` |
| `// TODO: [acme/lib#17] remove this`                          | The bracket doesn't follow the marker | `// TODO [acme/lib#17]: remove this` |
| `// eslint-disable-next-line x -- TODO [acme/lib#17]: remove` | The marker doesn't start the comment  | Put the TODO on its own line         |

## Files that are skipped

Comments in these files are skipped:

- Changelogs, release notes, lockfiles, snapshots, fixtures and vendored code.
- `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` and `CODEOWNERS`.

The full list is `EXCLUDES` in [`collect.mjs`](./collect.mjs).

## What is only reported

Comments in top-level dot-folders, such as `.github/`, and in `DESIGN.md`, `AGENTS.md` and `CLAUDE.md` are read like any other, but the workflow never opens pull requests for them. This is deliberate: automation should not edit CI configuration or agent instructions. Once the condition is met, the tracking issue lists the change for a person to make.

## One pull request or several

- Comments with the same conditions share one pull request, across files. `TODO [when: eslint-plugin-foo is enabled]` in two files is one pull request, and so are two comments on `acme/lib#17`. Use the same condition for every part of a workaround that should go together. Spacing and the case of `when:` don't matter; the rest is compared as written.
- Version and dependency conditions are about the nearest `package.json`, so `[>=9]` only groups comments in the same package.
- Comments in files that are only reported are tracked apart from the ones in source code, even with the same conditions.

## Keeping a workaround

Closing the pull request doesn't stop the workflow from proposing the change again. Edit the comment on the default branch: update what it waits for, or drop the request and only explain why the code is there.
