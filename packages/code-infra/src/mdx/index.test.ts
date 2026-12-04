import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line import/extensions
import * as mdx from './index.mjs';

describe('mdx.escape', () => {
  // What MDX reads the line as: the parser rejects JSX it can't read.
  const parse = (markdown: string) => {
    const [paragraph] = remark().use(remarkMdx).parse(markdown).children;

    return paragraph?.type === 'paragraph'
      ? paragraph.children.map((node) =>
          node.type === 'link'
            ? { link: node.url }
            : { [node.type]: 'value' in node && node.value },
        )
      : [];
  };

  it('shows a less-than sign as text', () => {
    // mui/base-ui#3257
    const title = 'Fix error about `props.ref` access in React <=18';
    const reference = '([#3257](https://github.com/mui/base-ui/pull/3257))';

    expect(() => parse(`${title} ${reference}`)).toThrow();
    expect(parse(`${mdx.escape(title)} ${reference}`)).toEqual([
      { text: 'Fix error about ' },
      { inlineCode: 'props.ref' },
      { text: ' access in React <=18 (' },
      { link: 'https://github.com/mui/base-ui/pull/3257' },
      { text: ')' },
    ]);
  });

  it('keeps a tag in a code span as code', () => {
    // mui/base-ui#3318
    expect(parse(mdx.escape('Prevent sticking after hover when pressing `<a>` tag'))).toEqual([
      { text: 'Prevent sticking after hover when pressing ' },
      { inlineCode: '<a>' },
      { text: ' tag' },
    ]);
  });

  it.each([
    ['Accept {} and `{}`', [{ text: 'Accept {} and ' }, { inlineCode: '{}' }]],
    ['Support <kbd> in <a href={x}>', [{ text: 'Support <kbd> in <a href={x}>' }]],
    ['Keep \\`<a>\\` and \\{x\\}', [{ text: 'Keep `<a>` and {x}' }]],
    ['An ``unclosed <span>`', [{ text: 'An ``unclosed <span>`' }]],
    // MDX has no autolinks.
    ['See <https://mui.com>', [{ text: 'See <https://mui.com>' }]],
  ])('shows %s as written', (title, nodes) => {
    expect(parse(mdx.escape(title))).toEqual(nodes);
  });

  it('keeps link destinations', () => {
    const escaped = mdx.escape('See [a<b](<https://mui.com/a b>) and [c](https://mui.com/{id})');

    expect(escaped).toBe('See [a&lt;b](<https://mui.com/a b>) and [c](https://mui.com/{id})');
    expect(parse(escaped)).toEqual([
      { text: 'See ' },
      { link: 'https://mui.com/a b' },
      { text: ' and ' },
      { link: 'https://mui.com/{id}' },
    ]);
  });

  it('leaves Markdown without them as it is', () => {
    expect(mdx.escape('Fix **it** in [Docs](https://mui.com)')).toBe(
      'Fix **it** in [Docs](https://mui.com)',
    );
  });
});
