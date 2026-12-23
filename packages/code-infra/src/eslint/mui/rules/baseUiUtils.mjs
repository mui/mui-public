import ts from 'typescript';

/** @typedef {import('eslint').Rule.RuleModule} RuleModule */
/** @typedef {import('eslint').SourceCode} SourceCode */
/** @typedef {import('estree').MemberExpression} MemberExpression */

/** @param {import('eslint').Rule.RuleContext} context */
export function getTypeServices(context) {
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
export function memberName(node) {
  return staticKey(node.property, node.computed);
}

/**
 * @param {import('estree').Node} key
 * @param {boolean} computed
 */
export function staticKey(key, computed) {
  if (!computed && key.type === 'Identifier') {
    return key.name;
  }
  if (key.type === 'Literal' && typeof key.value === 'string') {
    return key.value;
  }
  return undefined;
}

/** @param {import('eslint').Rule.Node & import('estree').ObjectPattern} pattern */
export function destructuredSource(pattern) {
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
export function isNativeDomMember(types, receiver, name, interfaceName) {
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
export function globalName(sourceCode, node) {
  return node.type === 'Identifier' && sourceCode.isGlobalReference(node) ? node.name : undefined;
}

/**
 * @param {SourceCode} sourceCode
 * @param {import('estree').Node} node
 */
export function isGlobalObject(sourceCode, node) {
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
export function globalTimerUtility(sourceCode, node, types) {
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
export function constructorGuard(name) {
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
 * @param {string} name
 * @param {string} interfaceName
 * @param {'method' | 'property'} kind
 * @param {string} message
 * @returns {RuleModule}
 */
export function restrictNativeDomMember(name, interfaceName, kind, message) {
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
