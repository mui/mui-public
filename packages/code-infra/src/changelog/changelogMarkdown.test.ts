import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { describe, expect, it } from 'vitest';
import { createChange } from './__fixtures__/changes';
import {
  bulletList,
  escapeMdx,
  formatAuthor,
  formatDate,
  formatReference,
  formatSubHeader,
  joinBlocks,
  joinWords,
  section,
  // eslint-disable-next-line import/extensions
} from './index.mjs';

describe('joinBlocks', () => {
  it('puts one blank line between blocks, whatever is in them', () => {
    const condition = false;

    expect(
      joinBlocks('\n\n## 1.0.0\n', '', condition && 'never', null, undefined, '  \n', [
        'One\n\n',
        [],
        ['Two', joinBlocks('Three', 'Four')],
      ]),
    ).toBe('## 1.0.0\n\nOne\n\nTwo\n\nThree\n\nFour');
  });

  it('keeps blank lines and indentation inside a block', () => {
    const code = '  ```js\n  a();\n\n\n  b();\n  ```';

    expect(joinBlocks('Before', code, 'After')).toBe(`Before\n\n${code}\n\nAfter`);
  });

  it('is empty without content', () => {
    expect(joinBlocks()).toBe('');
    expect(joinBlocks(null, ['', [false]])).toBe('');
  });
});

describe('section', () => {
  it('has a heading when there is something below it', () => {
    expect(section('### Docs', null, '- One')).toBe('### Docs\n\n- One');
  });

  it('is left out when there is nothing below it', () => {
    expect(section('### Docs', null, bulletList([]), [section('#### Nested', '')])).toBe('');
  });
});

describe('bulletList', () => {
  it('lists items', () => {
    expect(bulletList(['One', '', null, 'Two'])).toBe('- One\n- Two');
  });

  it('keeps the lines of an item together', () => {
    expect(bulletList(['One\n\n```js\na();\n```\n', 'Two'])).toBe(
      '- One\n\n  ```js\n  a();\n  ```\n- Two',
    );
  });
});

describe('the line of a change', () => {
  const format = (change: ReturnType<typeof createChange>) =>
    joinWords(change.title, `(${formatReference(change)})`, formatAuthor(change.author));

  it('has the title as the author wrote it', () => {
    const title = '[docs] Fix `<Foo  bar />` **and** `a_b` *c* [link](https://mui.com) \\_ <kbd>';

    expect(format(createChange({ number: 1, title }))).toBe(`${title} (#1) @octocat`);
  });

  it('has a SHA without a pull request', () => {
    expect(format(createChange({ number: null, title: 'Fix it', sha: 'abcdef0123456789' }))).toBe(
      'Fix it (abcdef0) @octocat',
    );
  });

  it('has the name of an author without an account', () => {
    const title = 'Fix it';

    expect(format(createChange({ number: 1, title, author: { login: null, name: 'Jane' } }))).toBe(
      'Fix it (#1) Jane',
    );
    expect(
      format(createChange({ number: 1, title, author: { login: null, name: '_J_ <b> [x]' } })),
    ).toBe('Fix it (#1) \\_J\\_ \\<b\\> \\[x\\]');
  });

  it.each([null, { login: null, name: null }])('has no author when it is unknown', (author) => {
    expect(format(createChange({ number: 1, title: 'Fix it', author }))).toBe('Fix it (#1)');
  });
});

describe('formatDate', () => {
  it('does not depend on the time zone', () => {
    expect(formatDate('2026-11-05T00:30:00.000Z')).toBe('Nov 5, 2026');
    expect(formatDate('2026-11-05T23:30:00.000Z')).toBe('Nov 5, 2026');
  });
});

describe('formatSubHeader', () => {
  it('has the range and the date of a release', () => {
    expect(
      formatSubHeader({
        previous: { ref: 'v1.0.0', sha: 'a'.repeat(40) },
        release: { ref: 'v1.1.0', sha: 'b'.repeat(40) },
        date: '2026-11-05T23:30:00.000Z',
      }),
    ).toBe('<!-- generated comparing v1.0.0...v1.1.0 -->\n\n_Nov 5, 2026_');
  });
});

describe('escapeMdx', () => {
  const format = (change: ReturnType<typeof createChange>) =>
    joinWords(escapeMdx(change.title), `([${formatReference(change)}](${change.url}))`);

  // What MDX reads the line as: the parser rejects JSX it can't read.
  const parse = (markdown: string) => {
    const [list] = remark().use(remarkMdx).parse(markdown).children;
    const [item] = list.type === 'list' ? list.children : [];
    const [paragraph] = item?.children ?? [];

    return paragraph?.type === 'paragraph'
      ? paragraph.children.map((node) =>
          node.type === 'link' || node.type === 'image'
            ? { [node.type]: node.url, ...(node.type === 'image' && { alt: node.alt }) }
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
    expect(parse(bulletList([escapeMdx(title)]))).toEqual(nodes);
  });

  it('keeps link destinations', () => {
    const escaped = escapeMdx('See [a<b](<https://mui.com/a b>) and [c](https://mui.com/{id})');

    expect(escaped).toBe('See [a&lt;b](<https://mui.com/a b>) and [c](https://mui.com/{id})');
    expect(parse(bulletList([escaped]))).toEqual([
      { text: 'See ' },
      { link: 'https://mui.com/a b' },
      { text: ' and ' },
      { link: 'https://mui.com/{id}' },
    ]);
  });

  it('escapes the alt text of images', () => {
    const escaped = escapeMdx('![a<b ![c{d}](inner.png)](x.png)');

    expect(escaped).toBe('![a&lt;b ![c&#123;d}](inner.png)](x.png)');
    expect(parse(bulletList([escaped]))).toEqual([{ image: 'x.png', alt: 'a<b c{d}' }]);
  });

  it('leaves Markdown without them as it is', () => {
    expect(escapeMdx('Fix **it** in [Docs](https://mui.com)')).toBe(
      'Fix **it** in [Docs](https://mui.com)',
    );
  });
});
