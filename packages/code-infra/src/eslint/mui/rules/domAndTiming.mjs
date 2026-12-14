import ts from 'typescript';

/** @typedef {import('eslint').Rule.RuleModule} RuleModule */
/** @typedef {import('eslint').SourceCode} SourceCode */
/** @typedef {import('estree').MemberExpression} MemberExpression */

/** @param {MemberExpression} node */
function memberName(node) {
  if (!node.computed && node.property.type === 'Identifier') {
    return node.property.name;
  }
  if (
    node.computed &&
    node.property.type === 'Literal' &&
    typeof node.property.value === 'string'
  ) {
    return node.property.value;
  }
  return undefined;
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
      memberName(node) === 'window' &&
      globalName(sourceCode, node.object) === 'globalThis')
  );
}

/** @param {string | undefined} name */
function timerUtility(name) {
  if (name === 'setTimeout') {
    return 'useTimeout';
  }
  if (name === 'requestAnimationFrame') {
    return 'useAnimationFrame';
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
 */
function isInstanceofConstructor(parent, member, name) {
  return (
    parent.type === 'BinaryExpression' &&
    parent.operator === 'instanceof' &&
    parent.right === member &&
    (name === 'Window' || Boolean(constructorGuard(name)))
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
    return {
      MemberExpression(node) {
        const object = globalName(sourceCode, node.object);
        const property = memberName(node);
        const realm = object === 'globalThis' ? property : object;
        if (realm !== 'window' && realm !== 'document') {
          return;
        }

        // The narrower rules own these accesses so one native API produces one diagnostic.
        let access = node;
        if (
          object === 'globalThis' &&
          node.parent.type === 'MemberExpression' &&
          node.parent.object === node
        ) {
          access = node.parent;
        }
        const api = memberName(access);
        if (
          (realm === 'window' &&
            (timerUtility(api) || (api && isInstanceofConstructor(access.parent, access, api)))) ||
          (realm === 'document' && api === 'activeElement') ||
          (realm === 'window' &&
            api === 'document' &&
            access.parent.type === 'MemberExpression' &&
            access.parent.object === access &&
            memberName(access.parent) === 'activeElement')
        ) {
          return;
        }

        context.report({
          node,
          messageId: 'realm',
          data: { utility: realm === 'document' ? 'ownerDocument' : 'ownerWindow' },
        });
      },
    };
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
    return {
      BinaryExpression(node) {
        if (node.operator !== 'instanceof') {
          return;
        }
        const name = globalConstructorName(context.sourceCode, node.right);
        if (name === 'Window') {
          context.report({ node, messageId: 'window' });
        } else {
          const guard = constructorGuard(name);
          if (guard) {
            context.report({ node, messageId: 'constructor', data: { guard, name } });
          }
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
      /** @type {import('@typescript-eslint/utils').ParserServices | undefined} */
      const services = context.sourceCode.parserServices;
      if (!services?.program) {
        throw new Error(
          `The rule for native ${interfaceName}.${name} requires TypeScript type information.`,
        );
      }
      const { program, esTreeNodeToTSNodeMap } = services;
      const checker = program.getTypeChecker();

      /** @param {MemberExpression} node */
      function check(node) {
        if (memberName(node) !== name) {
          return;
        }

        const receiver = esTreeNodeToTSNodeMap.get(
          /** @type {import('@typescript-eslint/utils').TSESTree.Node} */ (node.object),
        );
        const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
        const candidates = type.isUnion() ? type.types : [type];
        const isNative = candidates.every((candidate) => {
          const property = checker.getPropertyOfType(checker.getApparentType(candidate), name);
          return property?.declarations?.some(
            (declaration) =>
              ts.isInterfaceDeclaration(declaration.parent) &&
              declaration.parent.name.text === interfaceName &&
              program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
          );
        });
        if (isNative) {
          context.report({ node, messageId: 'native' });
        }
      }

      if (kind === 'property') {
        return { MemberExpression: check };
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
    return {
      Identifier(node) {
        const utility = timerUtility(node.name);
        if (utility && sourceCode.isGlobalReference(node)) {
          context.report({ node, messageId: 'timer', data: { utility } });
        }
      },
      MemberExpression(node) {
        const utility = timerUtility(memberName(node));
        if (utility && isGlobalObject(sourceCode, node.object)) {
          context.report({ node, messageId: 'timer', data: { utility } });
        }
      },
    };
  },
};

/** @type {RuleModule} */
const noReactUseLayoutEffect = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      hook: 'Use `useIsoLayoutEffect` from `@base-ui/utils/useIsoLayoutEffect`.',
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const { object } = node;
        if (object.type !== 'Identifier' || memberName(node) !== 'useLayoutEffect') {
          return;
        }
        const reference = context.sourceCode
          .getScope(object)
          .references.find(({ identifier }) => identifier === object);
        const definition = reference?.resolved?.defs[0];
        if (
          (definition?.type === 'ImportBinding' &&
            definition.parent.source.value === 'react' &&
            definition.node.type !== 'ImportSpecifier') ||
          (object.name === 'React' && context.sourceCode.isGlobalReference(object))
        ) {
          context.report({ node, messageId: 'hook' });
        }
      },
    };
  },
};

export const domAndTimingRules = {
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
  'no-global-timers': noGlobalTimers,
  'no-react-use-layout-effect': noReactUseLayoutEffect,
};
