/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('eslint').Rule.Node} node
 * @param {string} name
 */
function isGlobal(context, node, name) {
  /** @type {import('eslint').Scope.Scope | null} */
  let scope = context.sourceCode.getScope(node);

  while (scope) {
    const variable = scope.set.get(name);

    if (variable) {
      return variable.defs.length === 0;
    }

    scope = scope.upper;
  }

  return true;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('eslint').Rule.Node} node
 */
function isAmbient(context, node) {
  return context.sourceCode
    .getAncestors(node)
    .some((ancestor) => String(ancestor.type) === 'TSModuleDeclaration');
}

/** @type {import('eslint').Rule.RuleModule} */
export const esm = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { esm: 'Use ESM import/export syntax instead of CommonJS.' },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          isGlobal(context, node, 'require')
        ) {
          context.report({ node, messageId: 'esm' });
        }
      },
      MemberExpression(node) {
        if (node.object.type !== 'Identifier') {
          return;
        }

        const { name } = node.object;
        let property;

        if (node.property.type === 'Literal') {
          property = node.property.value;
        } else if (node.property.type === 'Identifier') {
          property = node.property.name;
        }

        if (
          (name === 'exports' || (name === 'module' && property === 'exports')) &&
          isGlobal(context, node, name)
        ) {
          context.report({ node, messageId: 'esm' });
        }
      },
      /** @param {import('eslint').Rule.Node} node */
      "TSImportEqualsDeclaration[moduleReference.type='TSExternalModuleReference']"(node) {
        if (isAmbient(context, node)) {
          return;
        }

        context.report({ node, messageId: 'esm' });
      },
      /** @param {import('eslint').Rule.Node} node */
      TSExportAssignment(node) {
        if (isAmbient(context, node)) {
          return;
        }

        context.report({ node, messageId: 'esm' });
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
export const namedExports = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { named: 'Use a named export instead of a default export.' },
  },
  create(context) {
    /** @param {import('eslint').Rule.Node} node */
    function check(node) {
      if (isAmbient(context, node)) {
        return;
      }

      context.report({ node, messageId: 'named' });
    }

    return {
      ExportDefaultDeclaration: check,
      ExportSpecifier(node) {
        const name = node.exported.type === 'Identifier' ? node.exported.name : node.exported.value;

        if (name === 'default') {
          check(node);
        }
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
export const jsdocTypes = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      types:
        'Use TypeScript types; keep JSDoc @param tags for descriptions and replace @typedef with a type declaration.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (
            comment.loc &&
            comment.type === 'Block' &&
            comment.value.startsWith('*') &&
            /(?:^|\n)\s*\*?\s*@(?:typedef\b|param\s*\{)/.test(comment.value)
          ) {
            context.report({ loc: comment.loc, messageId: 'types' });
          }
        }
      },
    };
  },
};

export default { rules: { esm, 'named-exports': namedExports, 'jsdoc-types': jsdocTypes } };
