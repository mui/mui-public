import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { describe, expect, it } from 'vitest';
import { createChange } from './__fixtures__/changes';
// eslint-disable-next-line import/extensions
import { bulletList, formatReference, joinWords, mdx } from './index.mjs';

describe('mdx.escape', () => {
  const format = (change: ReturnType<typeof createChange>) =>
    joinWords(mdx.escape(change.title), `([${formatReference(change)}](${change.url}))`);

  // What MDX reads the line as: the parser rejects JSX it can't read.
  const parse = (markdown: string) => {
    const [list] = remark().use(remarkMdx).parse(markdown).children;
    const [item] = list.type === 'list' ? list.children : [];
    const [paragraph] = item?.children ?? [];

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
    const change = createChange({
      number: 3257,
      title: 'Fix error about `props.ref` access in React <=18',
      url: 'https://github.com/mui/base-ui/pull/3257',
    });

    expect(() => parse(bulletList([joinWords(change.title, '(#3257)')]))).toThrow();
    expect(parse(bulletList([format(change)]))).toEqual([
      { text: 'Fix error about ' },
      { inlineCode: 'props.ref' },
      { text: ' access in React <=18 (' },
      { link: 'https://github.com/mui/base-ui/pull/3257' },
      { text: ')' },
    ]);
  });

  it('keeps a tag in a code span as code', () => {
    // mui/base-ui#3318
    const change = createChange({
      number: 3318,
      title: 'Prevent sticking after hover when pressing `<a>` tag',
      url: 'https://github.com/mui/base-ui/pull/3318',
    });

    expect(parse(bulletList([format(change)]))).toEqual([
      { text: 'Prevent sticking after hover when pressing ' },
      { inlineCode: '<a>' },
      { text: ' tag (' },
      { link: 'https://github.com/mui/base-ui/pull/3318' },
      { text: ')' },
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
    expect(parse(bulletList([mdx.escape(title)]))).toEqual(nodes);
  });

  it('keeps link destinations', () => {
    const escaped = mdx.escape('See [a<b](<https://mui.com/a b>) and [c](https://mui.com/{id})');

    expect(escaped).toBe('See [a&lt;b](<https://mui.com/a b>) and [c](https://mui.com/{id})');
    expect(parse(bulletList([escaped]))).toEqual([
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
