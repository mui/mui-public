import remarkParse from 'remark-parse';
import { unified } from 'unified';

/**
 * @typedef {import('./types.ts').ChangelogAuthor} ChangelogAuthor
 * @typedef {import('./types.ts').ChangelogChange} ChangelogChange
 * @typedef {import('./types.ts').ChangelogData} ChangelogData
 * @typedef {import('./types.ts').MarkdownBlock} MarkdownBlock
 * @typedef {import('./types.ts').MarkdownInline} MarkdownInline
 */

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const MDX_ESCAPES = new Map([
  ['<', '&lt;'],
  ['{', '&#123;'],
]);

const markdownParser = unified().use(remarkParse);

/**
 * Joins blocks with a blank line in between. Empty ones are left out. Blank lines inside a block,
 * such as the ones of a code block, stay as they are.
 *
 * @param {...MarkdownBlock} blocks
 * @returns {string}
 */
export function joinBlocks(...blocks) {
  return blocks
    .map((block) => {
      const markdown = typeof block === 'string' ? block : joinBlocks(...(block || []));
      return markdown.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
    })
    .filter(Boolean)
    .join('\n\n');
}

/**
 * A heading and what is below it, or nothing when there is nothing below it.
 *
 * @param {string} heading
 * @param {...MarkdownBlock} blocks
 * @returns {string}
 */
export function section(heading, ...blocks) {
  const content = joinBlocks(...blocks);
  return content && joinBlocks(heading, content);
}

/**
 * @param {Iterable<MarkdownInline>} items
 * @returns {string}
 */
export function bulletList(items) {
  return Array.from(items)
    .flatMap((item) => (item ? [`- ${item.trim().replace(/\n(?=.)/g, '\n  ')}`] : []))
    .join('\n');
}

/**
 * Joins the parts of a line with a space. Empty ones are left out.
 *
 * @param {...MarkdownInline} parts
 * @returns {string}
 */
export function joinWords(...parts) {
  return parts.filter(Boolean).join(' ');
}

/**
 * The source ranges of a title that MDX would read as JSX or expressions: text, and HTML and
 * autolinks, which MDX doesn't support.
 *
 * @param {string} markdown
 * @param {import('mdast').Nodes} node
 * @returns {{ start: number, end: number }[]}
 */
function findProse(markdown, node) {
  const start = node.position?.start.offset ?? 0;
  const end = node.position?.end.offset ?? 0;
  const isAutolink = node.type === 'link' && markdown[start] === '<';

  if (node.type === 'text' || node.type === 'html' || isAutolink) {
    return [{ start, end }];
  }

  return 'children' in node ? node.children.flatMap((child) => findProse(markdown, child)) : [];
}

/**
 * @param {string} prose
 * @returns {string}
 */
function escapeProse(prose) {
  let escaped = '';

  for (let index = 0; index < prose.length; index += 1) {
    // `\<` is already text, while the `<` of `\\<` is not.
    if (prose[index] === '\\') {
      escaped += prose.slice(index, index + 2);
      index += 1;
      continue;
    }

    escaped += MDX_ESCAPES.get(prose[index]) ?? prose[index];
  }

  return escaped;
}

/**
 * Markdown that MDX reads as written: `<` and `{` in text become HTML entities, as in
 * `React &lt;=18`, and HTML shows as text. Code spans, link destinations, backslash escapes and the
 * rest of the source stay as they are, so `` `<a>` `` stays code. Markdown that is not MDX needs
 * none of it.
 *
 * @param {string} markdown - Inline Markdown, such as the text of a title
 * @returns {string}
 */
export function escapeMdx(markdown) {
  let escaped = '';
  let index = 0;

  for (const { start, end } of findProse(markdown, markdownParser.parse(markdown))) {
    escaped += markdown.slice(index, start) + escapeProse(markdown.slice(start, end));
    index = end;
  }

  return escaped + markdown.slice(index);
}

/**
 * `#123`, or the short SHA of a change without a pull request.
 *
 * @param {Pick<ChangelogChange, 'pullRequest' | 'sha'>} change
 * @returns {string}
 */
export function formatReference({ pullRequest, sha }) {
  return pullRequest ? `#${pullRequest.number}` : sha.slice(0, 7);
}

/**
 * `@login`, or the name of an author without a GitHub account. Empty when neither is known.
 *
 * @param {Pick<ChangelogAuthor, 'login' | 'name'> | null} author
 * @returns {string}
 */
export function formatAuthor(author) {
  if (author?.login) {
    return `@${author.login}`;
  }
  return (author?.name ?? '').replace(/[\\`*_[\]<>]/g, '\\$&');
}

/**
 * `Jan 2, 2026`, in UTC like the date of a release.
 *
 * @param {string} date - ISO 8601
 * @returns {string}
 */
export function formatDate(date) {
  return DATE_FORMAT.format(new Date(date));
}

/**
 * What is below the heading of a release: a comment with the range it was generated from, and its
 * date.
 *
 * @param {Pick<ChangelogData, 'previous' | 'release' | 'date'>} data
 * @returns {string}
 */
export function formatSubHeader({ previous, release, date }) {
  return joinBlocks(
    `<!-- generated comparing ${previous.ref}...${release.ref} -->`,
    `_${formatDate(date)}_`,
  );
}
