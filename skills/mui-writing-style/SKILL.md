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

## Every run makes the same edits

Two runs over the same text must make the same edits, and a run over your own output must make
none. Each edit has to pass that test:

- **Fix what has one correct result.** Edit where a rule in the guides, or plain spelling or
  grammar, settles the exact words. Fix every instance, not a sample: one left behind is an edit
  for the next run.
- **List what takes a choice.** Which word to use, what to cut, how to restructure a sentence,
  or whether a phrase counts as a name: another run could choose differently. Don't edit; list it
  for a person.
- **Touch only the words that break the rule.** Don't reflow, reorder, or rephrase around them, so
  the edit adds nothing for a later run to fix.
- **Leave text that follows the rules as it is,** even where you'd write it differently.
- **Check each edit.** If the changed line now breaks a rule, or you would change it again, fix
  it until it passes, or undo it and list it.

Never change code, inline code, link targets, markup, generated regions, quotations, or text that
names something verbatim, such as an error message or a UI label.

## Report

End with two lists: the edits you made, grouped by rule, and the items for a person, each with
`path:line`, the rule, and a suggested fix when one stands out. Don't commit.
