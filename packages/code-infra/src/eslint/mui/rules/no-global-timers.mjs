import { getTypeServices, globalTimerUtility } from './baseUiUtils.mjs';

/** @typedef {import('estree').MemberExpression} MemberExpression */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { timer: 'Use `{{utility}}` from `@base-ui/utils/{{utility}}`.' },
  },
  create(context) {
    const { sourceCode } = context;
    const types = getTypeServices(context);

    /** @param {import('estree').Identifier | MemberExpression} node */
    function check(node) {
      const utility = globalTimerUtility(sourceCode, node, types);
      if (utility) {
        context.report({ node, messageId: 'timer', data: { utility } });
      }
    }

    return { Identifier: check, MemberExpression: check };
  },
};

export default rule;
