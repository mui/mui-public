# Renovate

The `packageRules` option is a hard-to-understand beast.
This README documents our findings on how to group packages effectively.

## How does it work

A package rule entry does two things:

- It matches a dependency (all `match*` properties)
- It defines configuration for the match (all other properties)

Each package in your dependencies is matched against the package rules.
Renovate iterates all the configured rules in order.
If a rule matches the specific dependency, then the configuration in the rule is applied to the package.

A rule matches a dependency if ALL of its `match*` rules match the dependency.

For example, if you want to group all packages of the `monorepo:vitest` and `group:vite` presets, and packages matching the name `vite-*`, you can't do this in a single rule:

```json
{
  "extends": ["monorepo:vitest", "group:vite"],
  "matchPackageNAmes": ["vite-*"],
  "groupName": "vite-related"
}
```

Matching works by combining all the match rules as if `Object.assign({}, monorepoVitest, groupVite, { matchPackageNames: ["vite-*"] })`.
Whatever the end result is, the package has to match ALL `match*` properties to get the `groupName` applied.
Instead, you need one rule per matcher:

```json
{
  "extends": ["monorepo:vitest"],
  "groupName": "vite-related"
},
{
  "extends": ["group:vite"],
  "groupName": "vite-related"
},
{
  "matchPackageNAmes": ["vite-*"],
  "groupName": "vite-related"
}
```

The `groupName` is a configuration value for a dependency.
Like any other configuration value, whatever configuration a dependency ends up with after all rules have been applied is what Renovate applies.

**Note:** `groupName` is a setting, not a matcher.
To apply a setting to all packages in the `vite-related` group, you can't do it by adding:

```json
{
  "groupName": "vite-related",
  "autoMerge": true
}
```

This does nothing.
Instead, set it on each rule:

```json
{
  "extends": ["monorepo:vitest"],
  "groupName": "vite-related",
  "autoMerge": true
},
{
  "extends": ["group:vite"],
  "groupName": "vite-related",
  "autoMerge": true
},
{
  "matchPackageNAmes": ["vite-*"],
  "groupName": "vite-related",
  "autoMerge": true
}
```
