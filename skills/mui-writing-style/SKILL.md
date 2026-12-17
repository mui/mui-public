---
name: mui-writing-style
description:
  Bring prose in line with the MUI writing guides so that a second run changes nothing. Use on docs,
  READMEs, or public JSDoc, or on a branch's prose before review.
---

# MUI writing style

Read the [writing style](https://github.com/mui/mui-public/blob/master/.github/writing-style.md)
and, for docs pages and public JSDoc, the
[docs authoring guide](https://github.com/mui/mui-public/blob/master/.github/docs-authoring.md).
In mui-public they're in `.github/`. The repository's own instructions win where they differ.

Review the files you're given, or else the prose the current branch changes.

## A second run changes nothing

A run over your own output must make no edits. Each edit has to pass that test:

- **Fix every break.** Where text breaks a rule in the guides, or has a spelling or grammar
  mistake, fix it. Fix every instance, not a sample: one left behind is an edit for the next run.
  When the fix takes a choice of wording, any choice that follows the rules is fine.
- **Leave text that follows the rules as it is,** even where you'd write it differently. That
  includes wording an earlier run chose.
- **Change only what the fix needs.** Don't reflow, reorder, or rephrase beyond it, so the edit
  adds nothing for a later run to fix.
- **Check each edit.** If the changed text breaks a rule, or you would change it again, fix it
  until it passes.

Never change code, inline code, link targets, markup, generated regions, quotations, or text that
names something verbatim, such as an error message or a UI label.

## Report

End with two lists: the edits you made, grouped by rule, and what an edit can't fix, such as
content a page is missing or shouldn't have, each with `path:line` and the rule. Don't commit.
