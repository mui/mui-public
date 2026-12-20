import type { Code } from 'mdast';
import type { CodeBlockProps } from './useCodeBlock.js';

const directive =
  /\s*(?:\{?\/\*|\/\/|<!--)\s*@highlight(?:-(start|end|text|word))?(?=\s|$|\*\/|-->)(.*)$/;

const quotedText = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g;

function getTextMarks(source: string, line: number, words: Set<string>) {
  const matches = [];

  for (const word of words) {
    let start = source.indexOf(word);

    while (start !== -1) {
      matches.push({ line, start, end: start + word.length });
      start = source.indexOf(word, start + word.length);
    }
  }

  return matches.sort((a, b) => a.start - b.start);
}

function parseHighlights(value: string) {
  const lines = [];
  const marks: NonNullable<CodeBlockProps['marks']> = [];
  let depth = 0;
  let wholeLine = false;
  const words = new Set<string>();

  for (const line of value.split('\n')) {
    const match = directive.exec(line);
    const source = match ? line.slice(0, match.index) : line;

    if (match?.[1] === 'start') {
      depth += 1;
    }

    const inRange = depth > 0;

    if (match?.[1] === 'end' && inRange) {
      depth -= 1;
    }

    if (match && !match[1]) {
      wholeLine = true;
    }

    if (match?.[1] === 'text' || match?.[1] === 'word') {
      for (const [, doubleQuoted, singleQuoted] of match[2].matchAll(quotedText)) {
        const text = doubleQuoted ?? singleQuoted;

        if (text) {
          words.add(text);
        }
      }
    }

    if (match && !source) {
      continue;
    }

    if (inRange || wholeLine) {
      marks.push({ line: lines.length });
    }

    if (words.size > 0) {
      marks.push(...getTextMarks(source, lines.length, words));
      words.clear();
    }

    wholeLine = false;

    lines.push(source);
  }

  return { source: lines.join('\n'), marks };
}

export function getCodeBlockProps(node: Code): CodeBlockProps {
  return {
    language: node.lang ?? 'text',
    title: node.meta?.match(/(?:^|\s)title="([^"]+)"/)?.[1],
    ...parseHighlights(node.value),
  };
}
