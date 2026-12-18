import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const COLLECTOR = path.join(import.meta.dirname, 'collect.mjs');

/**
 * Stands in for the GitHub CLI, the collector's only external: the App's open pull requests from
 * `FAKE_GH_PULLS`, no tracking issue, and each linked issue or pull request from `FAKE_GH_LINKS`.
 * Like `gh`, a GraphQL response with errors exits 1: one per link in `FAKE_GH_LINK_ERRORS`, on its
 * alias, and `FAKE_GH_FATAL` on the whole query.
 */
const FAKE_GH = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'pr') {
  process.stdout.write(process.env.FAKE_GH_PULLS);
} else if (args[0] === 'issue') {
  process.stdout.write('[]');
} else if (args[0] === 'api' && args[1] === 'graphql') {
  const links = JSON.parse(process.env.FAKE_GH_LINKS);
  const linkErrors = JSON.parse(process.env.FAKE_GH_LINK_ERRORS);
  const query = args.find((arg) => arg.startsWith('query=')).slice('query='.length);
  const data = {};
  const errors = [];
  const alias = /(i\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{\\s*issueOrPullRequest\\(number: (\\d+)\\)/g;
  for (const [, name, owner, repo, number] of query.matchAll(alias)) {
    const key = \`\${owner}/\${repo}#\${number}\`;
    if (linkErrors[key]) {
      data[name] = null;
      errors.push({ type: linkErrors[key], path: [name], message: \`Could not resolve \${key}\` });
    } else {
      data[name] = { issueOrPullRequest: links[key] ?? null };
    }
  }
  if (process.env.FAKE_GH_FATAL) {
    errors.push({ type: 'RATE_LIMITED', message: process.env.FAKE_GH_FATAL });
  }
  process.stdout.write(JSON.stringify(errors.length > 0 ? { data, errors } : { data }));
  if (errors.length > 0) {
    process.stderr.write('gh: GraphQL error');
    process.exit(1);
  }
} else {
  process.stderr.write(\`unexpected gh call: \${args.join(' ')}\`);
  process.exit(2);
}
`;

const FINISHED_ISSUE = {
  url: 'https://github.com/acme/lib/issues/1',
  title: 'Finished',
  state: 'CLOSED',
  stateReason: 'COMPLETED',
  closedAt: '2026-01-01T00:00:00Z',
  timelineItems: { nodes: [] },
};

const OPEN_ISSUE = {
  url: 'https://github.com/acme/lib/issues/2',
  title: 'Open',
  state: 'OPEN',
  stateReason: null,
  closedAt: null,
  timelineItems: { nodes: [] },
};

const MERGED_PULL_REQUEST = {
  url: 'https://github.com/acme/app/pull/5',
  title: 'Merged',
  state: 'MERGED',
  merged: true,
  mergedAt: '2026-02-01T00:00:00Z',
};

const WORKFLOW_MARKER = '<!-- gh-aw-workflow-call-id: acme/app/todo-fix-workflow -->';

const OPEN_PULLS = [
  {
    number: 11,
    url: 'https://github.com/acme/app/pull/11',
    body: `Removes the shim.\n\nWorkaround key: \`acme/lib#6\`\n\n${WORKFLOW_MARKER}`,
  },
  {
    number: 12,
    url: 'https://github.com/acme/app/pull/12',
    body: `The key line was edited away.\n\n${WORKFLOW_MARKER}`,
  },
  {
    number: 13,
    url: 'https://github.com/acme/app/pull/13',
    body: 'Opened by another workflow of the App.\n\nWorkaround key: `acme/lib#1`',
  },
];

const NOT_PLANNED_ISSUE = {
  url: 'https://github.com/acme/lib/issues/7',
  title: 'Not planned',
  state: 'CLOSED',
  stateReason: 'NOT_PLANNED',
  closedAt: '2026-03-01T00:00:00Z',
  timelineItems: { nodes: [] },
};

const CLOSED_PULL_REQUEST = {
  url: 'https://github.com/acme/lib/pull/8',
  title: 'Closed without merging',
  state: 'CLOSED',
  merged: false,
  mergedAt: null,
};

const DUPLICATE_ISSUE = {
  url: 'https://github.com/acme/lib/issues/9',
  title: 'Duplicate',
  state: 'CLOSED',
  stateReason: 'DUPLICATE',
  closedAt: '2026-04-01T00:00:00Z',
  timelineItems: {
    nodes: [{ duplicateOf: { url: 'https://github.com/acme/lib/issues/1', state: 'CLOSED' } }],
  },
};

const LINKS = {
  'acme/lib#1': FINISHED_ISSUE,
  'acme/lib#7': NOT_PLANNED_ISSUE,
  'acme/lib#8': CLOSED_PULL_REQUEST,
  'acme/lib#9': DUPLICATE_ISSUE,
  'acme/lib#2': OPEN_ISSUE,
  'acme/lib#3': FINISHED_ISSUE,
  'acme/lib#4': FINISHED_ISSUE,
  'acme/lib#6': FINISHED_ISSUE,
  'acme/app#5': MERGED_PULL_REQUEST,
};

// Dates far from today keep the date checks independent of the clock.
const FILES = {
  'package.json': JSON.stringify({
    name: 'app',
    version: '9.1.0',
    engines: { node: '>=22.12.0' },
    dependencies: {
      next: '^16.1.0',
      react: 'catalog:',
      local: 'workspace:^1.0.0',
      pre: '10.0.0-alpha.0',
    },
    devDependencies: { foo: '1.0.0' },
    peerDependencies: { react: '^18 || ^19' },
  }),
  'packages/inner/package.json': JSON.stringify({
    name: 'inner',
    version: '1.0.0',
    dependencies: { next: '^15.0.0' },
  }),
  'src/link-states.js': [
    '// TODO [acme/lib#7]: issue closed as not planned',
    '// TODO [acme/lib#8]: pull request closed without merging',
    '// TODO [acme/lib#9]: issue closed as a duplicate',
    '// TODO [acme/lib#10]: link GitHub has no answer for',
    '// TODO [acme/lib#11]: link in a repository that is gone',
  ].join('\n'),
  'src/jsdoc.js': [
    '/** TODO [2000-01-01]: single-line JSDoc comment */',
    '/** TODO [2000-01-01]: JSDoc block that starts with the TODO',
    ' * and continues here',
    ' */',
  ].join('\n'),
  'src/links.js': [
    '// TODO [acme/lib#1]: link finished',
    '// TODO [acme/lib#2]: link open',
    '// TODO [https://github.com/acme/lib/issues/3]: link as a URL',
    '// TODO [#5]: link in the calling repository',
    '// TODO [acme/lib#2, acme/lib#1]: any of two links',
    '// TODO [acme/lib#2, next@>=16]: any of a link and a version',
    '// TODO [acme/lib#2, next@>=17]: none of a link and a version',
    '// TODO [acme/lib#1, next@>=17]: link qualifies beside an unmet version',
  ].join('\n'),
  'src/versions.js': [
    '// TODO [next@>=16]: dependency met',
    '// TODO [next@>=17]: dependency unmet',
    '// TODO [next@>16.0]: greater than a minor version met',
    '// TODO [pre@>=10]: pre-release meets its major version',
    '// TODO [pre@>=10.0.0]: pre-release does not meet its full version',
    '// TODO [pre@>10]: greater than the pre-release major unmet',
    '// TODO [missing@>=1]: undeclared dependency',
    '// TODO [>=9]: package version met',
    '// TODO [>9.1]: package version unmet',
    '// TODO [engine:node@>=22]: engine met',
    '// TODO [engine:node@>=24]: engine unmet',
    '// TODO [peer:react@>=18]: peer met by the lowest alternative',
    '// TODO [peer:react@>=19]: peer unmet by the lowest alternative',
    '// TODO [+foo]: added met',
    '// TODO [-foo]: removed unmet',
    '// TODO [-bar]: removed met',
    '// TODO [+constructor]: added with a built-in property name unmet',
    '// TODO [-constructor]: removed with a built-in property name met',
    '// TODO [constructor@>=1]: version of a built-in property name unmet',
    '// TODO [peer:constructor@>=1]: peer version of a built-in property name unmet',
    '// TODO [react@>=19]: catalog range',
    '// TODO [local@>=1]: workspace range',
    '// TODO [next@>=16.0.0-beta.1]: pre-release in the wanted version',
  ].join('\n'),
  'src/dates.js': [
    '// TODO [2000-01-01]: date passed',
    '// TODO [2999-01-01]: date in the future',
    '// TODO [2000-01-01]: message that continues',
    '// on the next line',
    'const after = 1;',
  ].join('\n'),
  'src/compiler-a.js': '// TODO [when: eslint-plugin-foo is enabled]: drop the memo',
  'src/compiler-b.js': '// TODO [When:  eslint-plugin-foo is enabled]: drop the ref copy',
  'src/root-version.js': '// TODO [>=1]: root package version',
  'packages/inner/other.js': '// TODO [>=1]: second nested package version',
  'src/text.js': [
    '// TODO [when: all index files are migrated]: when condition',
    '// TODO [Accessibility]: unknown text',
  ].join('\n'),
  'src/forms.js': [
    '// TODO @alice [next@>=16]: with an author',
    '// TODO(alice) [next@>=16]: with an author in parentheses',
    '// fixme [next@>=16]: lowercase marker',
    '// XXX [next@>=16] without a colon',
    'const value = 1; // TODO [2000-01-01]: after code',
    '/**',
    ' * TODO [next@>=17]: block comment unmet',
    ' * continues on the next line',
    ' */',
    '/**',
    ' * @todo [next@>=16]: JSDoc tag',
    ' */',
    '// TODO: [next@>=16] bracket after the colon',
    '// eslint-disable-next-line no-console -- TODO [next@>=16]: after a lint directive',
    "const label = 'TODO [next@>=16]: inside a string';",
  ].join('\n'),
  'src/free-form.js': [
    '// TODO: remove this shim once acme/lib#4 is fixed',
    '// Workaround for https://github.com/acme/lib/issues/4',
    '// TODO v9: remove the deprecated prop',
  ].join('\n'),
  'src/group-a.js': '// TODO [acme/lib#1]: link finished in another file',
  'packages/inner/index.js': [
    '// TODO [next@>=16]: nested dependency unmet',
    '// TODO [>=1]: nested package version met',
  ].join('\n'),
  '.github/ci.yml': '# TODO [2000-01-01]: report-only date',
  'src/closed.js': [
    '/* TODO [+foo]: closed block comment */',
    '// Unrelated comment',
    '// TODO [+foo]: line comment',
    '# Python-style comment',
    '// TODO [+foo]: remove glob src/**/fixtures',
    '// only from the test configuration',
    '/* TODO [+foo]: update the call',
    ' * finish */ const keep = true;',
    '/* TODO [+foo]: single-line block */ const alsoKept = true;',
  ].join('\n'),
  'docs/guide.md': "Don't remove this. <!-- TODO [2000-01-01]: HTML comment after prose -->",
  'src/open.js': '// TODO [acme/lib#6]: already in an open pull request',
  'packages/compound/package.json': JSON.stringify({
    name: 'compound',
    engines: { node: '>=14 <18 >=16' },
    dependencies: { bounded: '>=18.0.0 <21', hyphen: '1.2.3 - 2' },
  }),
  'packages/compound/index.js': [
    '// TODO [engine:node@>=16]: range with a second lower bound',
    '// TODO [bounded@>=18]: range with an upper bound',
    '// TODO [bounded@>=19]: range with an upper bound unmet',
    '// TODO [hyphen@>=1.2]: hyphen range',
  ].join('\n'),
};

let root;
let output;

/**
 * Runs the collector on a Git repository with `files`, as the workflow step does, in its own
 * directory under the test's temporary root.
 */
function collect(
  name,
  {
    files = FILES,
    pulls = OPEN_PULLS,
    linkErrors = { 'acme/lib#11': 'NOT_FOUND' },
    fatal = '',
  } = {},
) {
  const repo = path.join(root, name, 'repo');
  const bin = path.join(root, name, 'bin');
  const outFile = path.join(root, name, 'out.json');

  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), `${content}\n`);
  }

  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'gh'), FAKE_GH);
  chmodSync(path.join(bin, 'gh'), 0o755);

  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init');

  execFileSync(process.execPath, [COLLECTOR], {
    cwd: repo,
    stdio: 'pipe',
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_LINKS: JSON.stringify(LINKS),
      FAKE_GH_PULLS: JSON.stringify(pulls),
      FAKE_GH_LINK_ERRORS: JSON.stringify(linkErrors),
      FAKE_GH_FATAL: fatal,
      GH_TOKEN: 'test',
      GITHUB_REPOSITORY: 'acme/app',
      WORKFLOW_ID: 'todo-fix-workflow',
      ISSUE_TITLE: '[code-infra] Workarounds blocked on upstream',
      MAX_PRS: '5',
      MAX_OPEN_PRS: '6',
      OUT_FILE: outFile,
    },
  });

  return JSON.parse(readFileSync(outFile, 'utf8'));
}

