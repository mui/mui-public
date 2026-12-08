// @ts-check

import * as helperModuleImports from '@babel/helper-module-imports';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import finder from 'find-package-json';

/**
 * Normalize a file path to POSIX in order for it to be platform-agnostic.
 * @param {string} importPath
 * @returns {string}
 */
function toPosixPath(importPath) {
  return nodePath.normalize(importPath).split(nodePath.sep).join(nodePath.posix.sep);
}

/**
 * Converts a file path to a node import specifier.
 * @param {string} importPath
 * @returns {string}
 */
function pathToNodeImportSpecifier(importPath) {
  const normalized = toPosixPath(importPath);
  return normalized.startsWith('/') || normalized.startsWith('.') ? normalized : `./${normalized}`;
}

const OPT_IN_MARKER = /(?:^|[^\w-])minify-error(?=$|[^\w-])/;
const OPT_OUT_MARKER = /(?:^|[^\w-])minify-error-disabled(?=$|[^\w-])/;
const SUPPORTED_ERROR_CONSTRUCTORS = new Set(['Error', 'TypeError']);

/** @param {string} name */
export function isSupportedErrorConstructor(name) {
  return SUPPORTED_ERROR_CONSTRUCTORS.has(name);
}

/**
 * @param {readonly { value: string }[]} comments
 * @param {'opt-in' | 'opt-out'} detection
 * @returns {'enabled' | 'disabled' | 'unmarked'}
 */
export function getErrorMinification(comments, detection) {
  if (detection === 'opt-in') {
    if (comments.some((comment) => OPT_IN_MARKER.test(comment.value))) {
      return 'enabled';
    }
    return comments.some((comment) => OPT_OUT_MARKER.test(comment.value)) ? 'disabled' : 'unmarked';
  }
  if (detection === 'opt-out') {
    return comments.some((comment) => OPT_OUT_MARKER.test(comment.value)) ? 'disabled' : 'enabled';
  }
  throw new Error(`Unknown detection option: ${detection}`);
}

/**
 * @typedef {typeof import('@babel/core').types} BabelTypes
 */
/**
 * @template {import('@babel/core').types.Node | null} [T=import('@babel/core').types.Node]
 * @typedef {import('@babel/core').NodePath<T>} NodePath
 */

/**
 * @typedef {'annotate' | 'throw' | 'write'} MissingError
 * @typedef {import('@babel/core').PluginPass & {formatErrorMessageIdentifier?: import('@babel/core').types.Expression, processedNodes?: WeakSet<import('@babel/core').types.Node>}} PluginState
 * @typedef {import('./index.d.ts').Options} Options
 */

/**
 * `collectErrors` - When provided, the plugin collects error messages into this Set
 * instead of transforming the code. The caller typically passes the same Set instance
 * across multiple plugin invocations (e.g., when processing multiple files), and the
 * plugin is expected to mutate the Set by adding entries during traversal.
 */

/**
 * Checks if a node is `process.env.NODE_ENV` using Babel types.
 * @param {BabelTypes} t
 * @param {import('@babel/core').types.Node} node
 * @returns {boolean}
 */
function isProcessEnvNodeEnv(t, node) {
  return (
    t.isMemberExpression(node) &&
    t.isMemberExpression(node.object) &&
    t.isIdentifier(node.object.object, { name: 'process' }) &&
    t.isIdentifier(node.object.property, { name: 'env' }) &&
    t.isIdentifier(node.property, { name: 'NODE_ENV' })
  );
}

/**
 * Checks if a binary expression compares `process.env.NODE_ENV` with a value using the given operator.
 * Handles both `process.env.NODE_ENV op value` and `value op process.env.NODE_ENV`.
 * @param {BabelTypes} t
 * @param {import('@babel/core').types.BinaryExpression} node
 * @param {string} operator
 * @param {string} value
 * @returns {boolean}
 */
function isNodeEnvComparison(t, node, operator, value) {
  if (node.operator !== operator) {
    return false;
  }
  return (
    (isProcessEnvNodeEnv(t, node.left) && t.isStringLiteral(node.right, { value })) ||
    (t.isStringLiteral(node.left, { value }) && isProcessEnvNodeEnv(t, node.right))
  );
}

/**
 * Checks if the given path is inside a dev-only branch
 * (e.g. `if (process.env.NODE_ENV !== 'production') { ... }`).
 * Errors inside such branches are already stripped in production,
 * so minification is unnecessary.
 * @param {BabelTypes} t
 * @param {NodePath} path
 * @returns {boolean}
 */
function isInsideDevOnlyBranch(t, path) {
  let current = path;
  while (current.parentPath) {
    const parent = current.parentPath;
    if (parent.isIfStatement()) {
      const isInConsequent = current.key === 'consequent';
      const isInAlternate = current.key === 'alternate';
      if ((isInConsequent || isInAlternate) && t.isBinaryExpression(parent.node.test)) {
        const operator = isInConsequent ? '!==' : '===';
        if (isNodeEnvComparison(t, parent.node.test, operator, 'production')) {
          return true;
        }
      }
    }
    current = current.parentPath;
  }
  return false;
}

