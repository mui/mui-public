import { parseSync, traverse } from '@babel/core';
import {
  getErrorMinification,
  isSupportedErrorConstructor,
  readErrorMessage,
} from '@mui/internal-babel-plugin-minify-errors';
import { isInsideNodeEnvCheck, isLiteralEq, isProcessEnvNodeEnv } from './nodeEnvUtils.mjs';

/**
 * @param {import('eslint').Rule.Node} node
 */
function isInsideDevOnlyBranch(node) {
  return isInsideNodeEnvCheck(node, ({ test, consequent, alternate }, child) => {
    if (test.type !== 'BinaryExpression') {
      return false;
    }
    const isDevBranch =
      (child === consequent && test.operator === '!==') ||
      (child === alternate && test.operator === '===');
    return (
      isDevBranch &&
      ((isProcessEnvNodeEnv(test.left) && isLiteralEq(test.right, 'production')) ||
        (isLiteralEq(test.left, 'production') && isProcessEnvNodeEnv(test.right)))
    );
  });
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    fixable: 'code',
    docs: {
      description: 'Require minifiable production errors in published packages.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          detection: { enum: ['opt-in', 'opt-out'] },
          messagePrefix: { type: 'string' },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingMinifyComment:
        'Annotate with `throw /* minify-error */ new {{name}}(...)` so production builds replace the message with an error code. Then run `pnpm extract-error-codes`.',
      unminifiableMessage:
        'Use a string literal, a template literal, or a concatenation of those so Babel can minify the error message. Then run `pnpm extract-error-codes`.',
      missingPrefix:
        'Start the error message with "{{prefix}}" and run `pnpm extract-error-codes`.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    /** @type {{ detection?: 'opt-in' | 'opt-out', messagePrefix?: string }} */
    const options = context.options[0] ?? {};
    const { detection = 'opt-in', messagePrefix = 'MUI: ' } = options;
    /** @type {Map<number, ReturnType<typeof getErrorMinification>> | undefined} */
    let markedErrors;

    function getMarkedErrors() {
      if (markedErrors) {
        return markedErrors;
      }
      markedErrors = new Map();
      if (getErrorMinification(sourceCode.getAllComments(), 'opt-in') === 'unmarked') {
        return markedErrors;
      }

      // Babel can attach an adjacent comment to a parent expression instead of the constructor.
      const ast = parseSync(sourceCode.text, {
        configFile: false,
        babelrc: false,
        browserslistConfigFile: false,
        sourceType: 'unambiguous',
        parserOpts: {
          plugins: /\.[cm]?ts$/.test(context.filename) ? ['typescript'] : ['typescript', 'jsx'],
        },
      });
      if (ast) {
        const errors = markedErrors;
        traverse(ast, {
          noScope: true,
          NewExpression({ node }) {
            if (node.start != null && node.leadingComments) {
              errors.set(node.start, getErrorMinification(node.leadingComments, detection));
            }
          },
        });
      }
      return markedErrors;
    }

    return {
      NewExpression(node) {
        if (
          node.callee.type !== 'Identifier' ||
          !isSupportedErrorConstructor(node.callee.name) ||
          isInsideDevOnlyBranch(node)
        ) {
          return;
        }

        const mode =
          getMarkedErrors().get(sourceCode.getRange(node)[0]) ??
          getErrorMinification([], detection);
        if (mode === 'unmarked' && node.parent.type === 'ThrowStatement') {
          context.report({
            node,
            messageId: 'missingMinifyComment',
            data: { name: node.callee.name },
            fix: (fixer) => fixer.insertTextBefore(node, '/* minify-error */ '),
          });
        }
        const message = node.arguments[0];
        if (mode !== 'enabled' || !message) {
          return;
        }

        const extracted = readErrorMessage(message);
        if (!extracted) {
          context.report({ node, messageId: 'unminifiableMessage' });
        } else if (!extracted.leadingText.startsWith(messagePrefix)) {
          context.report({ node, messageId: 'missingPrefix', data: { prefix: messagePrefix } });
        }
      },
    };
  },
};

export default rule;
