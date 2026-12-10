import { RolldownMagicString } from 'rolldown';
import { parse } from 'rolldown/utils';

import { DTS_FILES } from './rolldownOutput.mjs';

// A `/// <reference lib="…" />` comment, without its leading `//`.
const LIB_REFERENCE = /^\/\s*<reference\s+lib\s*=/;

/**
 * rolldown-plugin-dts drops `/// <reference lib="…" />` directives above imports and re-exports.
 * This moves each to the top of its module's declarations, as tsc emits it. Remove this plugin
 * once rolldown-plugin-dts keeps them: https://github.com/sxzz/rolldown-plugin-dts/issues/395
 * @returns {import('tsdown').Rolldown.Plugin}
 */
export function dtsLibReferencesPlugin() {
  /** @type {Map<string, string[]>} */
  const references = new Map();

  return {
    name: 'code-infra:dts-lib-references',
    transform: {
      // Runs before rolldown-plugin-dts turns the declarations into JavaScript.
      order: 'pre',
      filter: { id: DTS_FILES, code: '<reference' },
      async handler(code, id) {
        const { comments } = await parse(id, code, { lang: 'dts' });
        const directives = comments.filter(
          (comment) => comment.type === 'Line' && LIB_REFERENCE.test(comment.value),
        );
        if (directives.length === 0) {
          return null;
        }

        references.set(
          id,
          directives.map((comment) => `//${comment.value}`),
        );
        // rolldown-plugin-dts keeps a directive above a declaration, which would then appear twice.
        const result = new RolldownMagicString(code);
        for (const comment of directives) {
          result.remove(comment.start, comment.end);
        }
        return result.toString();
      },
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !DTS_FILES.test(chunk.fileName)) {
          continue;
        }

        const directives = new Set(chunk.moduleIds.flatMap((id) => references.get(id) ?? []));
        if (directives.size > 0) {
          chunk.code = `${[...directives].join('\n')}\n${chunk.code}`;
        }
      }
    },
  };
}
