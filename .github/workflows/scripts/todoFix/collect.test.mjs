import { describe, it, expect } from 'vitest';
import { findItems, selectCandidates } from './collect.mjs';

/** `git grep -n` output for every line of each file, and a reader over the same files. */
function scan(files) {
  const grepOutput = Object.entries(files)
    .flatMap(([file, text]) =>
      text.split('\n').map((line, index) => `${file}:${index + 1}:${line}`),
    )
    .join('\n');

  return findItems(grepOutput, (file) => files[file]);
}

function keysOf(items) {
  return items.map((item) => item.key);
}

const titles = {
  batch: 'Resolve fixed workarounds',
  link: 'Remove workaround for ',
  issue: 'Workarounds blocked on upstream',
};

function select(overrides) {
  return selectCandidates({
    items: [],
    linkNodes: new Map(),
    pullRequests: [],
    issues: [],
    titles,
    maxLinkPrs: 5,
    maxOpenLinkPrs: 10,
    ...overrides,
  });
}

const closedIssue = (fields) => ({
  url: 'https://github.com/mui/mui-x/issues/1',
  title: 'Bug',
  state: 'CLOSED',
  stateReason: 'COMPLETED',
  closedAt: '2026-06-11T00:00:00Z',
  timelineItems: { nodes: [] },
  ...fields,
});

