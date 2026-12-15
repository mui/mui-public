import ts from 'typescript';

/** @typedef {import('eslint').Rule.RuleModule} RuleModule */
/** @typedef {import('eslint').SourceCode} SourceCode */
/** @typedef {import('estree').MemberExpression} MemberExpression */

/** @param {import('eslint').Rule.RuleContext} context */
function getTypeServices(context) {
  /** @type {import('@typescript-eslint/utils').ParserServices | undefined} */
  const services = context.sourceCode.parserServices;
  if (!services?.program) {
    throw new Error(`The rule ${context.id} requires TypeScript type information.`);
  }

  const { program } = services;
  const checker = program.getTypeChecker();

  return {
    /** @param {import('estree').Node} node */
    getSymbol(node) {
      const typedNode = /** @type {import('@typescript-eslint/utils').TSESTree.Node} */ (node);
      if (node.type === 'MemberExpression') {
        const name = memberName(node);
        if (name !== undefined) {
          const receiver = /** @type {import('@typescript-eslint/utils').TSESTree.Node} */ (
            node.object
          );
          const type = checker.getNonNullableType(services.getTypeAtLocation(receiver));
          return checker.getPropertyOfType(checker.getApparentType(type), name);
        }
      }
      return services.getSymbolAtLocation(typedNode);
    },
    /** @param {import('typescript').Symbol | undefined} symbol */
    isLibrarySymbol(symbol) {
      return Boolean(
        symbol?.declarations?.some((declaration) =>
          program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
        ),
      );
    },
    /** @param {import('estree').Node} node */
    getType(node) {
      const typedNode = /** @type {import('@typescript-eslint/utils').TSESTree.Node} */ (node);
      return checker.getNonNullableType(services.getTypeAtLocation(typedNode));
    },
    /** @param {import('estree').Node} node */
    isTypeQuery(node) {
      const typedNode = /** @type {import('@typescript-eslint/utils').TSESTree.Node} */ (node);
      let parent = services.esTreeNodeToTSNodeMap.get(typedNode)?.parent;
      while (parent && ts.isQualifiedName(parent)) {
        parent = parent.parent;
      }
      return Boolean(parent && ts.isTypeQueryNode(parent));
    },
    checker,
    program,
  };
}

/** @param {MemberExpression} node */
function memberName(node) {
  return staticKey(node.property, node.computed);
}

/**
 * @param {import('estree').Node} key
 * @param {boolean} computed
 */
function staticKey(key, computed) {
  if (!computed && key.type === 'Identifier') {
    return key.name;
  }
  if (key.type === 'Literal' && typeof key.value === 'string') {
    return key.value;
  }
  return undefined;
}

/** @param {import('eslint').Rule.Node & import('estree').ObjectPattern} pattern */
function destructuredSource(pattern) {
  const { parent } = pattern;
  if (parent.type === 'VariableDeclarator' && parent.id === pattern) {
    return parent.init;
  }
  if (
    (parent.type === 'AssignmentExpression' || parent.type === 'AssignmentPattern') &&
    parent.left === pattern
  ) {
    return parent.right;
  }
  return undefined;
}

/**
 * @param {import('typescript').Type} type
 * @param {string} name
 * @returns {boolean}
 */
function extendsInterface(type, name) {
  return (
    type.getSymbol()?.getName() === name ||
    (type.getBaseTypes()?.some((base) => extendsInterface(base, name)) ?? false)
  );
}

/**
 * @param {ReturnType<typeof getTypeServices>} types
 * @param {import('estree').Node} receiver
 * @param {string} name
 * @param {string} interfaceName
 */
function isNativeDomMember(types, receiver, name, interfaceName) {
  const { checker, program } = types;
  const type = types.getType(receiver);
  const candidates = type.isUnion() ? type.types : [type];
  return candidates.every((candidate) => {
    const property = checker.getPropertyOfType(checker.getApparentType(candidate), name);
    return property?.declarations?.some(
      (declaration) =>
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.getSourceFile().fileName.endsWith('/lib.dom.d.ts') &&
        program.isSourceFileDefaultLibrary(declaration.getSourceFile()) &&
        extendsInterface(checker.getTypeAtLocation(declaration.parent), interfaceName),
    );
  });
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('estree').Node} node
 */
function globalName(sourceCode, node) {
  return node.type === 'Identifier' && sourceCode.isGlobalReference(node) ? node.name : undefined;
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('estree').Node} node
 */
function isGlobalObject(sourceCode, node) {
  const name = globalName(sourceCode, node);
  return (
    name === 'window' ||
    name === 'globalThis' ||
    name === 'global' ||
    name === 'self' ||
    (node.type === 'MemberExpression' &&
      ['window', 'self'].includes(memberName(node) ?? '') &&
      globalName(sourceCode, node.object) === 'globalThis')
  );
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('estree').Identifier | MemberExpression} node
 * @param {ReturnType<typeof getTypeServices>} types
 */