/**
 * @typedef {{ path: NodePath<import('@babel/core').types.Expression>, message: string, expressions: import('@babel/core').types.Expression[] }} ExtractedMessage
 */

/**
 * @template Expression
 * @typedef {{
 *   type: string,
 *   value?: unknown,
 *   operator?: string,
 *   left?: MessageNode<Expression>,
 *   right?: MessageNode<Expression>,
 *   quasis?: readonly { value: { cooked?: string | null } }[],
 *   expressions?: readonly Expression[],
 * }} MessageNode
 */

/**
 * @template Expression
 * @param {MessageNode<Expression>} node
 * @returns {{ message: string, leadingText: string, expressions: readonly Expression[] } | null}
 */
export function readErrorMessage(node) {
  if (
    (node.type === 'StringLiteral' || node.type === 'Literal') &&
    typeof node.value === 'string'
  ) {
    return { message: node.value, leadingText: node.value, expressions: [] };
  }
  if (node.type === 'TemplateLiteral' && node.quasis && node.expressions) {
    return {
      message: node.quasis.map((quasi) => quasi.value.cooked).join('%s'),
      leadingText: node.quasis[0].value.cooked ?? '',
      expressions: node.expressions,
    };
  }
  if (node.type === 'BinaryExpression' && node.operator === '+' && node.left && node.right) {
    const left = readErrorMessage(node.left);
    const right = readErrorMessage(node.right);
    if (left && right) {
      return {
        message: left.message + right.message,
        leadingText: left.expressions.length
          ? left.leadingText
          : left.leadingText + right.leadingText,
        expressions: [...left.expressions, ...right.expressions],
      };
    }
  }
  return null;
}

/**
 * @param {BabelTypes} t
 * @param {NodePath<import('@babel/core').types.ArgumentPlaceholder | import('@babel/core').types.SpreadElement | import('@babel/core').types.Expression>} path
 * @returns {ExtractedMessage | null}
 */
function extractMessage(t, path) {
  if (!path.isExpression()) {
    return null;
  }
  const extracted = readErrorMessage(path.node);
  if (!extracted) {
    return null;
  }
  return {
    path,
    message: extracted.message,
    expressions: extracted.expressions.map((expression) => {
      if (t.isExpression(expression)) {
        return expression;
      }
      throw path.buildCodeFrameError('Can only evaluate javascript template literals.');
    }),
  };
}

/**
 * @param {BabelTypes} t
 * @param {NodePath<import('@babel/core').types.NewExpression>} newExpressionPath
 * @param {'opt-in' | 'opt-out'} detection
 * @returns {null | NodePath<import('@babel/core').types.ArgumentPlaceholder | import('@babel/core').types.SpreadElement | import('@babel/core').types.Expression>}
 */
function findMessageNode(t, newExpressionPath, detection) {
  const callee = newExpressionPath.get('callee');
  if (!callee.isIdentifier() || !isSupportedErrorConstructor(callee.node.name)) {
    return null;
  }

  if (isInsideDevOnlyBranch(t, newExpressionPath)) {
    return null;
  }

  if (getErrorMinification(newExpressionPath.node.leadingComments ?? [], detection) !== 'enabled') {
    return null;
  }

  const messagePath = newExpressionPath.get('arguments')[0];

  return messagePath ?? null;
}

/**
 * Transforms the error message node.
 * @param {BabelTypes} t
 * @param {ExtractedMessage} extracted
 * @param {number} errorCode
 * @param {PluginState} state
 * @param {string} runtimeModule
 * @param {string} outExtension
 * @returns {import('@babel/core').types.Expression}
 */
function transformMessage(t, extracted, errorCode, state, runtimeModule, outExtension) {
  if (!state.formatErrorMessageIdentifier) {
    state.formatErrorMessageIdentifier = helperModuleImports.addDefault(
      extracted.path,
      transformExtension(resolveRuntimeModule(runtimeModule, state), outExtension),
      { nameHint: '_formatErrorMessage' },
    );
  }

  return t.conditionalExpression(
    t.binaryExpression(
      '!==',
      t.memberExpression(
        t.memberExpression(t.identifier('process'), t.identifier('env')),
        t.identifier('NODE_ENV'),
      ),
      t.stringLiteral('production'),
    ),
    extracted.path.node,
    t.callExpression(t.cloneNode(state.formatErrorMessageIdentifier, true), [
      t.numericLiteral(errorCode),
      ...extracted.expressions,
    ]),
  );
}

