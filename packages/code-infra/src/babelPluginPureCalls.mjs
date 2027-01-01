const PURE_COMMENT = '#__PURE__';
const PURE_ANNOTATION = /[#@]__PURE__/;

/**
 * @typedef {Object} Options
 * @property {Record<string, string[]>} callees - Names of the exports whose calls are pure, by the
 *   module specifier they are imported from.
 */

/**
 * Marks the calls of listed functions as pure, so bundlers can drop the ones whose result is never
 * used. Only list functions that have no side effects when they're called.
 *
 * It finds the functions by their named imports. Calls through a namespace import or a re-export
 * from an unlisted module aren't marked.
 *
 * @param {import('@babel/core').PluginAPI} api
 * @param {object} options - See `Options`
 * @returns {import('@babel/core').PluginObject}
 */
export default function babelPluginPureCalls({ types: t }, options) {
  const { callees } = /** @type {Options} */ (options);
  return {
    name: 'pure-calls',
    visitor: {
      ImportDeclaration(path) {
        const source = path.node.source.value;
        if (!Object.hasOwn(callees, source)) {
          return;
        }
        for (const specifier of path.node.specifiers) {
          if (!t.isImportSpecifier(specifier)) {
            continue;
          }
          const { imported, local } = specifier;
          const name = t.isIdentifier(imported) ? imported.name : imported.value;
          if (!callees[source].includes(name)) {
            continue;
          }
          for (const reference of path.scope.getBinding(local.name)?.referencePaths ?? []) {
            let call = reference;
            // Bundlers apply the annotation to a whole chain, as in `create(options)(input)`.
            while (call.parentPath?.isCallExpression() && call.key === 'callee') {
              call = call.parentPath;
            }
            const isMarked = call.node.leadingComments?.some((comment) =>
              PURE_ANNOTATION.test(comment.value),
            );
            if (call !== reference && !isMarked) {
              t.addComment(call.node, 'leading', PURE_COMMENT);
            }
          }
        }
      },
    },
  };
}
