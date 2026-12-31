const directives =
  '(?:prettier-ignore|eslint-disable|eslint-enable|@ts-ignore|@ts-expect-error|@ts-nocheck)\\b';

const block = `/\\*+\\s*(?:${directives})(?:(?!\\*/)[\\s\\S])*\\*/`;

const comment = `(?:\\{${block}\\}(?!\\s*[,;)\\]])|${block}|//\\s*(?:${directives}).*|<!--\\s*(?:${directives})(?:(?!-->)[\\s\\S])*-->)`;

const wholeLines = new RegExp(`^[ \\t]*${comment}[ \\t]*(?:\\r?\\n|$)`, 'gm');
const inline = new RegExp(`[ \\t]*${comment}`, 'g');

// Accepted: strings get no special handling, so "// eslint-disable-line" in one also matches. Docs don't show such code.
export function stripLintComments(source: string) {
  return source.replace(wholeLines, '').replace(inline, '');
}
