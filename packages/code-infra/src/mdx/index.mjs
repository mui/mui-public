import remarkParse from 'remark-parse';
import { unified } from 'unified';

const MDX_ESCAPES = new Map([
  ['<', '&lt;'],
  ['{', '&#123;'],
]);

const markdownParser = unified().use(remarkParse);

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
function escapeMdx(markdown) {
  let escaped = '';
  let index = 0;

  for (const { start, end } of findProse(markdown, markdownParser.parse(markdown))) {
    escaped += markdown.slice(index, start) + escapeProse(markdown.slice(start, end));
    index = end;
  }

  return escaped + markdown.slice(index);
}

export { escapeMdx as escape };