function globalTimerUtility(sourceCode, node, types) {
  const name = node.type === 'Identifier' ? node.name : memberName(node);
  if ((name !== 'setTimeout' && name !== 'requestAnimationFrame') || types.isTypeQuery(node)) {
    return undefined;
  }

  if (
    node.type === 'Identifier'
      ? !sourceCode.isGlobalReference(node)
      : !isGlobalObject(sourceCode, node.object)
  ) {
    return undefined;
  }

  // Bare and global-object timeouts also exist in Node, outside TypeScript's default libraries.
  const receiver =
    node.type === 'MemberExpression' ? globalName(sourceCode, node.object) : undefined;
  if (
    name === 'setTimeout' &&
    (node.type === 'Identifier' || receiver === 'global' || receiver === 'globalThis')
  ) {
    return 'useTimeout';
  }
  if (types.isLibrarySymbol(types.getSymbol(node))) {
    return name === 'setTimeout' ? 'useTimeout' : 'useAnimationFrame';
  }
  return undefined;
}

/** @param {string | undefined} name */
function constructorGuard(name) {
  switch (name) {
    case 'Node':
      return '`isNode(value)`';
    case 'Element':
      return '`isElement(value)`';
    case 'ShadowRoot':
      return '`isShadowRoot(value)`';
    case 'HTMLElement':
      return '`isHTMLElement(value)`';
    case 'Text':
      return '`isNode(value)` with a text node type check';
    case 'DocumentFragment':
      return '`isNode(value)` with a document fragment node type check';
    case 'Document':
      return '`isNode(value)` with a document node type check';
    case 'SVGElement':
      return '`isElement(value)` with an SVG namespace check';
    default:
      if (/^HTML\w*Element$/.test(name ?? '')) {
        return '`isHTMLElement(value)` with a tag check';
      }
      if (/^SVG\w*Element$/.test(name ?? '')) {
        return '`isElement(value)` with an SVG namespace and tag check';
      }
      return undefined;
  }
}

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

/** @type {RuleModule} */
const noGlobalRealmAccess = {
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

/** @type {RuleModule} */
const noGlobalDomInstanceof = {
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

/**
 * @param {string} name
 * @param {string} interfaceName
 * @param {'method' | 'property'} kind
 * @param {string} message
 * @returns {RuleModule}
 */
function restrictNativeDomMember(name, interfaceName, kind, message) {
  return {
    meta: { type: 'problem', schema: [], messages: { native: message } },
    create(context) {
      const types = getTypeServices(context);

      /** @param {MemberExpression} node */
      function check(node) {
        if (
          memberName(node) === name &&
          isNativeDomMember(types, node.object, name, interfaceName)
        ) {
          context.report({ node, messageId: 'native' });
        }
      }

      if (kind === 'property') {
        return {
          MemberExpression: check,
          ObjectPattern(node) {
            for (const property of node.properties) {
              if (
                property.type === 'Property' &&
                staticKey(property.key, property.computed) === name &&
                isNativeDomMember(types, destructuredSource(node) ?? node, name, interfaceName)
              ) {
                context.report({ node: property, messageId: 'native' });
              }
            }
          },
        };
      }
      return {
        CallExpression(node) {
          if (node.callee.type === 'MemberExpression') {
            check(node.callee);
          }
        },
      };
    },
  };
}

/** @type {RuleModule} */
const noGlobalTimers = {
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

/** @type {RuleModule} */
const noReactUseLayoutEffect = {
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

// TODO: Review these rules when Base UI adds utilities so the lint guidance stays in sync.
export const baseUiUtilsRules = {
  'no-global-realm-access': noGlobalRealmAccess,
  'no-global-dom-instanceof': noGlobalDomInstanceof,
  'no-native-element-closest': restrictNativeDomMember(
    'closest',
    'Element',
    'method',
    'Use `closest(node, selector)` from `@base-ui/utils/shadowDom` to cross shadow roots.',
  ),
  'no-native-node-contains': restrictNativeDomMember(
    'contains',
    'Node',
    'method',
    'Use `contains(parent, child)` from `@base-ui/utils/shadowDom` to cross shadow roots.',
  ),
  'no-native-active-element': restrictNativeDomMember(
    'activeElement',
    'DocumentOrShadowRoot',
    'property',
    'Use `activeElement(doc)` from `@base-ui/utils/shadowDom` to descend into nested shadow roots.',
  ),
  'no-event-target': restrictNativeDomMember(
    'target',
    'Event',
    'property',
    'Use `getTarget(event)` from `@base-ui/utils/shadowDom` to get the original target across shadow roots.',
  ),
  'no-global-timers': noGlobalTimers,
  'no-react-use-layout-effect': noReactUseLayoutEffect,
};
