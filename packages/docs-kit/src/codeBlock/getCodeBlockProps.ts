import type { Code } from 'mdast';
import { stripLintComments } from '../utils/stripLintComments.js';
import { parseMarkers } from './parseMarkers.js';
import type { CodeBlockProps } from './useCodeBlock.js';

const jsxLanguages = ['jsx', 'tsx'];

function readMeta(node: Code, name: 'title' | 'lang') {
  return node.meta?.match(new RegExp(`(?:^|\\s)${name}="([^"]+)"`))?.[1];
}

const jsxSemicolon = /((?:^|\n)(?:<.*)?(?:\/|<\/[\w.]*)>);$/;

export function getCodeBlockProps(node: Code): CodeBlockProps {
  const language = node.lang ?? 'text';
  const { source, marks, focus } = parseMarkers(stripLintComments(node.value));

  return {
    language,
    diffLanguage: language === 'diff' ? readMeta(node, 'lang') : undefined,
    title: readMeta(node, 'title'),
    source: jsxLanguages.includes(language) ? source.replace(jsxSemicolon, '$1') : source,
    marks,
    focus,
  };
}
