import {
  getTypeServices,
  memberName,
  isNativeDomMember,
  globalName,
  globalTimerUtility,
  constructorGuard,
} from './baseUiUtils.mjs';

/** @typedef {import('estree').MemberExpression} MemberExpression */

/**
 * @param {import('eslint').Rule.Node} parent
 * @param {MemberExpression} member
 * @param {string} name
 * @param {ReturnType<typeof getTypeServices>} types
 */
function isInstanceofConstructor(parent, member, name, types) {
  return (
    parent.type === 'BinaryExpression' &&
    parent.operator === 'instanceof' &&
    parent.right === member &&
    (name === 'Window' || Boolean(constructorGuard(name))) &&
    types.isLibrarySymbol(types.getSymbol(member))
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      realm:
        'Use `{{utility}}(node)` from `@base-ui/utils/owner`. The global can select the wrong realm inside an iframe.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const types = getTypeServices(context);
    /** @param {import('eslint').Rule.Node & (import('estree').Identifier | MemberExpression)} node */
    function check(node) {
      const global =
        node.type === 'Identifier'
          ? globalName(sourceCode, node)
          : globalName(sourceCode, node.object) === 'globalThis' && memberName(node);
      const realm = global === 'self' ? 'window' : global;
      const { parent } = node;
      if (
        (realm !== 'window' && realm !== 'document') ||
        (parent.type === 'UnaryExpression' && parent.operator === 'typeof') ||
        types.isTypeQuery(node) ||
        !types.isLibrarySymbol(types.getSymbol(node)) ||
        (global === 'self' && !isNativeDomMember(types, node, 'document', 'Window'))
      ) {
        return;
      }

      // The narrower rules own these accesses so one native API produces one diagnostic.
      if (parent.type === 'MemberExpression' && parent.object === node) {
        const name = memberName(parent);
        if (
          realm === 'window' &&
          (globalTimerUtility(sourceCode, parent, types) ||
            (name && isInstanceofConstructor(parent.parent, parent, name, types)))
        ) {
          return;
        }
        const documentAccess = realm === 'window' && name === 'document' ? parent.parent : parent;
        const receiver = documentAccess === parent ? node : parent;
        if (
          documentAccess.type === 'MemberExpression' &&
          documentAccess.object === receiver &&
          ((memberName(documentAccess) === 'activeElement' &&
            isNativeDomMember(types, receiver, 'activeElement', 'DocumentOrShadowRoot')) ||
            (memberName(documentAccess) === 'contains' &&
              documentAccess.parent.type === 'CallExpression' &&
              documentAccess.parent.callee === documentAccess &&
              isNativeDomMember(types, receiver, 'contains', 'Node')))
        ) {
          return;
        }
      }

      context.report({
        node,
        messageId: 'realm',
        data: { utility: realm === 'document' ? 'ownerDocument' : 'ownerWindow' },
      });
    }

    return { Identifier: check, MemberExpression: check };
  },
};

export default rule;
