import { transformSync } from '@babel/core';
import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';

import { getBaseConfig } from './babel-config.mjs';
import plugin from './babelPluginPureCalls.mjs';

const options = { callees: { store: ['create', 'createWith'] } };

/**
 * @param {string} code
 */
function transform(code) {
  return transformSync(code, {
    babelrc: false,
    configFile: false,
    plugins: [[plugin, options]],
  })?.code;
}

describe('babelPluginPureCalls', () => {
  it('marks calls of listed imports', () => {
    expect(transform("import { create } from 'store';\nexport const a = create(1);"))
      .toMatchInlineSnapshot(`
      "import { create } from 'store';
      export const a = /*#__PURE__*/create(1);"
    `);
  });

  it('marks renamed imports and nested calls', () => {
    expect(transform("import { create as make } from 'store';\nexport const a = make(make(1));"))
      .toMatchInlineSnapshot(`
      "import { create as make } from 'store';
      export const a = /*#__PURE__*/make(/*#__PURE__*/make(1));"
    `);
  });

  it('marks a chain of calls once', () => {
    expect(transform("import { createWith } from 'store';\nexport const a = createWith({})(1);"))
      .toMatchInlineSnapshot(`
      "import { createWith } from 'store';
      export const a = /*#__PURE__*/createWith({})(1);"
    `);
  });

  it('keeps an existing annotation', () => {
    const code = "import { create } from 'store';\nexport const a = /* @__PURE__ */create(1);";
    expect(transform(code)).toBe(code);
  });

  it.each([
    ['other exports of the module', "import { other } from 'store';\nexport const a = other(1);"],
    ['other modules', "import { create } from 'elsewhere';\nexport const a = create(1);"],
    ['local functions', 'function create() {}\nexport const a = create(1);'],
    [
      'shadowed names',
      "import { create } from 'store';\nexport const a = create => create(1);\nexport { create };",
    ],
    [
      'functions that are only passed along',
      "import { create } from 'store';\nexport const a = run(create);",
    ],
    [
      'calls on a method of the result',
      "import { create } from 'store';\nexport const a = create.extend(1);",
    ],
  ])('leaves %s alone', (_, code) => {
    expect(transform(code)).not.toContain('__PURE__');
  });

  it.each(/** @type {const} */ (['esm', 'cjs']))(
    'works with the base config for %s output',
    (bundle) => {
      const config = getBaseConfig({ bundle, outExtension: null, runtimeVersion: '^8.0.0' });
      const code = transformSync(
        "import { create } from 'store';\nexport const a = create<number>(1) as number;",
        {
          ...config,
          plugins: [...(config.plugins ?? []), [plugin, options]],
          babelrc: false,
          configFile: false,
          filename: 'x.ts',
        },
      )?.code;
      expect(code).toMatch(/\/\*#__PURE__\*\/\s*(create\(1\)|\(0, _store\.create\)\(1\))/);
    },
  );

  it('lets a bundler drop unused calls and keep used ones', async () => {
    const input = [
      "import { create, createWith } from 'store';",
      "const unusedCall = create('unused call');",
      "const unusedChain = createWith({})('unused chain');",
      "export const used = create('used');",
    ].join('\n');

    /** @param {string} code */
    const bundle = async (code) => {
      const build = await rolldown({
        input: 'entry',
        external: ['store'],
        plugins: [
          {
            name: 'virtual-entry',
            resolveId: (id) => (id === 'entry' ? id : null),
            load: (id) => (id === 'entry' ? code : null),
          },
        ],
      });
      const { output } = await build.generate();
      return output[0].code;
    };

    expect(await bundle(input)).toContain('unused');
    const code = await bundle(transform(input) ?? '');
    expect(code).not.toContain('unused');
    expect(code).toContain('used');
  });
});
