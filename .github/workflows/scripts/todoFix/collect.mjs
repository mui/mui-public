/* eslint-disable no-console -- the summary belongs in the CI log. */
// Collects the code comments that wait on something now done: a linked GitHub issue or pull request
// that closed as completed, as a duplicate, or merged, or a removal condition the agent checks.
// Env: GH_TOKEN, GITHUB_REPOSITORY, BATCH_TITLE, LINK_TITLE, ISSUE_TITLE, MAX_LINK_PRS,
// MAX_OPEN_LINK_PRS, OUT_FILE.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { EXCLUDES, GREP_PATTERN, findItems, selectCandidates } from './items.mjs';

const APP_AUTHOR = 'app/code-infra-auditor';
const GRAPHQL_URL = 'https://api.github.com/graphql';
const GRAPHQL_BATCH = 50;
const PR_LIST_LIMIT = 1000;

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function gh(args) {
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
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

  // A renamed, deleted or private repository fails its own alias only. Anything else, such as a
  // rate limit or timeout with 200 status, would otherwise read as every link still open.
  const fatal = errors.filter((error) => error.type !== 'NOT_FOUND');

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

const pullRequests = gh([
  'pr',
  'list',
  '--repo',
  process.env.GITHUB_REPOSITORY,
  '--state',
  'all',
  '--author',
  APP_AUTHOR,
  '--limit',
  String(PR_LIST_LIMIT),
  '--json',
  'number,state,title,url,headRefName,body',
]);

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
  titles: {
    batch: process.env.BATCH_TITLE,
    link: process.env.LINK_TITLE,
    issue: process.env.ISSUE_TITLE,
  },
  maxLinkPrs: Number(process.env.MAX_LINK_PRS),
  maxOpenLinkPrs: Number(process.env.MAX_OPEN_LINK_PRS),
});

writeFileSync(process.env.OUT_FILE, `${JSON.stringify(output, null, 2)}\n`);

const { candidates, skipped, openPullRequest, openLinkPullRequests, linkSlots } = output;
const links = candidates.filter((item) => item.kind === 'link').length;

console.log(`Candidates: ${links} finished links, ${candidates.length - links} conditions`);

console.log(`Skipped: ${JSON.stringify(skipped)}`);

console.log(`Open batch pull request: ${openPullRequest ? `#${openPullRequest.number}` : 'none'}`);

console.log(`Open link pull requests: ${openLinkPullRequests.length}, new allowed: ${linkSlots}`);
