/* eslint-disable no-console -- the summary belongs in the CI log. */
// Collects the code comments that wait on something now done: a linked GitHub issue or pull request
// that closed as completed, as a duplicate, or merged, or a removal condition the agent checks.
// Env: GH_TOKEN, GITHUB_REPOSITORY, WORKFLOW_ID, ISSUE_TITLE, MAX_PRS,
// MAX_OPEN_PRS, OUT_FILE.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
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
  /\b(?:once|when|after)\s+(?:we\s+)?enable\s+((?:@[\w-]+\/[\w-]+|\w+(?:[-.]\w+)+)(?:\s+(?:in|for|on)\s.*?(?=\s*(?:[,;:!?()]|\.(?:\s|$)|\/\/|\*\/|-->|$)))?)/i;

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

/** Links on the line that sit inside a comment, as `owner/repo#number` keys. */
function linksIn(text) {
  const keys = [];

  for (const match of text.matchAll(LINK)) {
    if (!inComment(text.slice(0, match.index))) {
      continue;
    }

    const [owner, repo, digits] = linkParts(match);
    const number = Number(digits);

    // An out-of-range GraphQL 32-bit Int would invalidate the entire batched query.
    if (number < 1 || number > GRAPHQL_MAX_INT) {
      continue;
    }

    keys.push(`${owner}/${repo.replace(/\.git$/, '')}#${number}`.toLowerCase());
  }

  return keys;
}

function findMarker(text) {
  return [...text.matchAll(MARKER)].find(
    ({ 1: upperOnly, index }) =>
      /(?:\/\/|\/\*|<!--|^\s*[*#]|\s#)\s*$/.test(text.slice(0, index)) &&
      (!upperOnly || upperOnly === upperOnly.toUpperCase()),
  );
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
  const marker = findMarker(text);
  const marked = marker && inComment(text.slice(0, marker.index));
  const unmarked = unmarkedCondition(text);

  if (!marked && !unmarked) {
    return null;
  }

  const parts = [withoutReference(marked ? text.slice(marker.index).trim() : unmarked)];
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

    if (block.keys.size > 0) {
      const linkedComment = {
        ...comment,
        text: lines
          .slice(line - 1, block.lastLine)
          .join('\n')
          .trim(),
      };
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

function selectCandidates({ items, linkNodes, openPullRequests, maxPrs, maxOpenPrs }) {
  const openKeys = new Set(openPullRequests.map(({ key }) => key));
  const prSlots = Math.max(0, Math.min(maxPrs, PR_LIMIT, maxOpenPrs - openPullRequests.length));
  const skipped = { open: 0, notPlanned: 0, unresolved: 0, inOpenPullRequest: 0 };
  const candidates = [];

  for (const item of items) {
    if (openKeys.has(item.key)) {
      skipped.inOpenPullRequest += 1;
      continue;
    }

    if (item.links.length === 0) {
      candidates.push({ kind: 'condition', ...item });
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
    candidates.push({ ...item, kind: 'link', links, closedAt });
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
  const linkKeys = [...new Set(items.flatMap((item) => item.links))];

  const output = selectCandidates({
    items,
    linkNodes: await resolveLinks(linkKeys),
    openPullRequests,
    maxPrs: Number(process.env.MAX_PRS),
    maxOpenPrs: Number(process.env.MAX_OPEN_PRS),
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
