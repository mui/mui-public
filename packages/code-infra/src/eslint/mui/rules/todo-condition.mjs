import * as path from 'node:path';
import readPkgUpModule from 'eslint-module-utils/readPkgUp';
import semver from 'semver';
import { checkTodoCondition, findTodoMarker, inferTodoCondition } from './todoCommentUtils.mjs';

/**
 * @type {typeof import('eslint-module-utils/readPkgUp').default}
 */
const readPkgUp = /** @type {any} */ (readPkgUpModule).default || readPkgUpModule;

/**
 * @typedef {Object} CommentLine
 * @property {string} text
 * @property {number} index - Where the line starts in the file.
 */

/**
 * Splits the comments of a file into the blocks of lines that read as one text. Line comments on
 * consecutive lines are one block.
 * @param {import('eslint').SourceCode} sourceCode
 * @returns {CommentLine[][]}
 */
function getCommentBlocks(sourceCode) {
  // Missing from ESLint's type of the JavaScript `SourceCode`.
  const { directives } =
    /** @type {{ getDisableDirectives(): { directives: { node: unknown }[] } }} */ (
      /** @type {unknown} */ (sourceCode)
    ).getDisableDirectives();
  const directiveComments = new Set(directives.map((directive) => directive.node));
  /** @type {CommentLine[][]} */
  const blocks = [];
  let nextLine = -1;

  for (const comment of sourceCode.getAllComments()) {
    if (directiveComments.has(comment) || !comment.range || !comment.loc) {
      nextLine = -1;
      continue;
    }

    let index = comment.range[0] + 2;
    const lines = comment.value.split('\n').map((text) => {
      const line = { text, index };
      index += text.length + 1;
      return line;
    });

    const { line: startLine, column } = comment.loc.start;
    const isWholeLine = !sourceCode.lines[startLine - 1].slice(0, column).trim();
    if (comment.type === 'Line' && isWholeLine && startLine === nextLine) {
      blocks[blocks.length - 1].push(...lines);
    } else {
      blocks.push(lines);
    }
    nextLine = comment.type === 'Line' ? startLine + 1 : -1;
  }

  return blocks;
}

/**
 * @param {CommentLine[]} block
 * @param {number} position - The position of the TODO's first line in the block.
 * @returns {string[]} The other lines of its paragraph.
 */
function getContinuation(block, position) {
  const following = block.slice(position + 1).map((line) => line.text);
  const end = following.findIndex((text) => !/[^\s*]/.test(text) || findTodoMarker(text));
  return end === -1 ? following : following.slice(0, end);
}

/**
 * A TODO for v9 can't be about a package at 1.x, whose version has its own meaning.
 * @param {string} filename
 * @param {number} major
 */
function isPlausibleMajor(filename, major) {
  const { pkg } = /** @type {{ pkg?: { version?: unknown } }} */ (
    readPkgUp({ cwd: path.dirname(filename) })
  );
  const version = typeof pkg?.version === 'string' ? semver.parse(pkg.version) : null;
  return version !== null && major <= version.major + 1;
}

/**
 * @type {import('eslint').Rule.RuleModule}
 */
const rule = {
  meta: {
    docs: {
      description: 'Require TODO comments to state when they can be resolved.',
    },
    messages: {
      missing:
        'State when this can be resolved: `{{marker}} [<condition>]: <what to do>`. A condition is a version like `next@>=16`, an issue link like `acme/lib#17`, or `when: <anything else checkable>`.',
      empty:
        'The condition is empty. Use a version like `next@>=16`, an issue link like `acme/lib#17`, or `when: <anything else checkable>`.',
      malformed:
        '`{{condition}}` is not a valid condition, so nothing would check it. Write `{{marker}} [<condition>]: <what to do>` on one line, with a version like `next@>=16`, an issue link like `acme/lib#17`, or `when: <anything else checkable>`.',
    },
    fixable: 'code',
    type: 'suggestion',
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;

    /**
     * @param {CommentLine[]} block
     * @param {number} position
     */
    function checkLine(block, position) {
      const { text, index } = block[position];
      const marker = findTodoMarker(text);
      if (!marker) {
        return;
      }
      const result = checkTodoCondition(text, marker);
      if (result.status === 'valid') {
        return;
      }

      const inferred =
        result.status === 'missing'
          ? inferTodoCondition(text, marker, getContinuation(block, position), (major) =>
              isPlausibleMajor(context.filename, major),
            )
          : null;

      context.report({
        loc: {
          start: sourceCode.getLocFromIndex(index + marker.start),
          end: sourceCode.getLocFromIndex(index + marker.end),
        },
        messageId: result.status,
        data: {
          marker: marker.name,
          condition: result.status === 'malformed' ? result.condition : '',
        },
        fix: inferred
          ? (fixer) =>
              fixer.replaceTextRange(
                [index + inferred.start, index + inferred.end],
                ` [${inferred.condition}]:`,
              )
          : null,
      });
    }

    return {
      Program() {
        for (const block of getCommentBlocks(sourceCode)) {
          block.forEach((_, position) => checkLine(block, position));
        }
      },
    };
  },
};

export default rule;
