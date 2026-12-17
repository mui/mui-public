import { transformSync } from '@babel/core';
import { describe, expect, it } from 'vitest';

import { getBaseConfig } from './babel-config.mjs';

/**
 * @param {string} code
 * @param {string} filename
 */
function transform(code, filename) {
  const config = getBaseConfig({ bundle: 'esm', outExtension: null, runtimeVersion: '^8.0.0' });

  return transformSync(code, { ...config, babelrc: false, configFile: false, filename })?.code;
}

describe('getBaseConfig', () => {
  // The React preset is scoped off `.ts` files so Babel 8 doesn't turn the JSX parser on for
  // them, which would misparse generic arrows. Its pure annotations must survive that.
  it.each(['x.ts', 'x.tsx', 'x.mts', 'x.cts'])('annotates pure React calls in %s', (filename) => {
    const code = transform(
      `import * as React from 'react';\nexport const C = React.createContext(undefined);\n`,
      filename,
    );

    expect(code).toContain('/*#__PURE__*/React.createContext');
  });

  it('parses generic arrows in plain TypeScript', () => {
    const code = transform(`export const identity = <T = unknown,>(value: T) => value;\n`, 'x.ts');

    expect(code).toContain('identity');
  });

  it('keeps only the plugins Oxc has no equivalent for in oxc mode', () => {
    const config = getBaseConfig({
      bundle: 'esm',
      outExtension: null,
      runtimeVersion: '^8.0.0',
      compiler: 'oxc',
    });
    const code = transformSync(
      [
        "import * as React from 'react';",
        'export const Context = React.createContext(null);',
        'export const element = <div />;',
        'export const url = import.meta.url;',
      ].join('\n'),
      {
        ...config,
        babelrc: false,
        configFile: false,
        filename: 'x.js',
        parserOpts: { plugins: ['jsx'] },
      },
    )?.code;

    expect(code).toContain('/*#__PURE__*/React.createContext');
    expect(code).toContain('Context.displayName = "Context"');
    expect(code).toContain('<div />');
    expect(code).toContain('import.meta.url');
  });
});

describe.each(/** @type {const} */ (['babel', 'oxc']))('%s defaults', (compiler) => {
  function compile(/** @type {string} */ filename, hoistStaticJsx = true) {
    const config = getBaseConfig({
      hoistStaticJsx,
      bundle: 'esm',
      outExtension: null,
      runtimeVersion: '^8.0.0',
      compiler,
      displayName: { allowedCallees: { custom: ['wrap'], '@base-ui/utils/fastHooks': ['extra'] } },
    });
    return transformSync(
      `
      import { fastComponent, fastComponentRef, extra } from '@base-ui/utils/fastHooks';
      import { forwardRef } from '@mui/x-internals/forwardRef';
      import { wrap } from 'custom';
      export const A = fastComponent(() => null);
      export const B = fastComponentRef(() => null);
      export const C = forwardRef(() => null);
      export const D = wrap(() => null);
      export const E = extra(() => null);
      export function Icon() { return <span />; }
    `,
      { ...config, filename, configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] } },
    )?.code;
  }

  it('adds display names for built-in and caller-provided wrappers', () => {
    const code = compile('icon.jsx');
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      expect(code).toContain(`${name}.displayName = "${name}"`);
    }
  });

  it('hoists static JSX outside tests only', () => {
    expect(compile('icon.jsx')).toContain('_span ||');
    expect(compile('icon.test.jsx')).not.toContain('_span ||');
  });

  it('leaves static JSX in place when hoisting is off', () => {
    expect(compile('icon.jsx', false)).not.toContain('_span ||');
  });
});
