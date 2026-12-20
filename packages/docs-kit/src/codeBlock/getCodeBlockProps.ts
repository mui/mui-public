import type { Code } from 'mdast';
import type { CodeBlockProps } from './useCodeBlock.js';

const directive =
  /\s*(?:\{?\/\*|\/\/|<!--)\s*@highlight(?:-(start|end|text))?\b(.*?)(?:\*\/\}?|-->)?\s*$/;

function parseHighlights(value: string) {
  const lines = [];
  const marks: NonNullable<CodeBlockProps['marks']> = [];
  let range = false;
  let wholeLine = false;
  const words = new Set<string>();

  for (const line of value.split('\n')) {
    const match = directive.exec(line);
    const source = match ? line.slice(0, match.index) : line;

    if (match && !source && (match[1] === 'start' || match[1] === 'end')) {
      range = match[1] === 'start';
      continue;
    }

    if (match && !match[1]) {
      wholeLine = true;
    }

    if (match?.[1] === 'text') {
      for (const [, word] of match[2].matchAll(/"([^"]+)"/g)) {
        words.add(word);
      }
    }

    if (match && !source) {
      continue;
    }

    if (match?.[1] === 'start') {
      range = true;
    }

    if (range || wholeLine) {
      marks.push({ line: lines.length });
    }

    for (const word of words) {
      let start = source.indexOf(word);

      while (start !== -1) {
        marks.push({ line: lines.length, start, end: start + word.length });
        start = source.indexOf(word, start + word.length);
      }
    }

    words.clear();
    wholeLine = false;

    if (match?.[1] === 'end') {
      range = false;
    }

    lines.push(source);
  }

  return {
    source: lines.join('\n'),
    marks: marks.sort((a, b) => a.line - b.line || (a.start ?? -1) - (b.start ?? -1)),
  };
}

export function getCodeBlockProps(node: Code): CodeBlockProps {
  return {
    language: node.lang ?? 'text',
    title: node.meta?.match(/(?:^|\s)title="([^"]+)"/)?.[1],
    ...parseHighlights(node.value),
  };
}
