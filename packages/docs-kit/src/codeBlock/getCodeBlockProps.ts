import type { Code } from 'mdast';
import { stripLintComments } from '../utils/stripLintComments.js';
import { parseMarkers } from './parseMarkers.js';
import type { CodeBlockProps } from './useCodeBlock.js';

const jsxLanguages = ['jsx', 'tsx'];

const jsxSemicolon = /((?:^|\n)(?:<.*)?(?:\/|<\/[\w.]*)>);$/;

export function getCodeBlockProps(node: Code): CodeBlockProps {
  const language = node.lang ?? 'text';
  const { source, marks, focus } = parseMarkers(stripLintComments(node.value));

  return {
    language,
    title: node.meta?.match(/(?:^|\s)title="([^"]+)"/)?.[1],
    source: jsxLanguages.includes(language) ? source.replace(jsxSemicolon, '$1') : source,
    marks,
    focus,
  };
}
