/* eslint-disable no-console -- the summary belongs in the CI log. */
// Collects the code comments that wait on something now done: a linked GitHub issue or pull request
// that closed as completed, as a duplicate, or merged, a `TODO [<condition>]` whose condition is met,
// or a removal condition the agent checks.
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
];

/**
 * Files the safe outputs refuse to change, so their comments are only reported. They need items of
 * their own: sharing one with source code would block the source change too.
 */
const REPORT_ONLY = /^\.[^/]*\/|(?:^|\/)(?:DESIGN|AGENTS|CLAUDE)\.md$/;

/** What precedes a comment's text on its line: the match only counts after one of these. */
const COMMENT_START = /(^\s*(\*|#|<!--|\{?\/\*)|\/\/|\/\*|<!--|\s#\s)/;

/** A URL's `//` doesn't start a comment: prose with two links would otherwise count. */
const URL_SCHEME = /\b[a-z][\w+.-]*:\/\//gi;

/** A bare `#123` is this repository's, as on GitHub. */
const LINK =
  /(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)|(?<![\w./@-])([\w.-]+)\/([\w.-]+)#(\d+)\b|(?<![\w./&#-])#(\d+)\b/g;

const REMOVAL = String.raw`\b(?:remove|drop|delete|revert|clean ?up|get rid of)\b`;

/**
 * Unmarked "remove … when/after" mostly describes what the code does, not what is left to do.
 * Only an instruction counts: the verb starts the comment or a sentence ("Remove this once …"),
 * not "then drop it once the drag ends".
 */
const UNMARKED_CONDITION = new RegExp(
  String.raw`((?:^|\/\/|\/\*|<!--|#|\*|[.;:!?])\s*)${REMOVAL}.{0,60}\b(?:once|until)\b`,
  'i',
);

/** Also `@todo`. The captured words count in uppercase only: lowercase `temp` is the word for temporary files. */
const MARKER = /@?\b(?:todo|fixme|hack|workaround|(xxx|temp(?:orary)?))\b/gi;

const ACTION = String.raw`(?:${REMOVAL}|\b(?:re-?enable|enable|uncomment|restore|replace|undo|unpin|bump|upgrade|switch|migrate|simplify)\b)`;
const WAIT = String.raw`\b(?:when|after|once|until|as soon as|so (?:that )?(?:we|it) can)\b`;

/** After a marker, an action and what it waits for, in either order: "Enable when …", "Once … is stable, bump …". */
const MARKED_CONDITION = new RegExp(
  String.raw`${ACTION}[\s\S]{0,80}?${WAIT}|${WAIT}[\s\S]{0,80}?${ACTION}`,
  'i',
);

/** A marked comment's condition is often on its next lines. */
const MAX_COMMENT_LINES = 4;
const COMMENT_LINE = /^\s*(?:\/\/|#|\*(?!\/)|<!--|\{?\/\*)\s?/;

/** `git grep -P` pattern for the lines {@link findItems} looks at. */
const GREP_PATTERN = [
  'github\\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/(issues|pull)/[0-9]+',
  '[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[0-9]+',
  '(remove|drop|delete|revert|clean ?up|get rid of)\\b.{0,60}\\b(once|until)\\b',
  '\\b(todo|fixme|hack|xxx|workaround|temp|temporary)\\b',
].join('|');

function inComment(textBefore) {
  return COMMENT_START.test(textBefore.replace(URL_SCHEME, ''));
}

/**
 * What a comment waits to have enabled, with the scope that follows it: "react-compiler in docs" and
 * "react-compiler in dashboard" are met separately, so they need separate pull requests. Other text
 * after the name must stay out, or comments that end in a code sample or lint directive
 * ("once we enable x // eslint-disable-next-line … -- why") stop sharing one.
 */
const ENABLEMENT =
  /\b(?:once|when|after):?\s+(?:we\s+)?enable\s+((?:@[\w-]+\/[\w-]+|\w+(?:[-.]\w+)+)(?:\s+(?:in|for|on)\s.*?(?=\s*(?:[,;:!?()\]]|\.(?:\s|$)|\/\/|\*\/|-->|$)))?)/i;

function conditionKey(file, text) {
  const normalized = text.trim().replace(/\s+/g, ' ');
  const enablement = ENABLEMENT.exec(normalized)?.[1];
  const identity = enablement ? `enable:${enablement.toLowerCase()}` : `${file}\n${normalized}`;
  return `condition:${hash(identity)}`;
}

function hash(identity) {
  return createHash('sha256').update(identity).digest('hex').slice(0, HASH_LENGTH);
}

function linkParts(match) {
  if (match[7]) {
    return [...process.env.GITHUB_REPOSITORY.split('/'), match[7]];
  }

  return match[1] ? match.slice(1, 4) : match.slice(4, 7);
}

/** The `owner/repo#number` key of a {@link LINK} match, or null when GraphQL can't look it up. */
function linkKey(match) {
  const [owner, repo, digits] = linkParts(match);
  const number = Number(digits);

  // An out-of-range GraphQL 32-bit Int would invalidate the entire batched query.
  if (number < 1 || number > GRAPHQL_MAX_INT) {
    return null;
  }

  return `${owner}/${repo.replace(/\.git$/, '')}#${number}`.toLowerCase();
}

/** Links on the line that sit inside a comment, as `owner/repo#number` keys. */
function linksIn(text) {
  const keys = [];

  for (const match of text.matchAll(LINK)) {
    const key = inComment(text.slice(0, match.index)) && linkKey(match);
    if (key) {
      keys.push(key);
    }
  }

  return keys;
}

/** What directly precedes a marker: the comment's start. */
const MARKER_PREFIX = /(?:\/\/|\/\*|<!--|^\s*[*#]|\s#)\s*$/;

function findMarker(text) {
  return [...text.matchAll(MARKER)].find(
    ({ 1: upperOnly, index }) =>
      MARKER_PREFIX.test(text.slice(0, index)) &&
      (!upperOnly || upperOnly === upperOnly.toUpperCase()),
  );
}

/**
 * The syntax `unicorn/expiring-todo-comments` lints: `TODO [<arguments>]: <message>`, with an
 * optional author before the bracket, as in `TODO @alice [acme/lib#17]: …`. Lint is the strict check;
 * this only has to read well-formed comments.
 */
const TODO_MARKER = /@?\b(?:todo|fixme|xxx)\b/gi;
const TODO_ARGUMENTS = /^\s*(?:@[\w.-]+\s*|\([^)]*\)\s*)?\[([^\]]*)\]\s*:?\s*(.*)$/;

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
const LINK_ARGUMENT = new RegExp(String.raw`^(?:${LINK.source})$`);
const WHEN_ARGUMENT = /^when:\s*\S/i;

/** One bracket argument, in the forms and order unicorn tries them. */
function parseArgument(argument) {
  if (DATE_ARGUMENT.test(argument)) {
    return { argument, type: 'date' };
  }

  const presence = PRESENCE_ARGUMENT.exec(argument);
  if (presence) {
    const type = presence.groups.sign === '+' ? 'dependencyAdded' : 'dependencyRemoved';
    return { argument, type, name: presence.groups.name };
  }

  const named = NAMED_VERSION_ARGUMENT.exec(argument);
  if (named) {
    const { name, operator, version } = named.groups;
    if (name === 'engine:node') {
      return { argument, type: 'engine', operator, version };
    }
    if (name.startsWith('peer:')) {
      return {
        argument,
        type: 'peerDependency',
        name: name.slice('peer:'.length),
        operator,
        version,
      };
    }
    if (!name.startsWith('engine:')) {
      return { argument, type: 'dependencyVersion', name, operator, version };
    }
  }

  const packageVersion = PACKAGE_VERSION_ARGUMENT.exec(argument);
  if (packageVersion) {
    const { operator, version } = packageVersion.groups;
    return { argument, type: 'packageVersion', operator, version };
  }

  const link = LINK_ARGUMENT.exec(argument);
  const key = link && linkKey(link);
  if (key) {
    return { argument, type: 'link', key };
  }

  if (WHEN_ARGUMENT.test(argument)) {
    return { argument, type: 'when' };
  }

  return { argument, type: 'unknown' };
}

/** The bracket arguments of a `TODO [<arguments>]` comment that starts on the line, or null. */
function parseTodo(text) {
  for (const marker of text.matchAll(TODO_MARKER)) {
    if (MARKER_PREFIX.test(text.slice(0, marker.index))) {
      const match = TODO_ARGUMENTS.exec(text.slice(marker.index + marker[0].length));
      return (
        match && {
          index: marker.index,
          arguments: match[1].split(',').map((argument) => parseArgument(argument.trim())),
        }
      );
    }
  }

  return null;
}

/**
 * The lowest `major.minor.patch` a version or simple range allows, or null when it can't be read
 * simply, such as `catalog:`, `workspace:*` or `*`.
 */
function lowestVersion(range) {
  const versions = String(range)
    .split('||')
    .map((part) =>
      /^\s*(?:\^|~|>=|=)?\s*v?(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?(-[\w.-]+)?(?:\+[\w.-]+)?(?:\s|$)/i.exec(
        part,
      ),
    );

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

/** `met` or `unmet` for a version argument against what the manifest declares; `agent` when unreadable. */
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
    // Like unicorn, an unreadable manifest only means the version arguments can't be checked.
    return null;
  }
}

/**
 * A bracket argument's state: `met` or `unmet` when the collector decided it, `agent` when only the
 * agent can. Links are `finished` or why they wait, from GitHub.
 */
function argumentState(parsed, { file, linkNodes, today }) {
  if (parsed.type === 'link') {
    const node = linkNodes.get(parsed.key) ?? null;
    const { done, reason, ...when } = status(node);
    const link = { state: done ? 'finished' : reason, url: node?.url, title: node?.title, ...when };
    return { ...parsed, state: done ? 'met' : 'unmet', link };
  }

  if (parsed.type === 'date') {
    return { ...parsed, state: parsed.argument < today ? 'met' : 'unmet' };
  }

  if (parsed.type === 'when' || parsed.type === 'unknown') {
    return { ...parsed, state: 'agent' };
  }

  const manifest = nearestManifest(path.dirname(file));
  const json = manifest?.json;
  if (!json) {
    return { ...parsed, state: 'agent', manifest: manifest?.path ?? null };
  }

  const dependencies = { ...json.dependencies, ...json.devDependencies };
  const declared = {
    dependencyAdded: dependencies[parsed.name],
    dependencyRemoved: dependencies[parsed.name],
    dependencyVersion: dependencies[parsed.name],
    peerDependency: json.peerDependencies?.[parsed.name],
    engine: json.engines?.node,
    packageVersion: json.version,
  }[parsed.type];

  let state;
  if (parsed.type === 'dependencyAdded') {
    state = declared ? 'met' : 'unmet';
  } else if (parsed.type === 'dependencyRemoved') {
    state = declared ? 'unmet' : 'met';
  } else {
    state = versionState(parsed, declared);
  }

  return { ...parsed, state, manifest: manifest.path, declared: declared ?? null };
}

/** Any one argument is enough, as in unicorn: one the collector found met beats one for the agent. */
function bracketState(conditions) {
  const states = new Set(conditions.map(({ state }) => state));
  return ['met', 'agent'].find((state) => states.has(state)) ?? 'unmet';
}

const REFERENCE = /^(?:see\s|(?:background|context|reference|more info(?:rmation)?):)/i;

/** A reference within the sentence, up to its closing parenthesis: "once Node 24 is required (see …)". */
const INLINE_REFERENCE =
  /\b(?:see\s|(?:background|context|reference|more info(?:rmation)?):)[^)]*/gi;

function onlyReferencesLinks(text) {
  return text.replace(INLINE_REFERENCE, '').search(LINK) === -1;
}

function withoutReference(text) {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const index = sentences.findIndex(
    (sentence, position) => position > 0 && REFERENCE.test(sentence),
  );
  return index === -1 ? text : sentences.slice(0, index).join(' ');
}

function prerequisiteMode(text, keys) {
  if (keys.size <= 1) {
    return 'all';
  }

  const matches = [...text.matchAll(LINK)];
  if (matches.length < 2) {
    return 'assess';
  }

  const connectors = matches.slice(1).map((match, index) => {
    const previous = matches[index];
    return text
      .slice(previous.index + previous[0].length, match.index)
      .trim()
      .toLowerCase();
  });

  if (connectors.every((connector) => /^(?:,\s*)?and$/.test(connector))) {
    return 'all';
  }

  if (connectors.every((connector) => /^(?:,\s*)?or$/.test(connector))) {
    return 'any';
  }

  return 'assess';
}

function removalBlock(lines, line, text) {
  const todo = parseTodo(text);
  const marker = findMarker(text);
  const marked = marker && inComment(text.slice(0, marker.index));
  const unmarked = !todo && unmarkedCondition(text);

  if (!todo && !marked && !unmarked) {
    return null;
  }

  let start = unmarked;
  if (todo) {
    start = text.slice(todo.index).trim();
  } else if (marked) {
    start = text.slice(marker.index).trim();
  }

  const parts = [withoutReference(start)];
  let next = line;

  for (; next < line - 1 + MAX_COMMENT_LINES && next < lines.length; next += 1) {
    const continuation = COMMENT_LINE.exec(lines[next]);

    if (!continuation || findMarker(lines[next]) || unmarkedCondition(lines[next])) {
      break;
    }

    const continuationText = lines[next].slice(continuation[0].length).trim();
    if (REFERENCE.test(continuationText)) {
      break;
    }
    parts.push(withoutReference(continuationText));
  }

  const block = parts.join(' ');

  // The bracket replaces the free-form reading: links in the message only support it.
  if (todo) {
    return { text: block, lastLine: next, todoArguments: todo.arguments };
  }

  const versionTodo = /^@?(?:todo|fixme)\s*:?\s*v\d+(?:\.\d+)*\b/i.test(block);
  const condition = versionTodo || (marked && MARKED_CONDITION.test(block)) || unmarked;
  const keys = new Set(
    versionTodo
      ? []
      : lines.slice(line - 1, next).flatMap((part) => linksIn(withoutReference(part))),
  );
  const linkedWorkaround = keys.size > 0 && /^@?workaround\s+for\b/i.test(block);

  if (!condition && !linkedWorkaround) {
    return null;
  }

  const supportingLinks = Boolean(condition) && keys.size > 0 && onlyReferencesLinks(block);
  const prerequisite = supportingLinks ? 'assess' : prerequisiteMode(block, keys);

  return { text: block, lastLine: next, keys, prerequisite, supportingLinks };
}

function unmarkedCondition(text) {
  const condition = UNMARKED_CONDITION.exec(text);

  if (!condition || !inComment(text.slice(0, condition.index + condition[1].length))) {
    return null;
  }

  return text.trim();
}

/**
 * The comments in `git grep -n` output (`file:line:text` rows) that link an issue or state a
 * condition, grouped into items by what they wait on.
 * @param {string} grepOutput
 * @param {(file: string) => string} readFile The file's current text.
 */
function findItems(grepOutput, readFile) {
  const linesByFile = new Map();
  const fileLines = (file) => {
    if (!linesByFile.has(file)) {
      linesByFile.set(file, readFile(file).split('\n'));
    }

    return linesByFile.get(file);
  };

  const byKey = new Map();

  const add = (baseKey, links, prerequisite, comment) => {
    const key = REPORT_ONLY.test(comment.file) ? `report:${baseKey}` : baseKey;

    if (!byKey.has(key)) {
      byKey.set(key, { key, links, prerequisite, comments: [] });
    }

    byKey.get(key).comments.push(comment);
  };

  /** The last line of each file's latest removal block, whose lines are part of its item. */
  const coveredUntil = new Map();

  for (const row of grepOutput.split('\n')) {
    const match = /^(.+?):(\d+):(.*)$/.exec(row);

    if (!match) {
      continue;
    }

    const [, file, lineText, text] = match;
    const line = Number(lineText);
    const comment = { file, line, text: text.trim() };

    if (line <= (coveredUntil.get(file) ?? 0)) {
      continue;
    }

    const lines = fileLines(file);
    const block = removalBlock(lines, line, text);
    if (!block) {
      continue;
    }

    coveredUntil.set(file, block.lastLine);

    const commentText = lines
      .slice(line - 1, block.lastLine)
      .join('\n')
      .trim();

    if (block.todoArguments) {
      const todoComment = { ...comment, text: commentText, conditions: block.todoArguments };
      const links = block.todoArguments.map(({ key }) => key);

      // Only links: shared with every comment waiting on them, like the free-form ones.
      if (links.every(Boolean)) {
        const sorted = [...new Set(links)].sort();
        const key = sorted.length === 1 ? sorted[0] : `any:links:${hash(sorted.join('\n'))}`;
        add(key, sorted, sorted.length === 1 ? 'all' : 'any', todoComment);
      } else {
        add(conditionKey(file, block.text), [], null, todoComment);
      }
    } else if (block.keys.size > 0) {
      const linkedComment = { ...comment, text: commentText };
      const links = [...block.keys].sort();
      const { prerequisite, supportingLinks } = block;
      const key = links.length === 1 ? links[0] : `links:${hash(links.join('\n'))}`;
      const linkKey = prerequisite === 'all' ? key : `${prerequisite}:${key}`;
      const itemKey = supportingLinks ? conditionKey(file, block.text) : linkKey;
      add(itemKey, links, prerequisite, linkedComment);
    } else {
      add(conditionKey(file, block.text), [], null, { ...comment, text: block.text });
    }
  }

  return [...byKey.values()].map(({ key, links, prerequisite, comments }) => ({
    key,
    keyLine: keyLine(key),
    links,
    prerequisite,
    comments: comments.map((comment) => {
      const start = Math.max(0, comment.line - 1 - CONTEXT_LINES);
      const context = fileLines(comment.file)
        .slice(start, comment.line + CONTEXT_LINES)
        .join('\n');

      return { ...comment, context };
    }),
  }));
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

/**
 * The item's comments with their bracket arguments' states. Free-form comments are left to the agent;
 * bracket comments whose arguments are all unmet are dropped.
 */
function assessComments(item, linkNodes, today) {
  return item.comments.flatMap((comment) => {
    if (!comment.conditions) {
      return [{ ...comment, state: 'agent' }];
    }

    const conditions = comment.conditions.map((parsed) =>
      argumentState(parsed, { file: comment.file, linkNodes, today }),
    );
    const state = bracketState(conditions);

    return state === 'unmet' ? [] : [{ ...comment, conditions, state }];
  });
}

/**
 * `collector` when the collector read every comment's condition from its bracket and found it met;
 * a met link still has to be released and installed. `agent` when the agent has to judge it.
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
        if (item.prerequisite === 'assess') {
          links.push({ key, state: result.reason, url: node?.url, title: node?.title });
        }
        if (item.prerequisite === 'all') {
          break;
        }
        continue;
      }

      const { done, ...when } = result;
      links.push({ key, state: 'finished', url: node.url, title: node.title, ...when });
    }

    const eligible =
      item.prerequisite === 'assess' ||
      (item.prerequisite === 'any' ? links.length > 0 : !firstBlockedReason);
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
  const items = findItems(grep(), (file) => readFileSync(file, 'utf8'));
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