/**
 * Resolves the runtime module path recursively.
 * @param {string} runtimeModule
 * @param {PluginState} state
 * @param {Set<string>} [visitedModules]
 * @returns {string}
 */
function resolveRuntimeModule(runtimeModule, state, visitedModules = new Set()) {
  if (!runtimeModule.startsWith('#')) {
    return runtimeModule;
  }

  const currentFile = state.filename;
  if (!currentFile) {
    throw new Error('filename is not defined');
  }

  const result = finder(currentFile).next();
  if (result.done) {
    throw new Error('Could not find package.json');
  }

  const pkg = result.value;
  const pkgPath = result.filename;
  const runtimeModulePath = pkg?.imports?.[runtimeModule];
  if (typeof runtimeModulePath !== 'string') {
    throw new Error(`Invalid runtime module path for ${runtimeModule}`);
  }

  if (visitedModules.has(runtimeModule)) {
    throw new Error(`Circular import detected for ${runtimeModule}`);
  }
  visitedModules.add(runtimeModule);

  if (runtimeModulePath.startsWith('.')) {
    const resolvedPath = nodePath.resolve(nodePath.dirname(pkgPath), runtimeModulePath);
    const relativePath = nodePath.relative(nodePath.dirname(currentFile), resolvedPath);
    return pathToNodeImportSpecifier(relativePath);
  }

  return resolveRuntimeModule(runtimeModulePath, state, visitedModules);
}

/**
 *
 * @param {string} importSpecifier
 * @param {string} outExtension
 * @returns
 */
function transformExtension(importSpecifier, outExtension = '.js') {
  return importSpecifier.replace(/\.[a-zA-Z0-9]+$/, outExtension);
}

/**
 * @param {{ types: BabelTypes }} file
 * @param {Options} options
 * @returns {import('@babel/core').PluginObject<PluginState>}
 */
export default function plugin(
  { types: t },
  {
    errorCodesPath,
    runtimeModule = '#formatErrorMessage',
    detection = 'opt-in',
    outExtension = '.js',
    collectErrors,
  },
) {
  /** @type {Map<string, number>} */
  let errorCodesLookup;

  if (collectErrors) {
    errorCodesLookup = new Map();
  } else {
    if (!errorCodesPath) {
      throw new Error('errorCodesPath is required.');
    }

    const errorCodesContent = fs.readFileSync(errorCodesPath, 'utf8');
    const errorCodes = JSON.parse(errorCodesContent);

    errorCodesLookup = new Map(
      Object.entries(/** @type {Record<string, string>} */ (errorCodes)).map(([key, value]) => [
        value,
        Number(key),
      ]),
    );
  }

  return {
    name: '@mui/internal-babel-plugin-minify-errors',
    visitor: {
      NewExpression(newExpressionPath, state) {
        // Initialize the WeakSet lazily to track processed nodes
        state.processedNodes ??= new WeakSet();

        // Skip if we've already processed this node. This can happen when Babel
        // visits the same node multiple times due to configuration or plugin
        // interactions (e.g., @babel/preset-env with modules: 'commonjs' combined
        // with React.forwardRef causes double visitation).
        if (state.processedNodes.has(newExpressionPath.node)) {
          return;
        }

        // Mark this node as processed before transforming
        state.processedNodes.add(newExpressionPath.node);

        const messagePath = findMessageNode(t, newExpressionPath, detection);

        if (!messagePath) {
          // Not an error, or not eligible for minification
          return;
        }

        if (!collectErrors && newExpressionPath.node.leadingComments) {
          newExpressionPath.node.leadingComments = newExpressionPath.node.leadingComments.filter(
            (comment) => !OPT_IN_MARKER.test(comment.value) && !OPT_OUT_MARKER.test(comment.value),
          );
        }

        const extracted = extractMessage(t, messagePath);

        if (!extracted) {
          if (collectErrors) {
            const baseError =
              'Unminifyable error. You can only use literal strings and template strings as error messages.';
            // Mutates the caller's Set
            const error = messagePath.buildCodeFrameError(
              state.filename ? `Error in ${state.filename} -\n${baseError}` : baseError,
            );
            collectErrors.add(error);
          } else {
            newExpressionPath.addComment(
              'leading',
              ' FIXME (minify-errors-in-prod): Unminifyable error in production! ',
            );
          }
          return;
        }

        const errorCode = errorCodesLookup.get(extracted.message);

        if (collectErrors) {
          // Mutates the caller's Set
          collectErrors.add(extracted.message);
          return;
        }

        if (errorCode === undefined) {
          newExpressionPath.addComment(
            'leading',
            ' FIXME (minify-errors-in-prod): Unminified error message in production build! ',
          );
          return;
        }

        const transformedMessage = transformMessage(
          t,
          extracted,
          errorCode,
          state,
          runtimeModule,
          outExtension,
        );

        messagePath.replaceWith(transformedMessage);
      },
    },
  };
}
