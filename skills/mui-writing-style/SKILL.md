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

Make an edit only when all of these hold. Otherwise leave the text as it is, and report the finding
when it's worth a person's look.

1. **A rule names it.** You can point to the rule, and the text breaks it. Wording you'd have
   phrased differently isn't a finding.
2. **The rule settles the fix.** Any careful editor applying that rule would write the same words.
   When the fix needs a choice between rewrites, report it instead.
3. **The edit stays on the words that break the rule.** Leave the rest of the sentence, its line
   breaks, and the paragraph around it as they are. Never reflow, reorder, merge, or split
   sentences.
4. **The meaning doesn't change.** Not even a little: no dropped qualifiers, no new claims.

When in doubt, don't edit. A missed fix costs one more pass; a wrong or arbitrary edit costs a
reviewer's trust and churns the diff on every run.

## Inputs

- **Paths or globs:** review those files.
- **Nothing:** review the prose files the current branch changes against the default branch, and
  only the lines it changes.
- **"All":** review every prose file in the repository. Expect this to be large, and work through
  it directory by directory.

## Read the rules first

1. The [writing style](https://github.com/mui/mui-public/blob/master/.github/writing-style.md), for all prose.
2. The [docs authoring guide](https://github.com/mui/mui-public/blob/master/.github/docs-authoring.md), for docs pages, demos, and public
   JSDoc.
3. The repository's own instructions (`AGENTS.md`, `CLAUDE.md`) and any conventions file they point
   to. They add to the guides and win where they differ.

In mui-public, read them from `.github/`. Elsewhere, fetch them:

```bash
gh api repos/mui/mui-public/contents/.github/writing-style.md -H 'Accept: application/vnd.github.raw'
gh api repos/mui/mui-public/contents/.github/docs-authoring.md -H 'Accept: application/vnd.github.raw'
```

Follow the writing style's "Where the rules apply": which text is prose, and which files and rules
are exempt. Also leave alone regions marked as generated ("DO NOT EDIT"), quotations, and text that
names something verbatim, such as an error message or a UI label.

## What to apply

These rules settle their fix. Apply them, within the bar above.

| Rule                            | The edit                                                                                                                                                                                                                                       |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names take a non-breaking space | Replace the space inside a listed name with U+00A0, in Markdown only, never in JSDoc. Drop "MUI" before "Toolpad".                                                                                                                             |
| US spelling                     | Replace the British spelling with the US spelling of the same word.                                                                                                                                                                            |
| Names spelled one way           | Spell a listed name, acronym, or product term as the rule writes it. Spell out "JS" and "TS" in prose.                                                                                                                                         |
| No Latin abbreviations          | "e.g." becomes "for example", and "i.e." becomes "that is", keeping the punctuation around them.                                                                                                                                               |
| "Lets you"                      | "allows you to" and "enables you to" become "lets you".                                                                                                                                                                                        |
| Present tense                   | "will" + verb becomes the present tense when the sentence describes behavior, not a planned event: "will render" becomes "renders", "will be disabled" becomes "is disabled". Report it when the subject or the verb's form would also change. |
| Headings in sentence case       | Lowercase the words after the first, except proper nouns, product names, and words that name a component, hook, or other export. Update the links to the heading's anchor, which changes with it.                                              |
| Hyphens and dashes              | Replace an em dash, or two hyphens standing for one, by the first of these that reads correctly: a colon after a heading's lead or a list item's label; commas around a paired aside; a colon before an explanation. Otherwise, report it.     |
| Oxford comma                    | Add the comma before the final "and" or "or" of a list of three or more, when the items are plainly a list.                                                                                                                                    |
| Code in backticks               | Add `()` after a function's name in code font, when the source confirms it's a function.                                                                                                                                                       |
| No filler                       | Drop "simply" and "just" where they only soften an instruction, and replace "in order to" with "to". Report the other listed words, which need a rewrite.                                                                                      |
| Keys                            | Put a key the text names in `<kbd>`, joined with `+`, with "Esc" for Escape.                                                                                                                                                                   |

## What to report

Everything else in the guides needs a choice: who the subject is, which word is plainer, what to
cut. Report it instead of editing:

- addressing the reader as "you", active voice, and "MUI" used for the company;
- inclusive language, except a mechanical "he or she" to "they" with no other change;
- the plain term, one term per concept, a missing or vague link text, UI elements in bold, and
  "props" versus "properties";
- everything about what a page documents, sentence and paragraph length, and JSDoc first sentences.

Report a finding only when a reader would trip over the text, not to suggest a preference.

## Check your edits

1. Re-read each edited line. If it now breaks another rule, or you would change it again on a
   second pass, replace the edit with one that passes, or undo it and report the finding.
2. Confirm that code blocks, inline code, link targets, and JSX are byte for byte unchanged.
3. Run the repository's formatter and prose linter, and any generator that rebuilds pages from
   the files you edited.

## Report

End with two lists, each grouped by rule:

- **Applied:** `path:line` and the rule, for each edit.
- **For a person:** `path:line`, the rule, the text, and why it needs a choice. Suggest a fix when
  one stands out, without applying it.

Don't commit; leave the changes in the working tree for review.
