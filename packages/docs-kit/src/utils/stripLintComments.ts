const directives =
  'prettier-ignore|eslint-disable|eslint-enable|@ts-ignore|@ts-expect-error|@ts-nocheck';

const block = `/\\*+\\s*(?:${directives})(?:(?!\\*/)[\\s\\S])*\\*/`;

const comment = `(?:\\{${block}\\}|${block}|//\\s*(?:${directives}).*|<!--\\s*(?:${directives})(?:(?!-->)[\\s\\S])*-->)`;

const wholeLines = new RegExp(`^[ \\t]*${comment}[ \\t]*(?:\\r?\\n|$)`, 'gm');
const inline = new RegExp(`[ \\t]*${comment}`, 'g');

export function stripLintComments(source: string) {
  return source.replace(wholeLines, '').replace(inline, '');
}
