/* eslint-disable no-console -- the summary belongs in the CI log. */
// Collects the `TODO [<condition>]: <what to do>` comments, in the syntax that
// `unicorn/expiring-todo-comments` lints, whose condition is met or needs the agent to judge it. A link
// is met once the issue closed as completed or as a duplicate, or the pull request merged.
//
// 1. Find the TODO comments and their raw bracket arguments.
// 2. Understand each argument as one of the condition types, and assess it.
// 3. Group the comments into items, one pull request each.
// 4. Decide which items are candidates, after looking up their links on GitHub.
//
// Env: GH_TOKEN, GITHUB_REPOSITORY, WORKFLOW_ID, ISSUE_TITLE, MAX_PRS,
// MAX_OPEN_PRS, OUT_FILE.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';

const APP_AUTHOR = 'app/code-infra-auditor';
const execFileAsync = promisify(execFile);
const GRAPHQL_BATCH = 50;
const GRAPHQL_MAX_INT = 2_147_483_647;
const LINK_ERROR_TYPES = ['NOT_FOUND', 'FORBIDDEN'];
const CONTEXT_LINES = 3;
const HASH_LENGTH = 8;

/**
 * The line that ties a pull request to its item. It is visible text because the safe outputs strip
 * HTML comments the agent writes.
 */
const KEY_LINE = /^Workaround key: `([^`]+)`$/m;

function keyLine(key) {
  return `Workaround key: \`${key}\``;
}

/** The safe-outputs `create-pull-request` max. */
const PR_LIMIT = 10;

/**
 * Changelogs and release notes link issues as history, not as work left to do. The project documents
 * can't be changed by the safe outputs.
 */
const EXCLUDES = [
  '**/CHANGELOG*',
  '**/CHANGES*',
  '**/RELEASE*',
  '**/*.lock.yml',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
  '**/package-lock.json',
  '**/__fixtures__/**',
  '**/fixtures/**',
  '**/__snapshots__/**',
  '**/*.snap',
  '**/vendor/**',
  '**/CODEOWNERS',
  '**/README.md',
  '**/CONTRIBUTING.md',
  '**/SECURITY.md',
  '**/CODE_OF_CONDUCT.md',
  // This collector's own tests hold `TODO [<condition>]` comments as fixture strings, which read as
  // real comments: a quote before `//` isn't detected.
  '.github/workflows/scripts/todoFix/**',
];

// Step 1: find the TODO comments.
//
// The syntax `unicorn/expiring-todo-comments` lints: `TODO [<arguments>]: <message>`, with an
// optional author before the bracket, as in `TODO @alice [acme/lib#17]: …`. Lint is the strict
// check; this only has to read well-formed comments. The result is each comment's text and its raw
// bracket arguments; what they mean is step 2.

/** `git grep -P` pattern for the lines {@link findTodos} looks at: a marker followed by a bracket. */
const GREP_PATTERN = String.raw`\b(todo|fixme|xxx)\b\s*(@[A-Za-z0-9_.-]+\s*|\([^)]*\)\s*)?\[`;

const TODO_MARKER = /@?\b(?:todo|fixme|xxx)\b/gi;
const TODO_ARGUMENTS = /^\s*(?:@[\w.-]+\s*|\([^)]*\)\s*)?\[([^\]]*)\]/;