describe('findItems', () => {
  it('groups a link written as a URL and as shorthand into one lowercase item', () => {
    const items = scan({
      'a.ts': '// Remove once https://github.com/Mui/Mui-X/issues/17077 is fixed\nconst a = 1;',
      'b.ts': 'const b = 2; // see mui/mui-x#17077',
    });

    expect(keysOf(items)).toEqual(['mui/mui-x#17077']);
    expect(items[0].comments.map((comment) => `${comment.file}:${comment.line}`)).toEqual([
      'a.ts:1',
      'b.ts:1',
    ]);
  });

  it('ignores links outside comments', () => {
    const items = scan({
      'a.ts': "const url = 'https://github.com/mui/mui-x/issues/1';\nconst ref = 'mui/mui-x#2';",
    });

    expect(items).toEqual([]);
  });

  it("doesn't treat a URL's slashes as the start of a comment", () => {
    const items = scan({
      'a.md': 'Read https://example.com/a and https://github.com/mui/mui-x/issues/3 first.',
    });

    expect(items).toEqual([]);
  });

  it('reads a marked condition across the comment lines that follow it, as one item', () => {
    const items = scan({
      'a.ts': [
        '// TODO: drop this override',
        '// once @babel/core stops depending on semver@^6.3.1,',
        '// Remove it once released.',
        'const x = 1;',
      ].join('\n'),
    });

    expect(items).toHaveLength(1);
    expect(items[0].key).toMatch(/^condition:[0-9a-f]{8}$/);
    expect(items[0].comments).toEqual([
      {
        file: 'a.ts',
        line: 1,
        text: 'TODO: drop this override once @babel/core stops depending on semver@^6.3.1, Remove it once released.',
        context: [
          '// TODO: drop this override',
          '// once @babel/core stops depending on semver@^6.3.1,',
          '// Remove it once released.',
          'const x = 1;',
        ].join('\n'),
      },
    ]);
  });

  it('ignores a marker outside a comment', () => {
    expect(scan({ 'a.ts': "const label = 'TODO: enable when ready';" })).toEqual([]);
  });

  it('ignores a marker that states no condition', () => {
    expect(scan({ 'a.ts': '// TODO: refactor this into smaller functions' })).toEqual([]);
  });

  it('counts an unmarked removal only when it starts the comment or a sentence', () => {
    const items = scan({
      'a.ts': [
        '// Remove this once the new API ships.',
        '// We hold the element, then drop it once the drag ends.',
      ].join('\n'),
    });

    expect(items.map((item) => item.comments[0].text)).toEqual([
      '// Remove this once the new API ships.',
    ]);
  });

  it('gives each comment the three lines around it as context', () => {
    const lines = ['1', '2', '3', '4', '// see mui/mui-x#9', '6', '7', '8', '9'];
    const [item] = scan({ 'a.ts': lines.join('\n') });

    expect(item.comments[0].context).toBe(
      ['2', '3', '4', '// see mui/mui-x#9', '6', '7', '8'].join('\n'),
    );
  });

  it('keeps the same hash when the same comments are found in another order', () => {
    const [first] = scan({ 'a.ts': '// see mui/mui-x#9 a', 'b.ts': '// see mui/mui-x#9 b' });
    const [second] = scan({ 'a.ts': '// see mui/mui-x#9 b', 'b.ts': '// see mui/mui-x#9 a' });

    expect(first.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(second.hash).toBe(first.hash);
  });

  it('changes the hash when a comment changes', () => {
    const [before] = scan({ 'a.ts': '// see mui/mui-x#9' });
    const [after] = scan({ 'a.ts': '// see mui/mui-x#9, still needed' });

    expect(after.hash).not.toBe(before.hash);
  });
});

describe('selectCandidates', () => {
  const link = (key) => ({ key, hash: 'aaaaaaaa', comments: [] });

  it('keeps finished links with when and what closed them, and counts the rest by reason', () => {
    const output = select({
      items: [
        link('o/r#1'),
        link('o/r#2'),
        link('o/r#3'),
        link('o/r#4'),
        link('o/r#5'),
        link('o/r#6'),
        link('o/r#7'),
        link('o/r#8'),
      ],
      linkNodes: new Map([
        [
          'o/r#1',
          { url: 'u1', title: 'merged', state: 'MERGED', merged: true, mergedAt: '2026-03-01' },
        ],
        ['o/r#2', { url: 'u2', title: 'unmerged', state: 'CLOSED', merged: false }],
        ['o/r#3', { url: 'u3', title: 'open pr', state: 'OPEN', merged: false }],
        [
          'o/r#4',
          closedIssue({
            url: 'u4',
            title: 'completed',
            closedAt: '2026-01-01',
            timelineItems: { nodes: [{ closer: { url: 'pr-url' } }] },
          }),
        ],
        [
          'o/r#5',
          closedIssue({
            url: 'u5',
            title: 'duplicate',
            stateReason: 'DUPLICATE',
            closedAt: '2026-02-01',
            timelineItems: { nodes: [{ duplicateOf: { url: 'dup-url', state: 'CLOSED' } }] },
          }),
        ],
        ['o/r#6', closedIssue({ stateReason: 'NOT_PLANNED' })],
        ['o/r#7', closedIssue({ state: 'OPEN', stateReason: null, closedAt: null })],
        ['o/r#8', null],
      ]),
    });

    expect(output.candidates).toEqual([
      {
        kind: 'link',
        key: 'o/r#4',
        hash: 'aaaaaaaa',
        comments: [],
        url: 'u4',
        title: 'completed',
        closedAt: '2026-01-01',
        closedBy: 'pr-url',
      },
      {
        kind: 'link',
        key: 'o/r#5',
        hash: 'aaaaaaaa',
        comments: [],
        url: 'u5',
        title: 'duplicate',
        closedAt: '2026-02-01',
        duplicateOf: { url: 'dup-url', state: 'CLOSED' },
      },
      {
        kind: 'link',
        key: 'o/r#1',
        hash: 'aaaaaaaa',
        comments: [],
        url: 'u1',
        title: 'merged',
        closedAt: '2026-03-01',
      },
    ]);
    expect(output.skipped).toEqual({
      open: 2,
      notPlanned: 2,
      unresolved: 1,
      declined: 0,
      inOpenPullRequest: 0,
      notWorkaround: 0,
    });
  });

  it('puts conditions after links', () => {
    const output = select({
      items: [{ key: 'condition:12345678', hash: 'bbbbbbbb', comments: [] }, link('o/r#1')],
      linkNodes: new Map([['o/r#1', closedIssue({ closedAt: '2026-01-01' })]]),
    });

    expect(output.candidates.map((item) => `${item.kind} ${item.key}`)).toEqual([
      'link o/r#1',
      'condition condition:12345678',
    ]);
  });

  it('reads the open batch pull request and skips its items', () => {
    const output = select({
      items: [
        { key: 'condition:11111111', hash: 'changed1', comments: [] },
        { key: 'condition:22222222', hash: 'bbbbbbbb', comments: [] },
      ],
      pullRequests: [
        {
          number: 7,
          state: 'OPEN',
          title: '[code-infra] Resolve fixed workarounds',
          url: 'pr7',
          headRefName: 'code-infra-auditor/todo-fix',
          body: [
            'Uncheck an item to decline it.',
            '- [x] **Removed X**: met `id: condition:11111111@aaaaaaaa`',
            '- [ ] **Removed Y**: met `id: condition:33333333@cccccccc`',
          ].join('\n'),
        },
      ],
    });

    expect(output.openPullRequest).toEqual({
      number: 7,
      state: 'OPEN',
      url: 'pr7',
      branch: 'code-infra-auditor/todo-fix',
      items: [
        { key: 'condition:11111111', hash: 'aaaaaaaa', checked: true },
        { key: 'condition:33333333', hash: 'cccccccc', checked: false },
      ],
    });
    expect(keysOf(output.candidates)).toEqual(['condition:22222222']);
    expect(output.skipped.inOpenPullRequest).toBe(1);
  });

  it('declines unchecked items and every item of a closed batch until their comments change', () => {
    const output = select({
      items: [
        { key: 'condition:11111111', hash: 'aaaaaaaa', comments: [] },
        { key: 'condition:22222222', hash: 'bbbbbbbb', comments: [] },
        { key: 'condition:33333333', hash: 'changed3', comments: [] },
      ],
      pullRequests: [
        {
          number: 1,
          state: 'MERGED',
          title: '[code-infra] Resolve fixed workarounds',
          url: 'pr1',
          headRefName: 'b1',
          body: [
            '- [ ] **A**: x `id: condition:11111111@aaaaaaaa`',
            '- [ ] **C**: x `id: condition:33333333@cccccccc`',
          ].join('\n'),
        },
        {
          number: 2,
          state: 'CLOSED',
          title: '[code-infra] Resolve fixed workarounds',
          url: 'pr2',
          headRefName: 'b2',
          body: '- [x] **B**: x `id: condition:22222222@bbbbbbbb`',
        },
      ],
    });

    expect(keysOf(output.candidates)).toEqual(['condition:33333333']);
    expect(output.skipped.declined).toBe(2);
    expect(output.openPullRequest).toBe(null);
  });

  it('skips links with an open pull request, and declines those closed unmerged at the same hash', () => {
    const done = closedIssue({ closedAt: '2026-01-01' });
    const output = select({
      items: [link('o/r#1'), link('o/r#2'), { ...link('o/r#3'), hash: 'dddddddd' }],
      linkNodes: new Map([
        ['o/r#1', done],
        ['o/r#2', done],
        ['o/r#3', done],
      ]),
      pullRequests: [
        {
          number: 11,
          state: 'OPEN',
          title: '[code-infra] Remove workaround for O/R#1',
          url: 'pr11',
          headRefName: 'x',
          body: '`id: o/r#1@aaaaaaaa`',
        },
        {
          number: 12,
          state: 'CLOSED',
          title: '[code-infra] Remove workaround for o/r#2',
          url: 'pr12',
          headRefName: 'y',
          body: '`id: o/r#2@aaaaaaaa`',
        },
        {
          number: 13,
          state: 'CLOSED',
          title: '[code-infra] Remove workaround for o/r#3',
          url: 'pr13',
          headRefName: 'z',
          body: '`id: o/r#3@aaaaaaaa`',
        },
      ],
    });

    expect(output.openLinkPullRequests).toEqual([{ number: 11, url: 'pr11', key: 'o/r#1' }]);
    expect(keysOf(output.candidates)).toEqual(['o/r#3']);
    expect(output.skipped).toMatchObject({ inOpenPullRequest: 1, declined: 1 });
  });

  it('skips what the tracking issue lists under "Not workarounds", not under "Blocked"', () => {
    const output = select({
      items: [
        { key: 'condition:11111111', hash: 'aaaaaaaa', comments: [] },
        { key: 'condition:22222222', hash: 'bbbbbbbb', comments: [] },
        { key: 'condition:33333333', hash: 'changed3', comments: [] },
      ],
      issues: [
        {
          number: 4,
          state: 'OPEN',
          title: '[code-infra] Something else',
          url: 'other',
          body: '## Not workarounds\n\n- x `id: condition:22222222@bbbbbbbb`',
        },
        {
          number: 3,
          state: 'CLOSED',
          title: '[code-infra] Workarounds blocked on upstream',
          url: 'issue3',
          body: [
            '## Not workarounds',
            '',
            '- **B**: reference `id: condition:22222222@bbbbbbbb`',
            '- **C**: reference `id: condition:33333333@cccccccc`',
            '',
            '## Blocked',
            '',
            '- **A**: waits `id: condition:11111111@aaaaaaaa`',
          ].join('\n'),
        },
      ],
    });

    expect(keysOf(output.candidates)).toEqual(['condition:11111111', 'condition:33333333']);
    expect(output.skipped.notWorkaround).toBe(1);
    expect(output.trackingIssue).toMatchObject({ number: 3, state: 'CLOSED', url: 'issue3' });
  });

  it('has no tracking issue when none has its title', () => {
    expect(select({}).trackingIssue).toBe(null);
  });

  it.each([
    { maxLinkPrs: 5, maxOpenLinkPrs: 10, open: 0, linkSlots: 5 },
    { maxLinkPrs: 5, maxOpenLinkPrs: 10, open: 7, linkSlots: 3 },
    { maxLinkPrs: 5, maxOpenLinkPrs: 10, open: 12, linkSlots: 0 },
    { maxLinkPrs: 20, maxOpenLinkPrs: 50, open: 0, linkSlots: 9 },
    { maxLinkPrs: 0, maxOpenLinkPrs: 10, open: 0, linkSlots: 0 },
  ])(
    'allows $linkSlots new link pull requests with max $maxLinkPrs, $open of $maxOpenLinkPrs open',
    ({ maxLinkPrs, maxOpenLinkPrs, open, linkSlots }) => {
      const pullRequests = Array.from({ length: open }, (_, index) => ({
        number: index,
        state: 'OPEN',
        title: `[code-infra] Remove workaround for o/r#${index}`,
        url: `pr${index}`,
        headRefName: `b${index}`,
        body: '',
      }));

      expect(select({ maxLinkPrs, maxOpenLinkPrs, pullRequests }).linkSlots).toBe(linkSlots);
    },
  );
});