/** The candidate holding the comment whose first line contains `text`. */
function candidateWith(text) {
  return output.candidates.find((candidate) =>
    candidate.comments.some((comment) => comment.text.split('\n')[0].includes(text)),
  );
}

/** The comment whose first line contains `text`. */
function commentWith(text) {
  return candidateWith(text).comments.find((comment) => comment.text.split('\n')[0].includes(text));
}

/** Who decides the comment: `collector`, `agent`, or `skipped` when it isn't a candidate. */
function checkOf(text) {
  return candidateWith(text)?.check ?? 'skipped';
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'todo-fix-collect-'));
  output = collect('main');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('bracket links', () => {
  it('meets a finished issue', () => {
    expect(checkOf('link finished')).toBe('collector');
  });

  it('skips an open issue', () => {
    expect(checkOf('link open')).toBe('skipped');
    expect(output.skipped.open).toBe(1);
  });

  it('skips an issue closed as not planned and a pull request closed without merging', () => {
    expect(checkOf('issue closed as not planned')).toBe('skipped');
    expect(checkOf('pull request closed without merging')).toBe('skipped');
    expect(output.skipped.notPlanned).toBe(2);
  });

  it('meets an issue closed as a duplicate, naming what it duplicates', () => {
    const candidate = candidateWith('issue closed as a duplicate');
    expect(candidate.check).toBe('collector');
    expect(candidate.links).toEqual([
      {
        key: 'acme/lib#9',
        state: 'finished',
        url: 'https://github.com/acme/lib/issues/9',
        title: 'Duplicate',
        closedAt: '2026-04-01T00:00:00Z',
        duplicateOf: { url: 'https://github.com/acme/lib/issues/1', state: 'CLOSED' },
      },
    ]);
  });

  it('skips a link GitHub has no answer for, or reports as not found', () => {
    expect(checkOf('link GitHub has no answer for')).toBe('skipped');
    expect(checkOf('link in a repository that is gone')).toBe('skipped');
    expect(output.skipped.unresolved).toBe(2);
  });

  it('orders link items by when their link finished, newest first', () => {
    const keys = output.candidates.map(({ key }) => key);
    expect(keys.indexOf('acme/lib#9')).toBeLessThan(keys.indexOf('acme/app#5'));
    expect(keys.indexOf('acme/app#5')).toBeLessThan(keys.indexOf('acme/lib#1'));
  });

  it('reads a GitHub issue URL', () => {
    expect(checkOf('link as a URL')).toBe('collector');
  });

  it('resolves a bare #number to the calling repository', () => {
    expect(candidateWith('link in the calling repository').links).toEqual([
      expect.objectContaining({ key: 'acme/app#5', state: 'finished' }),
    ]);
  });

  it('meets a comma-separated list when any one link is finished', () => {
    const candidate = candidateWith('any of two links');
    expect(candidate.check).toBe('collector');
    expect(candidate.prerequisite).toBe('any');
  });

  it('meets a link and a version when only the version is met', () => {
    expect(checkOf('any of a link and a version')).toBe('collector');
  });

  it('names the finished link of a link and a version when only the link is met', () => {
    expect(checkOf('link qualifies beside an unmet version')).toBe('collector');
    expect(commentWith('link qualifies beside an unmet version').conditions).toEqual([
      {
        argument: 'acme/lib#1',
        type: 'link',
        key: 'acme/lib#1',
        state: 'met',
        link: {
          state: 'finished',
          url: 'https://github.com/acme/lib/issues/1',
          title: 'Finished',
          closedAt: '2026-01-01T00:00:00Z',
          closedBy: null,
        },
      },
      {
        argument: 'next@>=17',
        type: 'dependencyVersion',
        name: 'next',
        operator: '>=',
        version: '17',
        state: 'unmet',
        manifest: 'package.json',
        declared: '^16.1.0',
      },
    ]);
  });

  it('skips a link and a version when neither is met', () => {
    expect(checkOf('none of a link and a version')).toBe('skipped');
  });

  it('shares a pull request with other comments on the same link', () => {
    const candidate = candidateWith('link finished in another file');
    expect(candidate.key).toBe('acme/lib#1');
    expect(candidate.comments.map(({ file }) => file).sort()).toEqual([
      'src/group-a.js',
      'src/links.js',
    ]);
  });
});

