/* eslint-disable no-console -- the summary belongs in the CI log. */
// Collects the code comments that wait on something now done: a linked GitHub issue or pull request
// that closed as completed, as a duplicate, or merged, or a removal condition the agent checks.
// Env: GH_TOKEN, GITHUB_REPOSITORY, BATCH_TITLE, LINK_TITLE, ISSUE_TITLE, MAX_LINK_PRS,
// MAX_OPEN_LINK_PRS, OUT_FILE.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const APP_AUTHOR = 'app/code-infra-auditor';
const GRAPHQL_URL = 'https://api.github.com/graphql';
const GRAPHQL_BATCH = 50;
const GRAPHQL_MAX_INT = 2_147_483_647;
const LINK_ERROR_TYPES = ['NOT_FOUND', 'FORBIDDEN'];
const CONTEXT_LINES = 3;
const HASH_LENGTH = 8;

/** The safe-outputs `create-pull-request` max, less the batch pull request. */
const LINK_PR_LIMIT = 9;

/**
 * Changelogs and release notes link issues as history, not as work left to do. Top-level dot-folders
 * and the gh-aw protected files that are no package manifest can't be changed by the safe outputs.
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
  '.*/**',
  '**/CODEOWNERS',
  '**/DESIGN.md',
  '**/README.md',
  '**/CONTRIBUTING.md',
  '**/SECURITY.md',
  '**/CODE_OF_CONDUCT.md',
  '**/CLAUDE.md',
  '**/AGENTS.md',
];

