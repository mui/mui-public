---
name: mui-writing-style
description:
  Apply the MUI writing style to a repository's prose, conservatively. Fixes only what a rule names
  and settles, reports everything that needs judgment, and leaves compliant text alone. Use to bring
  docs, READMEs, or public JSDoc in line with the writing style, or to check a branch's prose before
  review.
---

# MUI writing style

Bring prose in line with the MUI writing guides without rewriting it. The result must be the same
on every run: two runs over the same text make the same edits, and a run over its own output makes
none.

## The bar for an edit

Make an edit only when all of these hold. Otherwise, leave the text as it is.

1. **A rule names it.** You can point to the rule, and the text breaks it.
2. **The rule settles the fix.** Any careful editor applying that rule would write the same words.
3. **The edit stays on the words that break the rule.** Leave the rest of the sentence, its line
   breaks, and the paragraph around it as they are. Never reflow, reorder, merge, or split
   sentences.
4. **The meaning doesn't change.** Not even a little: no dropped qualifiers, no new claims.

When in doubt, don't edit: a missed fix costs one more pass, and a wrong or arbitrary edit costs a
reviewer's trust.

## Inputs

- **Paths or globs:** review those files.
- **Nothing:** review the prose files the current branch changes against the default branch, and
  only the lines it changes.
- **"All":** review every prose file in the repository. Find candidates first with the prose
  linter, or a search for the fixed strings of the rules below, and read the files around them.

## Read the rules first

1. The [writing style](https://github.com/mui/mui-public/blob/master/.github/writing-style.md), for
   all prose.
2. The [docs authoring guide](https://github.com/mui/mui-public/blob/master/.github/docs-authoring.md),
   when the scope includes docs pages, demos, or public JSDoc.
3. The repository's own instructions (`AGENTS.md`, `CLAUDE.md`) and any conventions file they point
   to. They add to the guides and win where they differ.

In mui-public, read the guides from `.github/`. Elsewhere, fetch them:

```bash
gh api repos/mui/mui-public/contents/.github/writing-style.md -H 'Accept: application/vnd.github.raw'
gh api repos/mui/mui-public/contents/.github/docs-authoring.md -H 'Accept: application/vnd.github.raw'
```

Follow the writing style's "Where the rules apply": which text is prose, and which files and rules
are exempt. Also leave alone regions marked as generated ("DO NOT EDIT"), quotations, and text that
names something verbatim, such as an error message or a UI label.

## What to apply

These rules settle their fix. Apply each as its guide section says, within the limit given here.

| Rule                                                                                                                                      | Limit                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :---------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Names take a non-breaking space](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#names-take-a-non-breaking-space) | None.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [US spelling](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#us-spelling)                                         | The same word, respelled.                                                                                                                                                                                                                                                                                                                                                                                                                |
| [Names spelled one way](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#names-spelled-one-way)                     | None.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [No Latin abbreviations](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#no-latin-abbreviations)                   | Keep the punctuation around the abbreviation.                                                                                                                                                                                                                                                                                                                                                                                            |
| ["Lets you"](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#lets-you-not-allows-you-to)                           | Only the verb phrase changes.                                                                                                                                                                                                                                                                                                                                                                                                            |
| [Present tense](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#present-tense)                                     | The sentence describes behavior, not a planned event, and only the verb changes.                                                                                                                                                                                                                                                                                                                                                         |
| [Inclusive language](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#inclusive-language)                           | Only "he or she" to "they", when nothing else in the sentence changes.                                                                                                                                                                                                                                                                                                                                                                   |
| [Headings in sentence case](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#headings-in-sentence-case)             | Keep the case of words that name a component, hook, or other export. Update the links to the heading's anchor.                                                                                                                                                                                                                                                                                                                           |
| [Hyphens and dashes](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#hyphens-and-dashes)                           | Treat an em dash, two hyphens, or a spaced hyphen standing for a dash alike. Use the first that reads correctly: a colon after a heading's lead or a list item's label; parentheses around a paired aside that contains a comma; commas around any other paired aside; a comma before a trailing clause that starts with a conjunction, "which", or a participle; a colon before an explanation. Never add a second colon to a sentence. |
| [Oxford comma](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#oxford-comma)                                       | The items are plainly a list.                                                                                                                                                                                                                                                                                                                                                                                                            |
| [No filler](https://github.com/mui/mui-public/blob/master/.github/docs-authoring.md#sentences-and-paragraphs)                             | Only dropping "simply" or "just" where they soften an instruction, and "in order to" to "to".                                                                                                                                                                                                                                                                                                                                            |
| [Keys](https://github.com/mui/mui-public/blob/master/.github/docs-authoring.md#keys)                                                      | None.                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## What to report

Everything else in the guides needs a choice, such as who the subject is, which word is plainer, or
what to cut. Report it instead of editing, and only when a reader would trip over the text, not to
suggest a preference.

[Say it literally](https://github.com/mui/mui-public/blob/master/.github/writing-style.md#say-it-literally)
is one of these: replacing "load-bearing", "costs", "worth", "surfaces", "lands", or "seam" takes
knowing what the writer meant. Report each with the literal wording you'd suggest.

## Check your edits

1. Re-read each edited line. If it now breaks another rule, or you would change it again on a
   second pass, replace the edit with one that passes, or undo it and report the finding.
2. Confirm that code blocks, inline code, link targets, and JSX are byte for byte unchanged.
3. Run the repository's formatter and prose linter on the edited files only. Run a generator only
   when an edited file is one of its sources, such as JSDoc behind an API page.

## Report

End with two lists, each grouped by rule:

- **Applied:** `path:line` and the rule, for each edit.
- **For a person:** `path:line`, the rule, the text, and why it needs a choice. Suggest a fix when
  one stands out, without applying it.

Don't commit; leave the changes in the working tree for review.
