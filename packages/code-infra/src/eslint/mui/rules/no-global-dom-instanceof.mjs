import {
  getTypeServices,
  memberName,
  globalName,
  isGlobalObject,
  constructorGuard,
} from './baseUiUtils.mjs';

/** @typedef {import('eslint').SourceCode} SourceCode */

/**
 * @param {SourceCode} sourceCode
 * @param {import('estree').Node} node
 */
function globalConstructorName(sourceCode, node) {
  if (node.type === 'MemberExpression' && isGlobalObject(sourceCode, node.object)) {
    return memberName(node);
  }
  return globalName(sourceCode, node);
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      constructor:
        'Use `@floating-ui/utils/dom` to check the value with {{guard}}. Global {{name}} is realm-specific.',
      window:
        'Use a window identity check with `ownerWindow(node)` from `@base-ui/utils/owner`. Global Window is realm-specific.',
    },
  },
  create(context) {
    const types = getTypeServices(context);
    return {
      BinaryExpression(node) {
        if (node.operator !== 'instanceof') {
          return;
        }
        const name = globalConstructorName(context.sourceCode, node.right);
        const guard = constructorGuard(name);
        if ((name !== 'Window' && !guard) || !types.isLibrarySymbol(types.getSymbol(node.right))) {
          return;
        }
        if (name === 'Window') {
          context.report({ node, messageId: 'window' });
        } else {
          context.report({ node, messageId: 'constructor', data: { guard, name } });
        }
      },
    };
  },
};

export default rule;