describe('bracket versions and dependencies', () => {
  it.each([
    ['dependency met', 'collector'],
    ['dependency unmet', 'skipped'],
    ['greater than a minor version met', 'collector'],
    ['undeclared dependency', 'skipped'],
    ['package version met', 'collector'],
    ['package version unmet', 'skipped'],
    ['engine met', 'collector'],
    ['engine unmet', 'skipped'],
    ['added met', 'collector'],
    ['removed unmet', 'skipped'],
    ['removed met', 'collector'],
    ['added with a built-in property name unmet', 'skipped'],
    ['removed with a built-in property name met', 'collector'],
    ['version of a built-in property name unmet', 'skipped'],
    ['peer version of a built-in property name unmet', 'skipped'],
  ])('reads "%s" as %s', (text, check) => {
    expect(checkOf(text)).toBe(check);
  });

  it('compares against the lowest version a range allows', () => {
    expect(checkOf('peer met by the lowest alternative')).toBe('collector');
    expect(checkOf('peer unmet by the lowest alternative')).toBe('skipped');
  });

  it('lets a pre-release meet its major version but not its full version', () => {
    expect(checkOf('pre-release meets its major version')).toBe('collector');
    expect(checkOf('pre-release does not meet its full version')).toBe('skipped');
    expect(checkOf('greater than the pre-release major unmet')).toBe('skipped');
  });

  it('reads the nearest package.json', () => {
    expect(checkOf('nested dependency unmet')).toBe('skipped');
    expect(checkOf('nested package version met')).toBe('collector');
  });

  it('reads a range with an upper bound from its lower bound', () => {
    expect(checkOf('range with an upper bound')).toBe('collector');
    expect(checkOf('range with an upper bound unmet')).toBe('skipped');
    expect(checkOf('hyphen range')).toBe('collector');
  });

  it('hands a range with a second lower bound to the agent', () => {
    expect(checkOf('range with a second lower bound')).toBe('agent');
  });

  it('hands ranges it cannot read simply to the agent', () => {
    expect(checkOf('catalog range')).toBe('agent');
    expect(checkOf('workspace range')).toBe('agent');
    expect(checkOf('pre-release in the wanted version')).toBe('agent');
  });

  it('lists what each argument was compared with', () => {
    const comment = commentWith('dependency met');
    expect(comment.conditions).toEqual([
      {
        argument: 'next@>=16',
        type: 'dependencyVersion',
        name: 'next',
        operator: '>=',
        version: '16',
        state: 'met',
        manifest: 'package.json',
        declared: '^16.1.0',
      },
    ]);
  });
});