/** What precedes a comment's text on its line: the match only counts after one of these. */
const COMMENT_START = /(^\s*(\*|#|<!--|\{?\/\*)|\/\/|\/\*|<!--|\s#\s)/;

/** A URL's `//` doesn't start a comment: prose with two links would otherwise count. */
const URL_SCHEME = /\b[a-z][\w+.-]*:\/\//gi;

const LINK =
  /(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)|(?<![\w./@-])([\w.-]+)\/([\w.-]+)#(\d+)\b/g;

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

const PR_ITEM = /^\s*[-*] \[( |x|X)\].*`id: ([^@`\s]+)@([0-9a-f]+)`/gm;
const ITEM_ID = /`id: ([^@`\s]+)@([0-9a-f]+)`/g;
const LINK_ID = /`id: [^@`\s]+@([0-9a-f]+)`/;
const BLOCKED = /^## Blocked\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m;
const NOT_WORKAROUNDS = /^## Not workarounds\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m;

function inComment(textBefore) {
  return COMMENT_START.test(textBefore.replace(URL_SCHEME, ''));
}

function hash(texts) {
  const normalized = texts.map((text) => text.trim().replace(/\s+/g, ' ')).sort();

  return createHash('sha256').update(normalized.join('\n')).digest('hex').slice(0, HASH_LENGTH);
}

/** Links on the line that sit inside a comment, as `owner/repo#number` keys. */
function linksIn(text) {
  const keys = [];

  for (const match of text.matchAll(LINK)) {
    if (!inComment(text.slice(0, match.index))) {
      continue;
    }

    const [owner, repo, digits] = match[1] ? match.slice(1, 4) : match.slice(4, 7);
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
    ([, upperOnly]) => !upperOnly || upperOnly === upperOnly.toUpperCase(),
  );
}

function removalBlock(lines, line, text) {
  const marker = findMarker(text);
  const marked = marker && inComment(text.slice(0, marker.index));
  const unmarked = unmarkedCondition(text);

  if (!marked && !unmarked) {
    return null;
  }

  const parts = [marked ? text.slice(marker.index).trim() : unmarked];
  let next = line;

  for (; next < line - 1 + MAX_COMMENT_LINES && next < lines.length; next += 1) {
    const continuation = COMMENT_LINE.exec(lines[next]);

    if (!continuation || findMarker(lines[next]) || unmarkedCondition(lines[next])) {
      break;
    }

    parts.push(lines[next].slice(continuation[0].length).trim());
  }

  const block = parts.join(' ');

  if (marked && MARKED_CONDITION.test(block)) {
    return { text: block, lastLine: next };
  }

  return unmarked ? { text: unmarked, lastLine: next } : null;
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

  const add = (key, comment) => {
    if (!byKey.has(key)) {
      byKey.set(key, []);
    }

    byKey.get(key).push(comment);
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
    const keys = new Set(linksIn(text));

    if (block) {
      for (const continuation of lines.slice(line, block.lastLine)) {
        linksIn(continuation).forEach((key) => keys.add(key));
      }
    }

    if (keys.size > 0) {
      if (block) {
        coveredUntil.set(file, block.lastLine);
      }

      const linkedComment =
        block && block.lastLine > line
          ? {
              ...comment,
              text: lines
                .slice(line - 1, block.lastLine)
                .join('\n')
                .trim(),
            }
          : comment;
      keys.forEach((key) => add(key, linkedComment));
      continue;
    }

    if (block) {
      coveredUntil.set(file, block.lastLine);
      add(`condition:${hash([block.text])}`, { ...comment, text: block.text });
    }
  }

  return [...byKey].map(([key, comments]) => ({
    key,
    hash: hash(comments.map((comment) => comment.text)),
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

function batchPullRequests(prs, batchTitle) {
  return prs
    .filter((pr) => pr.title.endsWith(batchTitle))
    .map((pr) => ({
      number: pr.number,
      state: pr.state,
      url: pr.url,
      branch: pr.headRefName,
      body: pr.body ?? '',
      items: [...(pr.body ?? '').matchAll(PR_ITEM)].map(([, mark, key, itemHash]) => ({
        key,
        hash: itemHash,
        checked: mark !== ' ',
      })),
    }));
}

/** One pull request per link, titled `… <linkTitle><owner/repo#number>`. */
function linkPullRequests(prs, linkTitle) {
  return prs.flatMap((pr) => {
    const at = pr.title.indexOf(linkTitle);

    if (at === -1) {
      return [];
    }

    const key = pr.title
      .slice(at + linkTitle.length)
      .trim()
      .toLowerCase();

    const [, itemHash] = LINK_ID.exec(pr.body ?? '') ?? [];

    return [{ number: pr.number, state: pr.state, url: pr.url, key, hash: itemHash }];
  });
}

/**
 * The agent's input: the items to work on, longest-finished first, and the state of this
 * workflow's pull requests and issue.
 * @param {object} input
 * @param {ReturnType<typeof findItems>} input.items
 * @param {Map<string, object | null>} input.linkNodes GraphQL issue or pull request per link key.
 * @param {object[]} input.pullRequests This workflow's pull requests, any state.
 * @param {object[]} input.issues This workflow's issues, newest first, from `gh issue list`.
 * @param {{ batch: string, link: string, issue: string }} input.titles
 * @param {number} input.maxLinkPrs
 * @param {number} input.maxOpenLinkPrs
 */
function selectCandidates({
  items,
  linkNodes,
  pullRequests,
  issues,
  titles,
  maxLinkPrs,
  maxOpenLinkPrs,
}) {
  const batches = batchPullRequests(pullRequests, titles.batch);
  const linkPrs = linkPullRequests(pullRequests, titles.link);

  const openPullRequest = batches.find((pr) => pr.state === 'OPEN') ?? null;
  const openLinkPullRequests = linkPrs.filter((pr) => pr.state === 'OPEN');

  const inOpenPullRequest = new Set([
    ...(openPullRequest?.items.map((item) => item.key) ?? []),
    ...openLinkPullRequests.map((pr) => pr.key),
  ]);

  /** Unchecked batch items, and every item of a pull request closed without merging. */
  const declined = new Set([
    ...batches.flatMap((pr) =>
      pr.items
        .filter((item) => !item.checked || pr.state === 'CLOSED')
        .map((item) => `${item.key}@${item.hash}`),
    ),
    ...linkPrs.filter((pr) => pr.state === 'CLOSED').map((pr) => `${pr.key}@${pr.hash}`),
  ]);

  const openSlots = maxOpenLinkPrs - openLinkPullRequests.length;
  const linkSlots = Math.max(0, Math.min(maxLinkPrs, LINK_PR_LIMIT, openSlots));

  const issue = issues.find((candidate) => candidate.title.endsWith(titles.issue)) ?? null;
  const notWorkaroundsSection = NOT_WORKAROUNDS.exec(issue?.body ?? '')?.[1] ?? '';
  const notWorkarounds = new Set(
    [...notWorkaroundsSection.matchAll(ITEM_ID)].map(([, key, itemHash]) => `${key}@${itemHash}`),
  );

  const skipped = {
    open: 0,
    notPlanned: 0,
    unresolved: 0,
    declined: 0,
    inOpenPullRequest: 0,
    notWorkaround: 0,
  };

  const candidates = [];

  for (const item of items) {
    if (inOpenPullRequest.has(item.key)) {
      skipped.inOpenPullRequest += 1;
      continue;
    }

    if (declined.has(`${item.key}@${item.hash}`)) {
      skipped.declined += 1;
      continue;
    }

    if (notWorkarounds.has(`${item.key}@${item.hash}`)) {
      skipped.notWorkaround += 1;
      continue;
    }

    if (item.key.startsWith('condition:')) {
      candidates.push({ kind: 'condition', ...item });
      continue;
    }

    const node = linkNodes.get(item.key) ?? null;
    const result = status(node);

    if (!result.done) {
      skipped[result.reason] += 1;
      continue;
    }

    const { done, ...when } = result;
    candidates.push({ kind: 'link', ...item, url: node.url, title: node.title, ...when });
  }

  // Longest-finished first; conditions, which have no date, last.
  candidates.sort((a, b) => (a.closedAt ?? '9999').localeCompare(b.closedAt ?? '9999'));

  const candidateIds = new Set(candidates.map(({ key, hash: itemHash }) => `${key}@${itemHash}`));
  const blockedSection = BLOCKED.exec(issue?.body ?? '')?.[1] ?? '';
  const previousBlocked = blockedSection
    .split('\n')
    .filter((line) =>
      [...line.matchAll(ITEM_ID)].some(([, key, itemHash]) =>
        candidateIds.has(`${key}@${itemHash}`),
      ),
    );

  return {
    linkSlots,
    previousBlocked,
    openLinkPullRequests: openLinkPullRequests.map(({ number, url, key }) => ({
      number,
      url,
      key,
    })),
    openPullRequest,
    trackingIssue: issue && {
      number: issue.number,
      state: issue.state,
      url: issue.url,
      body: issue.body,
    },
    skipped,
    candidates,
  };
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
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    throw new Error(`GraphQL: HTTP ${response.status} ${await response.text()}`);
  }

  const { data, errors = [] } = await response.json();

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

function readPullRequests(repo, batchTitle, linkTitle) {
  const bot = `${APP_AUTHOR.slice('app/'.length)}[bot]`;
  const pages = ghOutput([
    'api',
    '--paginate',
    `repos/${repo}/pulls?state=all&per_page=100`,
    '--jq',
    `[.[] | select(.user.login == ${JSON.stringify(bot)} and
      ((.title | endswith(${JSON.stringify(batchTitle)})) or
       (.title | contains(${JSON.stringify(linkTitle)})))) |
      {number, title, body, url: .html_url, headRefName: .head.ref,
       state: (if .merged_at then "MERGED" else (.state | ascii_upcase) end)}]`,
  ]);

  return pages
    .trim()
    .split('\n')
    .filter(Boolean)
    .flatMap((page) => JSON.parse(page));
}

async function main() {
  const titles = {
    batch: process.env.BATCH_TITLE,
    link: process.env.LINK_TITLE,
    issue: process.env.ISSUE_TITLE,
  };
  const pullRequests = readPullRequests(process.env.GITHUB_REPOSITORY, titles.batch, titles.link);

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
    `in:title "${process.env.ISSUE_TITLE}" sort:created-desc`,
    '--limit',
    '10',
    '--json',
    'number,state,title,url,body',
  ]);

  const items = findItems(grep(), (file) => readFileSync(file, 'utf8'));
  const linkKeys = items.map((item) => item.key).filter((key) => !key.startsWith('condition:'));

  const output = selectCandidates({
    items,
    linkNodes: await resolveLinks(linkKeys),
    pullRequests,
    issues,
    titles,
    maxLinkPrs: Number(process.env.MAX_LINK_PRS),
    maxOpenLinkPrs: Number(process.env.MAX_OPEN_LINK_PRS),
  });

  writeFileSync(process.env.OUT_FILE, `${JSON.stringify(output, null, 2)}\n`);

  const { candidates, skipped, openPullRequest, openLinkPullRequests, linkSlots } = output;
  const links = candidates.filter((item) => item.kind === 'link').length;

  console.log(`Candidates: ${links} finished links, ${candidates.length - links} conditions`);

  console.log(`Skipped: ${JSON.stringify(skipped)}`);

  console.log(
    `Open batch pull request: ${openPullRequest ? `#${openPullRequest.number}` : 'none'}`,
  );

  console.log(`Open link pull requests: ${openLinkPullRequests.length}, new allowed: ${linkSlots}`);
}

await main();
