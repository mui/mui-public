/**
 * The syntax of `TODO [<condition>]: <what to do>` comments, and the recognition of free-form ones
 * whose condition is certain enough to be added automatically. The link and reference patterns
 * follow the workaround collector in `.github/workflows/scripts/todoFix/collect.mjs`.
 */

/**
 * Uppercase markers always count. In another casing the words are often prose ("Hack to align the
 * grid"), so they need `@` or the punctuation of a marker.
 */
const MARKER =
  /^[\s*]*(@?(?:TODO|FIXME|XXX|HACK)|@(?:todo|fixme)|(?:[Tt]odo|[Ff]ixme|xxx|[Hh]ack)(?=:| ?\[|\())(?![\w'’-])/;

/** `(alice)` or `@alice`, but not the scope of a package name like `@mui/material`. */
const AUTHOR = /^(?:\s*\([^()[\]]*\)|\s+@[\w-]+(?![\w/-]))/;

const PACKAGE_NAME = String.raw`(?:@[\w.~-]+/[\w.~-]+|[\w.~][\w.~-]+)`;
const SEMVER = String.raw`\d+(?:\.\d+){0,2}(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?`;

/** The forms that `unicorn/expiring-todo-comments` parses. It silently ignores any other text. */
const VERSION_CONDITION = new RegExp(
  `^(?:(?:engine:node|(?:peer:)?${PACKAGE_NAME})@)?>=?${SEMVER}$`,
  'i',
);
const DEPENDENCY_CONDITION = new RegExp(`^[+-]${PACKAGE_NAME}$`);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISSUE_LINK =
  /^(?:(?:[\w.-]+\/[\w.-]+)?#[1-9]\d*|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/[1-9]\d*)$/;
const MANUAL_CONDITION = /^when:\s+(\S.*)$/;

/**
 * @typedef {Object} TodoMarker
 * @property {string} name - The marker as written, for example `@todo`.
 * @property {number} start - Where the marker starts in the line.
 * @property {number} end - Where the marker ends in the line.
 * @property {number} headEnd - Where the marker and its optional author end in the line.
 */

/**
 * @param {string} line - A line of a comment, without the comment delimiters.
 * @returns {TodoMarker | null}
 */
export function findTodoMarker(line) {
  const match = MARKER.exec(line);
  if (!match) {
    return null;
  }
  const name = match[1];
  const end = match[0].length;
  const author = AUTHOR.exec(line.slice(end))?.[0] ?? '';
  return { name, start: end - name.length, end, headEnd: end + author.length };
}

/** @param {string} text */
function isDate(text) {
  if (!DATE.test(text)) {
    return false;
  }
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** @param {string} text */
function isAutomaticCondition(text) {
  return (
    VERSION_CONDITION.test(text) ||
    DEPENDENCY_CONDITION.test(text) ||
    isDate(text) ||
    text.split(' & ').every((link) => ISSUE_LINK.test(link))
  );
}

/**
 * @param {string} conditions - The text between the brackets.
 * @returns {string | null} The first alternative that isn't a valid condition.
 */
function findMalformedCondition(conditions) {
  let afterManual = false;
  for (const condition of conditions.split(',').map((part) => part.trim())) {
    const manual = MANUAL_CONDITION.exec(condition);
    if (manual && !isAutomaticCondition(manual[1])) {
      afterManual = true;
    } else if (!isAutomaticCondition(condition) && !(afterManual && condition && !manual)) {
      // Text that follows a `when:` condition is the rest of its sentence.
      return condition;
    }
  }
  return null;
}

/**
 * @param {string} line
 * @param {TodoMarker} marker
 * @returns {{ status: 'valid' | 'missing' | 'empty' } | { status: 'malformed', condition: string }}
 */
export function checkTodoCondition(line, marker) {
  const text = line.slice(marker.headEnd).trim();
  if (!text.startsWith('[')) {
    return { status: 'missing' };
  }
  const match = /^\[([^\]]*)\](:?)/.exec(text);
  if (!match) {
    return { status: 'malformed', condition: text };
  }
  const [brackets, conditions, colon] = match;
  if (!conditions.trim()) {
    return { status: 'empty' };
  }
  const malformed = findMalformedCondition(conditions);
  if (malformed !== null) {
    return { status: 'malformed', condition: malformed || conditions };
  }
  return colon ? { status: 'valid' } : { status: 'malformed', condition: brackets };
}

/** A bare `#123` is this repository's, as on GitHub. */
const LINK =
  /(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/([1-9]\d*)\b|(?<![\w./@-])([\w.-]+)\/([\w.-]+)#([1-9]\d*)\b|(?<![\w./&#-])#([1-9]\d*)\b/g;

/** Stands for a link in text, so that its dots and slashes don't end sentences or words. */
const LINK_TOKEN = '\uE000';

/** A reference within its sentence, up to its closing parenthesis. */
const INLINE_REFERENCE =
  /\b(?:see\s|(?:background|context|reference|more (?:info(?:rmation)?|details)):)[^)]*/gi;

const WAIT = String.raw`\b(?:when|after|once|until|as soon as)\b`;
const ACTION =
  /^(?:remove|drop|delete|revert|clean ?up|get rid of|re-?enable|enable|uncomment|restore|replace|undo|unpin|bump|upgrade|switch|migrate|simplify)\b/i;

const LINK_GROUP = `${LINK_TOKEN}(?:,?\\s+(?:and|or)\\s+${LINK_TOKEN})*`;
const LINK_LEAD = String.raw`(?:(?:the|an?|this|both|either|upstream|issues?|prs?|pull requests?|fix(?:es)?|bugs?|changes?|in|for|of|from)\s+)*`;
const FINISHED = String.raw`(?:fixed|resolved|solved|addressed|closed|merged|landed|released|shipped|published|implemented|completed?|finished|done|available)`;

/**
 * Says that the links are finished. A past tense is left out: "this broke after #17 landed" tells
 * what happened, not what to wait for.
 */
const FINISHES = String.raw`\s+(?:(?:(?:is|are|gets?|has|have|been|both|all)\s+)+${FINISHED}(?:\s+and\s+${FINISHED})*|lands?|ships?|merges?|closes?)`;

/**
 * The wait must end with the links. Anything that could add to the condition, like "and Node 24 is
 * required", leaves the comment alone.
 */
const WAIT_END = String.raw`(?=\s*$|[.;:!?)](?:\s|$)|\s+\((?!(?:and|or|when|once|if)\b)|\s+(?:--?|–|—)\s|\n)`;

/** "Once #17 is fixed, remove this". After a wait in mid-sentence the comma could start a list. */
const LEADING_WAIT_END = String.raw`(?=,\s+(?!(?:and|or|but|when|once|if)\b))`;

const AWAITED_LINKS = new RegExp(
  String.raw`(?<!\b(?:and|or|even)\s+)(?:${WAIT}\s+${LINK_LEAD}(${LINK_GROUP})${FINISHES}|\b(?:once|until)\s+${LINK_LEAD}(${LINK_GROUP}))(?:${WAIT_END}|(?<=^\s*${WAIT}[^,]*)${LEADING_WAIT_END})`,
  'i',
);

/**
 * @param {string} text - What the comment says, over all its lines.
 * @returns {string | null}
 */
function findLinkCondition(text) {
  /** @type {string[]} */
  const links = [];
  const sentences = text
    // A line that starts in lowercase continues the sentence. Any other line break ends it.
    .replace(/\n(?=[a-z])/g, ' ')
    .replace(LINK, (match, urlOwner, urlRepo, urlNumber, owner, repo, number) => {
      if (urlOwner) {
        links.push(`${urlOwner}/${urlRepo.replace(/\.git$/, '')}#${urlNumber}`);
      } else {
        links.push(owner ? `${owner}/${repo}#${number}` : match);
      }
      return LINK_TOKEN;
    })
    .split(/(?<=[.!?])\s+/);

  /** @type {string[]} */
  const awaited = [];
  let connector = '';
  let linkIndex = 0;

  for (const sentence of sentences) {
    const firstLink = linkIndex;
    linkIndex += sentence.split(LINK_TOKEN).length - 1;

    // Blanked out rather than removed, to keep the positions of the links.
    const statement = sentence.replace(INLINE_REFERENCE, (reference) =>
      reference.replaceAll(LINK_TOKEN, ' '),
    );
    const linkCount = statement.split(LINK_TOKEN).length - 1;
    if (linkCount === 0) {
      continue;
    }

    const match = AWAITED_LINKS.exec(statement);
    const group = match?.[1] ?? match?.[2];
    const isOnlyWait = statement.match(new RegExp(WAIT, 'gi'))?.length === 1;
    if (!match || !group || !isOnlyWait || awaited.length > 0) {
      return null;
    }
    if (group.split(LINK_TOKEN).length - 1 !== linkCount) {
      return null;
    }

    const connectors = new Set(group.toLowerCase().match(/\b(?:and|or)\b/g));
    if (connectors.size > 1) {
      return null;
    }
    connector = connectors.has('or') ? ', ' : ' & ';
    const start = firstLink + sentence.slice(0, match.index).split(LINK_TOKEN).length - 1;
    awaited.push(...links.slice(start, start + linkCount));
  }

  return awaited.length > 0 ? awaited.join(connector) : null;
}

const TODO_VERSION = String.raw`v(\d+(?:\.\d+){0,2})`;
const VERSION_AUTHOR = new RegExp(String.raw`^\(${TODO_VERSION}\)(?:\s*:)?(?=\s|$)`);
const DELIMITED_VERSION = new RegExp(String.raw`^\s*:?\s*${TODO_VERSION}(?::|\s+-)(?=\s|$)`);
const UNDELIMITED_VERSION = new RegExp(String.raw`^\s*:?\s*${TODO_VERSION}(?=\s)`);

/**
 * @param {string} text - The line after the marker.
 * @returns {{ version: string, length: number } | null}
 */
function findVersion(text) {
  const match = VERSION_AUTHOR.exec(text) ?? DELIMITED_VERSION.exec(text);
  if (match) {
    return { version: match[1], length: match[0].length };
  }
  const undelimited = UNDELIMITED_VERSION.exec(text);
  if (!undelimited) {
    return null;
  }
  const rest = text.slice(undelimited[0].length).trim();
  // "v5 deprecate, v6 remove" has two conditions.
  return ACTION.test(rest) && !/\bv\d/.test(rest)
    ? { version: undelimited[1], length: undelimited[0].length }
    : null;
}

/**
 * Finds the condition that a free-form TODO already states, when there is no doubt about it.
 * @param {string} line
 * @param {TodoMarker} marker
 * @param {string[]} continuation - The lines of the comment that belong to the same TODO.
 * @param {(major: number) => boolean} isPlausibleMajor - Whether the version of the package can be
 *   what a TODO for this major is about.
 * @returns {{ condition: string, start: number, end: number } | null} The condition, and the range
 *   of the line it replaces.
 */
export function inferTodoCondition(line, marker, continuation, isPlausibleMajor) {
  const afterMarker = line.slice(marker.end);
  const version = findVersion(afterMarker);
  const text = [line.slice(marker.headEnd), ...continuation]
    .map((part) => part.replace(/^[\s*]+/, '').trimEnd())
    .join('\n');

  if (version) {
    const statement = text.replace(INLINE_REFERENCE, '');
    const alsoAwaitsLink = new RegExp(WAIT, 'i').test(statement) && statement.search(LINK) !== -1;
    if (alsoAwaitsLink || !isPlausibleMajor(Number.parseInt(version.version, 10))) {
      return null;
    }
    return {
      condition: `>=${version.version}`,
      start: marker.end,
      end: marker.end + version.length,
    };
  }

  const separator = /^(?:\s*:|(?=\s|$))/.exec(line.slice(marker.headEnd));
  const condition = separator && findLinkCondition(text.replace(/^:\s*/, ''));
  return condition
    ? { condition, start: marker.headEnd, end: marker.headEnd + separator[0].length }
    : null;
}