describe('bracket dates and text', () => {
  it('meets a date once it has passed', () => {
    expect(checkOf('date passed')).toBe('collector');
    expect(checkOf('date in the future')).toBe('skipped');
  });

  it('shares a pull request with comments in other files that have the same conditions', () => {
    const candidate = candidateWith('drop the memo');
    expect(candidate.comments.map(({ file }) => file).sort()).toEqual([
      'src/compiler-a.js',
      'src/compiler-b.js',
    ]);
  });

  it('shares version conditions only within the same package', () => {
    expect(
      candidateWith('nested package version met')
        .comments.map(({ file }) => file)
        .sort(),
    ).toEqual(['packages/inner/index.js', 'packages/inner/other.js']);
    expect(candidateWith('root package version').comments.map(({ file }) => file)).toEqual([
      'src/root-version.js',
    ]);
  });

  it('hands when: and unknown text to the agent', () => {
    expect(checkOf('when condition')).toBe('agent');
    expect(checkOf('unknown text')).toBe('agent');
  });
});

describe('bracket comment forms', () => {
  it.each([
    'with an author',
    'with an author in parentheses',
    'lowercase marker',
    'without a colon',
    'after code',
    'JSDoc tag',
  ])('reads a comment %s', (text) => {
    expect(checkOf(text)).toBe('collector');
  });

  it('keeps the lines the message continues on', () => {
    expect(commentWith('message that continues').text).toBe(
      '// TODO [2000-01-01]: message that continues\n// on the next line',
    );
  });

  it('stops the message at the start of the next comment', () => {
    expect(commentWith('after code').text).toBe(
      'const value = 1; // TODO [2000-01-01]: after code',
    );
  });

  it('ends the message where its comment ends', () => {
    expect(commentWith('closed block comment').text).toBe(
      '/* TODO [+foo]: closed block comment */',
    );
    expect(commentWith('line comment').text).toBe('// TODO [+foo]: line comment');
  });

  it('continues a line comment past a block comment end in its text', () => {
    expect(commentWith('remove glob').text).toBe(
      '// TODO [+foo]: remove glob src/**/fixtures\n// only from the test configuration',
    );
  });

  it('leaves out code after the end of a block comment', () => {
    expect(commentWith('update the call').text).toBe(
      '/* TODO [+foo]: update the call\n * finish */',
    );
    expect(commentWith('single-line block').text).toBe('/* TODO [+foo]: single-line block */');
  });

  it('reads a TODO on the opening line of a JSDoc comment', () => {
    expect(commentWith('single-line JSDoc comment').text).toBe(
      '/** TODO [2000-01-01]: single-line JSDoc comment */',
    );
    expect(commentWith('JSDoc block that starts').text).toBe(
      '/** TODO [2000-01-01]: JSDoc block that starts with the TODO\n * and continues here',
    );
    expect(checkOf('JSDoc block that starts')).toBe('collector');
  });

  it('reads the bracket on the first line of a block comment', () => {
    expect(checkOf('block comment unmet')).toBe('skipped');
  });

  it('ignores a bracket that does not follow the marker', () => {
    expect(checkOf('bracket after the colon')).toBe('skipped');
    expect(checkOf('after a lint directive')).toBe('skipped');
    expect(checkOf('inside a string')).toBe('skipped');
  });

  it('reads an HTML comment after Markdown prose with an apostrophe', () => {
    expect(checkOf('HTML comment after prose')).toBe('collector');
  });

  it('keeps comments in report-only files apart', () => {
    expect(candidateWith('report-only date').key).toMatch(/^report:/);
  });
});

