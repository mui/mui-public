import { memberName, staticKey, destructuredSource } from './baseUiUtils.mjs';

/** @typedef {import('eslint').SourceCode} SourceCode */
/** @typedef {import('estree').MemberExpression} MemberExpression */

const isoLayoutEffectModule = '@base-ui/utils/useIsoLayoutEffect';
const isoLayoutEffectName = 'useIsoLayoutEffect';

/**
 * @param {SourceCode} sourceCode
 * @param {import('eslint').Rule.Node} node
 * @param {string} name
 */
function findBinding(sourceCode, node, name) {
  /** @type {import('eslint').Scope.Scope | null} */
  let scope = sourceCode.getScope(node);
  for (; scope; scope = scope.upper) {
    const binding = scope.set.get(name);
    if (binding) {
      return binding;
    }
  }
  return undefined;
}

/** @param {import('estree').ImportDeclaration | import('estree').ImportSpecifier} node */
function isTypeImport(node) {
  return 'importKind' in node && node.importKind === 'type';
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('eslint').Rule.Node & MemberExpression} node
 */
function isDirectLayoutEffectCall(sourceCode, node) {
  const call = node.parent;
  return (
    call.type === 'CallExpression' &&
    call.callee === node &&
    !node.optional &&
    !call.optional &&
    sourceCode.getCommentsInside(node).length === 0
  );
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('eslint').Rule.Node & MemberExpression} node
 * @param {import('eslint').Scope.Variable} reactBinding
 * @param {import('estree').ImportDeclaration} reactImport
 * @returns {import('eslint').Rule.ReportFixer | undefined}
 */
function fixLayoutEffect(sourceCode, node, reactBinding, reactImport) {
  if (!isDirectLayoutEffectCall(sourceCode, node) || isTypeImport(reactImport)) {
    return undefined;
  }

  // Leave the namespace import in place only when it has a use that survives fixing layout effects.
  if (
    !reactBinding.references.some(({ identifier }) => {
      const { parent } = /** @type {import('eslint').Rule.Node} */ (identifier);
      return (
        parent?.type !== 'MemberExpression' ||
        parent.object !== identifier ||
        memberName(parent) !== 'useLayoutEffect' ||
        !isDirectLayoutEffectCall(sourceCode, parent)
      );
    })
  ) {
    return undefined;
  }

  const utilityImports = sourceCode.ast.body
    .filter((statement) => statement.type === 'ImportDeclaration')
    .filter((statement) => statement.source.value === isoLayoutEffectModule);
  for (const declaration of utilityImports) {
    for (const specifier of declaration.specifiers) {
      if (
        specifier.type === 'ImportSpecifier' &&
        specifier.imported.type === 'Identifier' &&
        specifier.imported.name === isoLayoutEffectName &&
        !isTypeImport(declaration) &&
        !isTypeImport(specifier) &&
        findBinding(sourceCode, node, specifier.local.name)?.defs.some(
          ({ node: binding }) => binding === specifier,
        )
      ) {
        return (fixer) => fixer.replaceText(node, specifier.local.name);
      }
    }
  }

  // An existing import may be type-only or shadowed. Adding another import could create a duplicate.
  if (
    utilityImports.length > 0 ||
    sourceCode.scopeManager.scopes.some(
      (scope) =>
        scope.set.has(isoLayoutEffectName) ||
        scope.through.some(({ identifier }) => identifier.name === isoLayoutEffectName),
    )
  ) {
    return undefined;
  }

  const lastToken = sourceCode.getLastToken(reactImport);
  if (!lastToken) {
    return undefined;
  }
  const trailingComments = sourceCode
    .getCommentsAfter(reactImport)
    .filter((comment) => comment.loc?.start.line === lastToken.loc.end.line);
  if (trailingComments.some((comment) => /eslint-disable-next-line/.test(comment.value))) {
    return undefined;
  }
  const anchor = trailingComments.at(-1) ?? lastToken;
  const newline = sourceCode.text.includes('\r\n') ? '\r\n' : '\n';

  return (fixer) => [
    fixer.insertTextAfter(
      anchor,
      `${newline}import { ${isoLayoutEffectName} } from '${isoLayoutEffectModule}';`,
    ),
    fixer.replaceText(node, isoLayoutEffectName),
  ];
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    fixable: 'code',
    schema: [],
    messages: {
      hook: 'Use `useIsoLayoutEffect` from `@base-ui/utils/useIsoLayoutEffect`.',
    },
  },
  create(context) {
    const { sourceCode } = context;

    /** @param {import('estree').Identifier} object */
    function reactImport(object) {
      const reference = sourceCode
        .getScope(object)
        .references.find(({ identifier }) => identifier === object);
      const binding = reference?.resolved;
      const definition = binding?.defs[0];
      if (
        binding &&
        definition?.type === 'ImportBinding' &&
        definition.parent.source.value === 'react' &&
        definition.node.type !== 'ImportSpecifier'
      ) {
        return { binding, declaration: definition.parent };
      }
      return undefined;
    }

    /** @param {import('estree').Identifier} object */
    function isGlobalReact(object) {
      return object.name === 'React' && sourceCode.isGlobalReference(object);
    }

    return {
      MemberExpression(node) {
        const { object } = node;
        if (object.type !== 'Identifier' || memberName(node) !== 'useLayoutEffect') {
          return;
        }
        const imported = reactImport(object);
        if (imported || isGlobalReact(object)) {
          context.report({
            node,
            messageId: 'hook',
            fix:
              imported && fixLayoutEffect(sourceCode, node, imported.binding, imported.declaration),
          });
        }
      },
      ObjectPattern(node) {
        const source = destructuredSource(node);
        if (source?.type !== 'Identifier' || (!reactImport(source) && !isGlobalReact(source))) {
          return;
        }
        for (const property of node.properties) {
          if (
            property.type === 'Property' &&
            staticKey(property.key, property.computed) === 'useLayoutEffect'
          ) {
            context.report({ node: property, messageId: 'hook' });
          }
        }
      },
    };
  },
};

export default rule;