/** What directly precedes a marker: the comment's start. */
const MARKER_PREFIX = /(?:\/\/|\/\*\*?|<!--|^\s*[*#]|\s#)\s*$/;

/**
 * A comment's message often continues on its next lines, in the same comment: `//` and `#` lines
 * after their own kind, `*` lines inside an open block. A line that opens a comment, such as a JSDoc
 * block after the TODO, starts a new one.
 */
const MAX_COMMENT_LINES = 4;
const COMMENT_KINDS = [
  { opener: /\/\/\s*$/, line: /^\s*\/\/\s?/, end: null },
  { opener: /(?:^|\s)#\s*$/, line: /^\s*#\s?/, end: null },
  { opener: /(?:\/\*\*?|^\s*\*)\s*$/, line: /^\s*\*(?!\/)\s?/, end: /\*\// },
  { opener: /<!--\s*$/, line: null, end: /-->/ },
];

/** The first marker on the line that starts a comment, or undefined. */
function todoMarker(text) {
  return [...text.matchAll(TODO_MARKER)].find(({ index }) =>
    MARKER_PREFIX.test(text.slice(0, index)),
  );
}

/** Where the `TODO [<arguments>]` comment on the line starts, and its raw arguments, or null. */
function parseTodo(text) {
  const marker = todoMarker(text);
  const match = marker && TODO_ARGUMENTS.exec(text.slice(marker.index + marker[0].length));

  return match
    ? { index: marker.index, arguments: match[1].split(',').map((argument) => argument.trim()) }
    : null;
}

/** The TODO's source lines, from its first line to where its comment ends. */
function todoBlock(lines, line, todo) {
  const first = lines[line - 1];
  const kind = COMMENT_KINDS.find(({ opener }) => opener.test(first.slice(0, todo.index)));
  /** The comment's source lines, the last one cut after the comment's end. */
  const source = [];

  /** Adds the line up to the comment's end, and whether the comment ends on it. */
  const take = (text, start) => {
    const end = kind?.end?.exec(text.slice(start));
    source.push(end ? text.slice(0, start + end.index + end[0].length) : text);
    return Boolean(end);
  };

  let closed = take(first, todo.index);
  let next = line;

  for (; !closed && next < line - 1 + MAX_COMMENT_LINES && next < lines.length; next += 1) {
    const continuation = kind?.line?.exec(lines[next]);

    if (!continuation || todoMarker(lines[next])) {
      break;
    }

    closed = take(lines[next], continuation[0].length);
  }

  return source.join('\n').trim();
}

/**
 * The `TODO [<condition>]` comments in `git grep -n` output (`file:line:text` rows), with their
 * source, surrounding code and raw bracket arguments.
 * @param {string} grepOutput
 * @param {(file: string) => string} readFile The file's current text.
 */
function findTodos(grepOutput, readFile) {
  const linesByFile = new Map();
  const fileLines = (file) => {
    if (!linesByFile.has(file)) {
      linesByFile.set(file, readFile(file).split('\n'));
    }

    return linesByFile.get(file);
  };

  return grepOutput.split('\n').flatMap((row) => {
    const match = /^(.+?):(\d+):(.*)$/.exec(row);
    const todo = match && parseTodo(match[3]);

    if (!todo) {
      return [];
    }

    const [, file, lineText] = match;
    const line = Number(lineText);
    const lines = fileLines(file);
    const start = Math.max(0, line - 1 - CONTEXT_LINES);

    return [
      {
        file,
        line,
        text: todoBlock(lines, line, todo),
        context: lines.slice(start, line + CONTEXT_LINES).join('\n'),
        arguments: todo.arguments,
      },
    ];
  });
}

// Step 2: understand the conditions.
//
// Each bracket argument is one condition. {@link CONDITION_TYPES} lists the types in the order
// unicorn tries them: the first that recognizes an argument types it, and its `assess` decides it.
// `met` or `unmet` when the collector can tell, `agent` when only the agent can. Any one condition
// of a comment is enough, as in unicorn.

const VERSION = String.raw`\d+(?:\.\d+){0,2}(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?`;
const DATE_ARGUMENT = /^\d{4}-\d{2}-\d{2}$/;
const PRESENCE_ARGUMENT = /^(?<sign>[+-])\s*(?<name>\S{2,})$/;
const NAMED_VERSION_ARGUMENT = new RegExp(
  String.raw`^(?<name>\S{2,})@(?<operator>>=?)(?<version>${VERSION})$`,
  'i',
);
const PACKAGE_VERSION_ARGUMENT = new RegExp(
  String.raw`^(?<operator>>=?)(?<version>${VERSION})\s*$`,
  'i',
);
/** A bare `#123` is this repository's, as on GitHub. */
const LINK_ARGUMENT =
  /^(?:(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)|([\w.-]+)\/([\w.-]+)#(\d+)|#(\d+))$/;
const WHEN_ARGUMENT = /^when:\s*\S/i;

/** The `name`, `operator` and `version` of a `name@>=version` argument, or undefined. */
function namedVersion(argument) {
  return NAMED_VERSION_ARGUMENT.exec(argument)?.groups;
}

/**
 * A condition read from the nearest `package.json`: `declared` picks the value it is compared with,
 * and `compare` decides it. The same text means something else in another package.
 */
function packageCondition({ type, recognize, declared, compare }) {
  return {
    type,
    recognize,
    package: true,
    assess(condition, { file }) {
      const manifest = nearestManifest(path.dirname(file));
      if (!manifest?.json) {
        return { state: 'agent', manifest: manifest?.path ?? null };
      }

      const value = declared(manifest.json, condition);
      return {
        state: compare(condition, value),
        manifest: manifest.path,
        declared: value ?? null,
      };
    },
  };
}

/** The range a manifest field declares for the package; never an inherited property like `constructor`. */
function declaredIn(field, name) {
  return field && Object.hasOwn(field, name) ? field[name] : undefined;
}

/** As in unicorn, `devDependencies` wins over `dependencies`. */
const dependency = (json, name) =>
  declaredIn(json.devDependencies, name) ?? declaredIn(json.dependencies, name);

const CONDITION_TYPES = [
  {
    type: 'date',
    recognize: (argument) => (DATE_ARGUMENT.test(argument) ? {} : null),
    assess: ({ argument }, { today }) => ({ state: argument < today ? 'met' : 'unmet' }),
  },
  packageCondition({
    type: 'dependencyAdded',
    recognize: (argument) => {
      const groups = PRESENCE_ARGUMENT.exec(argument)?.groups;
      return groups?.sign === '+' ? { name: groups.name } : null;
    },
    declared: (json, { name }) => dependency(json, name),
    compare: (condition, declared) => (declared ? 'met' : 'unmet'),
  }),
  packageCondition({
    type: 'dependencyRemoved',
    recognize: (argument) => {
      const groups = PRESENCE_ARGUMENT.exec(argument)?.groups;
      return groups?.sign === '-' ? { name: groups.name } : null;
    },
    declared: (json, { name }) => dependency(json, name),
    compare: (condition, declared) => (declared ? 'unmet' : 'met'),
  }),
  packageCondition({
    type: 'engine',
    recognize: (argument) => {
      const groups = namedVersion(argument);
      return groups?.name === 'engine:node'
        ? { operator: groups.operator, version: groups.version }
        : null;
    },
    declared: (json) => json.engines?.node,
    compare: versionState,
  }),
  packageCondition({
    type: 'peerDependency',
    recognize: (argument) => {
      const groups = namedVersion(argument);
      return groups?.name.startsWith('peer:')
        ? { ...groups, name: groups.name.slice('peer:'.length) }
        : null;
    },
    declared: (json, { name }) => declaredIn(json.peerDependencies, name),
    compare: versionState,
  }),
  packageCondition({
    type: 'dependencyVersion',
    // `engine:` names other than `engine:node` are unknown text, as in unicorn.
    recognize: (argument) => {
      const groups = namedVersion(argument);
      return groups && !/^(?:engine|peer):/.test(groups.name) ? { ...groups } : null;
    },
    declared: (json, { name }) => dependency(json, name),
    compare: versionState,
  }),
  packageCondition({
    type: 'packageVersion',
    recognize: (argument) => {
      const groups = PACKAGE_VERSION_ARGUMENT.exec(argument)?.groups;
      return groups ? { operator: groups.operator, version: groups.version } : null;
    },
    declared: (json) => json.version,
    compare: versionState,
  }),
  {
    type: 'link',
    recognize: (argument) => {
      const match = LINK_ARGUMENT.exec(argument);
      const key = match && linkKey(match);
      return key ? { key } : null;
    },
    assess: ({ key }, { linkNodes }) => {
      const node = linkNodes.get(key) ?? null;
      const { done, reason, ...when } = status(node);
      const link = {
        state: done ? 'finished' : reason,
        url: node?.url,
        title: node?.title,
        ...when,
      };
      return { state: done ? 'met' : 'unmet', link };
    },
  },
  {
    type: 'when',
    recognize: (argument) => (WHEN_ARGUMENT.test(argument) ? {} : null),
    assess: () => ({ state: 'agent' }),
  },
];

/** Any other text in the brackets. */
const UNKNOWN_CONDITION = { type: 'unknown', assess: () => ({ state: 'agent' }) };

const CONDITION_TYPE_BY_NAME = new Map(
  [...CONDITION_TYPES, UNKNOWN_CONDITION].map((conditionType) => [
    conditionType.type,
    conditionType,
  ]),
);

/** The argument typed by the first condition type that recognizes it. */
function recognizeCondition(argument) {
  for (const { type, recognize } of CONDITION_TYPES) {
    const fields = recognize(argument);
    if (fields) {
      return { argument, type, ...fields };
    }
  }

  return { argument, type: UNKNOWN_CONDITION.type };
}

/** The condition with its state and what decided it. Links are `finished` or why they wait. */
function assessCondition(condition, context) {
  return { ...condition, ...CONDITION_TYPE_BY_NAME.get(condition.type).assess(condition, context) };
}

function linkParts(match) {
  if (match[7]) {
    return [...process.env.GITHUB_REPOSITORY.split('/'), match[7]];
  }

  return match[1] ? match.slice(1, 4) : match.slice(4, 7);
}

/** The `owner/repo#number` key of a {@link LINK_ARGUMENT} match, or null when GraphQL can't look it up. */
function linkKey(match) {
  const [owner, repo, digits] = linkParts(match);
  const number = Number(digits);

  // An out-of-range GraphQL 32-bit Int would invalidate the entire batched query.
  if (number < 1 || number > GRAPHQL_MAX_INT) {
    return null;
  }

  return `${owner}/${repo.replace(/\.git$/, '')}#${number}`.toLowerCase();
}

/** `done` when the linked work finished, with when and what closed it; otherwise why it waits. */
function status(node) {
  if (!node) {
    return { done: false, reason: 'unresolved' };
  }

  if ('merged' in node) {
    if (node.merged) {
      return { done: true, closedAt: node.mergedAt };
    }

    return { done: false, reason: node.state === 'OPEN' ? 'open' : 'notPlanned' };
  }

  if (node.state === 'OPEN') {
    return { done: false, reason: 'open' };
  }

  const event = node.timelineItems.nodes[0] ?? {};

  if (node.stateReason === 'DUPLICATE') {
    return { done: true, closedAt: node.closedAt, duplicateOf: event.duplicateOf ?? null };
  }

  if (node.stateReason !== 'COMPLETED') {
    return { done: false, reason: 'notPlanned' };
  }

  return { done: true, closedAt: node.closedAt, closedBy: event.closer?.url ?? null };
}

const LOWER_BOUND =
  /^(?:\^|~|>=|=)?v?(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?(-[\w.-]+)?(?:\+[\w.-]+)?$/i;
const UPPER_BOUND = /^<=?v?\d/;

/**
 * The lower bound of one `||` alternative, or null when it can't be read simply. Upper bounds after
 * it, as in `>=18 <21`, and the end of a hyphen range don't change it; a second lower bound, as in
 * `>=14 <18 >=16`, would.
 */
function lowerBound(alternative) {
  const [lower = '', ...rest] = alternative
    .replace(/\s+-\s+.*$/, '')
    .replace(/([<>]=?|=|\^|~)\s+/g, '$1')
    .trim()
    .split(/\s+/);

  return rest.every((comparator) => UPPER_BOUND.test(comparator)) ? LOWER_BOUND.exec(lower) : null;
}

/**
 * The lowest `major.minor.patch` a version or simple range allows, or null when it can't be read
 * simply, such as `catalog:`, `workspace:*` or `*`.
 */
function lowestVersion(range) {
  const versions = String(range).split('||').map(lowerBound);

  if (versions.some((version) => !version)) {
    return null;
  }

  return versions
    .map(([, ...parts]) => ({
      numbers: parts.slice(0, 3).map((part) => (/^\d+$/.test(part ?? '') ? Number(part) : 0)),
      prerelease: Boolean(parts[3]),
    }))
    .reduce((lowest, version) =>
      compareNumbers(version.numbers, lowest.numbers) < 0 ||
      (compareNumbers(version.numbers, lowest.numbers) === 0 && version.prerelease)
        ? version
        : lowest,
    );
}

function compareNumbers(a, b) {
  for (let index = 0; index < b.length; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }

  return 0;
}

/**
 * Whether `version` meets `>=` or `>` the wanted version. As in unicorn, which includes pre-releases,
 * a partial version is met by a pre-release of it: `>=10` by `10.0.0-alpha.0`, but `>=10.0.0` isn't.
 */
function meetsVersion(version, operator, wanted) {
  const wantedNumbers = wanted.split('.').map(Number);
  const order = compareNumbers(version.numbers.slice(0, wantedNumbers.length), wantedNumbers);

  if (order !== 0 || wantedNumbers.length < 3) {
    return operator === '>=' ? order >= 0 : order > 0;
  }

  return operator === '>=' && !version.prerelease;
}

/** `met` or `unmet` for a version condition against what the manifest declares; `agent` when unreadable. */
function versionState({ operator, version }, declared) {
  if (!declared) {
    return 'unmet';
  }

  const lowest = lowestVersion(declared);
  // A pre-release or build in the wanted version needs semver's ordering: leave it to the agent.
  if (!lowest || !/^[\d.]+$/.test(version)) {
    return 'agent';
  }

  return meetsVersion(lowest, operator, version) ? 'met' : 'unmet';
}

const manifests = new Map();

/** The `package.json` in the directory or the nearest one above it, up to the repository root. */
function nearestManifest(directory) {
  if (!manifests.has(directory)) {
    const manifestPath = path.join(directory, 'package.json');
    const parent = path.dirname(directory);
    let manifest = null;

    if (existsSync(manifestPath)) {
      manifest = { path: manifestPath, json: readManifest(manifestPath) };
    } else if (parent !== directory) {
      manifest = nearestManifest(parent);
    }

    manifests.set(directory, manifest);
  }

  return manifests.get(directory);
}

function readManifest(manifestPath) {
  try {
    const json = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return json && typeof json === 'object' && !Array.isArray(json) ? json : null;
  } catch {
    // Like unicorn, an unreadable manifest only means the version conditions can't be checked.
    return null;
  }
}

// Step 3: group the comments into items, one pull request each.

/**
 * Files the safe outputs refuse to change, so their comments are only reported. They need items of
 * their own: sharing one with source code would block the source change too.
 */
const REPORT_ONLY = /^\.[^/]*\/|(?:^|\/)(?:DESIGN|AGENTS|CLAUDE)\.md$/;

/**
 * Comments with the same conditions share an item across files, as in
 * `[when: eslint-plugin-react-compiler is enabled]`. Conditions read from `package.json` only
 * within the same package.
 */
function conditionKey(file, conditions) {
  const identities = conditions.map(({ argument, type, key }) => {
    if (type === 'link') {
      return key;
    }

    // Only the syntax is case-insensitive: `Config.json` and `config.json` are different files.
    const normalized = argument.replace(/^when:\s*/i, 'when: ').replace(/\s+/g, ' ');
    if (!CONDITION_TYPE_BY_NAME.get(type).package) {
      return normalized;
    }

    return `${nearestManifest(path.dirname(file))?.path ?? ''}\n${normalized}`;
  });

  return `condition:${hash([...new Set(identities)].sort().join('\n'))}`;
}

function hash(identity) {
  return createHash('sha256').update(identity).digest('hex').slice(0, HASH_LENGTH);
}

/** The TODO comments, with their conditions recognized, grouped into items by what they wait on. */
function groupItems(todos) {
  const byKey = new Map();

  for (const { arguments: rawArguments, ...todo } of todos) {
    const conditions = rawArguments.map(recognizeCondition);
    const comment = { ...todo, conditions };
    const links = conditions.map(({ key }) => key);
    let item;

    // Only links: shared with every comment waiting on the same ones. Any one is enough.
    if (links.every(Boolean)) {
      const sorted = [...new Set(links)].sort();
      const key = sorted.length === 1 ? sorted[0] : `any:links:${hash(sorted.join('\n'))}`;
      item = { key, links: sorted, prerequisite: sorted.length === 1 ? 'all' : 'any' };
    } else {
      item = { key: conditionKey(todo.file, conditions), links: [], prerequisite: null };
    }

    if (REPORT_ONLY.test(todo.file)) {
      item.key = `report:${item.key}`;
    }

    if (!byKey.has(item.key)) {
      byKey.set(item.key, { ...item, keyLine: keyLine(item.key), comments: [] });
    }

    byKey.get(item.key).comments.push(comment);
  }

  return [...byKey.values()];
}

// Step 4: decide which items are candidates.

/** The item's comments with their conditions assessed. Comments whose conditions are all unmet are dropped. */
function assessComments(item, linkNodes, today) {
  return item.comments.flatMap((comment) => {
    const conditions = comment.conditions.map((condition) =>
      assessCondition(condition, { file: comment.file, linkNodes, today }),
    );
    const states = new Set(conditions.map(({ state }) => state));
    // Any one condition is enough: one the collector found met beats one for the agent.
    const state = ['met', 'agent'].find((candidate) => states.has(candidate));

    return state ? [{ ...comment, conditions, state }] : [];
  });
}

/**
 * `collector` when the collector found a condition of every comment met; a met link still has to be
 * released and installed. `agent` when the agent has to judge one.
 */
function checkedBy(comments) {
  return comments.every(({ state }) => state === 'met') ? 'collector' : 'agent';
}

function selectCandidates({ items, linkNodes, openPullRequests, maxPrs, maxOpenPrs, today }) {
  const openKeys = new Set(openPullRequests.map(({ key }) => key));
  const prSlots = Math.max(0, Math.min(maxPrs, PR_LIMIT, maxOpenPrs - openPullRequests.length));
  const skipped = { open: 0, notPlanned: 0, unresolved: 0, unmet: 0, inOpenPullRequest: 0 };
  const candidates = [];

  for (const item of items) {
    if (openKeys.has(item.key)) {
      skipped.inOpenPullRequest += 1;
      continue;
    }

    if (item.links.length === 0) {
      const comments = assessComments(item, linkNodes, today);
      if (comments.length === 0) {
        skipped.unmet += 1;
        continue;
      }

      candidates.push({ kind: 'condition', ...item, comments, check: checkedBy(comments) });
      continue;
    }

    const links = [];
    let firstBlockedReason;
    for (const key of item.links) {
      const node = linkNodes.get(key) ?? null;
      const result = status(node);
      if (!result.done) {
        firstBlockedReason ??= result.reason;
        if (item.prerequisite === 'all') {
          break;
        }
        continue;
      }

      const { done, ...when } = result;
      links.push({ key, state: 'finished', url: node.url, title: node.title, ...when });
    }

    const eligible = item.prerequisite === 'any' ? links.length > 0 : !firstBlockedReason;
    if (!eligible) {
      skipped[firstBlockedReason] += 1;
      continue;
    }

    const dates = links.flatMap((link) => (link.closedAt ? [link.closedAt] : [])).sort();
    const closedAt = item.prerequisite === 'any' ? dates[0] : dates.at(-1);
    const comments = assessComments(item, linkNodes, today);
    candidates.push({
      ...item,
      kind: 'link',
      links,
      closedAt,
      comments,
      check: checkedBy(comments),
    });
  }

  candidates.sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));

  return { candidates, openPullRequests, prSlots, skipped };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function gh(args) {
  return JSON.parse(ghOutput(args));
}

function grep() {
  const excludes = EXCLUDES.map((glob) => `:(exclude,glob)${glob}`);

  try {
    return git(['grep', '-nIiP', GREP_PATTERN, '--', '.', ...excludes]);
  } catch (error) {
    if (error.status === 1) {
      return '';
    }

    throw error;
  }
}

const ISSUE_FIELDS = `
  ... on Issue {
    url title state stateReason closedAt
    timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
      nodes {
        ... on ClosedEvent {
          duplicateOf { ... on Issue { url state } ... on PullRequest { url state } }
          closer { ... on PullRequest { url mergedAt } ... on Commit { url } }
        }
      }
    }
  }
  ... on PullRequest { url title state merged mergedAt }
`;

async function graphql(query) {
  let output;
  let failure;
  try {
    ({ stdout: output } = await execFileAsync('gh', ['api', 'graphql', '-f', `query=${query}`]));
  } catch (error) {
    if (error.code !== 1 || !error.stdout) {
      throw error;
    }
    // gh exits 1 for GraphQL errors even when stdout contains usable data for other aliases.
    output = error.stdout;
    failure = error;
  }

  const { data, errors = [] } = JSON.parse(output);
  if (failure && errors.length === 0) {
    throw failure;
  }

  // A renamed, deleted, private or access-restricted repository fails its own alias only, and
  // that link reads as unresolved. Any other error, such as a rate limit or timeout with 200
  // status, would otherwise silently skip the links it hit.
  const fatal = errors.filter(
    (error) => !error.path?.length || !LINK_ERROR_TYPES.includes(error.type),
  );

  if (!data || fatal.length > 0) {
    throw new Error(`GraphQL: ${JSON.stringify(fatal.length > 0 ? fatal : errors)}`);
  }

  return data;
}

async function resolveBatch(batch) {
  const fields = batch.map((key, index) => {
    const [, owner, repo, number] = /^(.+)\/(.+)#(\d+)$/.exec(key);

    return `i${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
      issueOrPullRequest(number: ${number}) { ${ISSUE_FIELDS} }
    }`;
  });

  const data = await graphql(`query { ${fields.join('\n')} }`);

  return batch.map((key, index) => [key, data[`i${index}`]?.issueOrPullRequest ?? null]);
}

async function resolveLinks(keys) {
  const batches = [];

  for (let start = 0; start < keys.length; start += GRAPHQL_BATCH) {
    batches.push(keys.slice(start, start + GRAPHQL_BATCH));
  }

  const resolved = await Promise.all(batches.map(resolveBatch));

  return new Map(resolved.flat());
}

function ghOutput(args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** This workflow's open pull requests. `key` is null when the body lost its key line. */
function readOpenPullRequests(repo, workflowId) {
  // Added by the safe outputs, not the agent. Other workflows share the App.
  const marker = `<!-- gh-aw-workflow-call-id: ${repo}/${workflowId} -->`;
  const searchLimit = 1000;
  const pulls = gh([
    'pr',
    'list',
    '--repo',
    repo,
    '--state',
    'open',
    '--app',
    APP_AUTHOR.slice('app/'.length),
    '--limit',
    String(searchLimit),
    '--json',
    'number,url,body',
  ]);

  if (pulls.length === searchLimit) {
    throw new Error(`Open App pull requests reached the GitHub search limit of ${searchLimit}`);
  }

  return pulls
    .filter((pull) => pull.body.includes(marker))
    .map(({ number, url, body }) => ({ number, url, key: KEY_LINE.exec(body)?.[1] ?? null }));
}

async function main() {
  const openPullRequests = readOpenPullRequests(
    process.env.GITHUB_REPOSITORY,
    process.env.WORKFLOW_ID,
  );
  const issueTitle = process.env.ISSUE_TITLE;
  const issues = gh([
    'issue',
    'list',
    '--repo',
    process.env.GITHUB_REPOSITORY,
    '--state',
    'all',
    '--author',
    APP_AUTHOR,
    '--search',
    `in:title "${issueTitle}" sort:created-desc`,
    '--limit',
    '10',
    '--json',
    'number,state,title,url',
  ]);
  const trackingIssue = issues.find((issue) => issue.title === issueTitle) ?? null;
  const items = groupItems(findTodos(grep(), (file) => readFileSync(file, 'utf8')));
  const linkKeys = [
    ...new Set(
      items.flatMap(({ links, comments }) => [
        ...links,
        ...comments.flatMap(({ conditions = [] }) => conditions.flatMap(({ key }) => key ?? [])),
      ]),
    ),
  ];

  const output = selectCandidates({
    items,
    linkNodes: await resolveLinks(linkKeys),
    openPullRequests,
    maxPrs: Number(process.env.MAX_PRS),
    maxOpenPrs: Number(process.env.MAX_OPEN_PRS),
    // Dates are met once they have passed, in UTC.
    today: new Date().toISOString().slice(0, 10),
  });

  writeFileSync(process.env.OUT_FILE, `${JSON.stringify({ ...output, trackingIssue }, null, 2)}\n`);
  console.log(
    `Candidates: ${output.candidates.length}; open PRs: ${openPullRequests.length}; new PR slots: ${output.prSlots}`,
  );
  for (const { url } of openPullRequests.filter(({ key }) => key === null)) {
    console.log(
      `::warning::${url} has no "Workaround key" line, so its item can be proposed again`,
    );
  }
  console.log(`Skipped: ${JSON.stringify(output.skipped)}`);
}

await main();