describe('free-form comments', () => {
  it('ignores comments without a bracket, even when their link is finished', () => {
    expect(checkOf('remove this shim once acme/lib#4')).toBe('skipped');
    expect(checkOf('Workaround for https://github.com/acme/lib/issues/4')).toBe('skipped');
    expect(checkOf('TODO v9: remove the deprecated prop')).toBe('skipped');
  });
});

describe('open pull requests', () => {
  it('leaves out an item whose key is in an open pull request of this workflow', () => {
    expect(checkOf('already in an open pull request')).toBe('skipped');
    expect(output.skipped.inOpenPullRequest).toBe(1);
  });

  it("lists only this workflow's open pull requests, with their keys", () => {
    expect(output.openPullRequests).toEqual([
      { number: 11, url: 'https://github.com/acme/app/pull/11', key: 'acme/lib#6' },
      { number: 12, url: 'https://github.com/acme/app/pull/12', key: null },
    ]);
  });

  it('counts the slots left under the open pull request limit', () => {
    // MAX_OPEN_PRS 6 minus 2 open is below MAX_PRS 5.
    expect(output.prSlots).toBe(4);
  });
});

describe('conditions that differ in case', () => {
  const files = {
    'package.json': JSON.stringify({ name: 'app' }),
    'src/upper.js': '// TODO [when: Config.json exists]: read the upper-case file',
    'src/lower.js': '// TODO [When:  config.json exists]: read the lower-case file',
  };

  /** The text of each candidate's comments. */
  const commentTexts = ({ candidates }) =>
    candidates.flatMap(({ comments }) => comments.map(({ text }) => text)).sort();

  it('keeps a condition available while one differing only in case has an open pull request', () => {
    const first = collect('case-first', { files, pulls: [] });
    const upperKey = first.candidates.find(({ comments }) =>
      comments.some(({ text }) => text.includes('upper-case')),
    ).key;

    const second = collect('case-second', {
      files,
      pulls: [
        {
          number: 21,
          url: 'https://github.com/acme/app/pull/21',
          body: `Workaround key: \`${upperKey}\`\n\n${WORKFLOW_MARKER}`,
        },
      ],
    });

    expect(commentTexts(second)).toEqual([
      '// TODO [When:  config.json exists]: read the lower-case file',
    ]);
  });
});

describe('failures and limits', () => {
  const files = {
    'package.json': JSON.stringify({ name: 'app' }),
    'src/index.js': '// TODO [acme/lib#1]: link finished',
  };

  /** A pull request of this workflow, without a key. */
  const workflowPull = (number) => ({
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    body: WORKFLOW_MARKER,
  });

  it('stops on a GraphQL error that is not about one link', () => {
    expect(() => collect('fatal', { files, pulls: [], fatal: 'API rate limit exceeded' })).toThrow(
      /GraphQL: .*API rate limit exceeded/,
    );
  });

  it('stops when the open pull requests reach the search limit', () => {
    const pulls = Array.from({ length: 1000 }, (_, index) => workflowPull(index + 1));
    expect(() => collect('search-limit', { files, pulls })).toThrow(
      /reached the GitHub search limit of 1000/,
    );
  });

  it('opens no pull requests once the open ones pass the limit', () => {
    // One more than MAX_OPEN_PRS, so the slot count would go negative.
    const pulls = Array.from({ length: 7 }, (_, index) => workflowPull(index + 1));
    const result = collect('no-slots', { files, pulls });
    expect(result.prSlots).toBe(0);
    expect(result.candidates.map(({ key }) => key)).toEqual(['acme/lib#1']);
  });
});
