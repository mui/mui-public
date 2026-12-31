import type { CodeBlockProps } from './useCodeBlock.js';

const quoted = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;

const marker = new RegExp(
  String.raw`^\s*(?://|\{?/\*+|<!--)\s*@(?:(focus|highlight)(?:-(start|end))?|highlight-text((?:\s+(?:${quoted}))+))\s*(?:\*/\}?|-->)?\s*$`,
);

const UNMATCHED_HIGHLIGHT = 'Unmatched @highlight marker';

const quotedText = new RegExp(quoted, 'g');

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

export function parseMarkers(value: string) {
  const lines: string[] = [];
  const marks: NonNullable<CodeBlockProps['marks']> = [];
  const words = new Set<string>();
  const active = { focus: 'end', highlight: 'end' };
  let focus: CodeBlockProps['focus'];

  for (const source of value.split('\n')) {
    const match = marker.exec(source);

    if (match) {
      const [, name, edge = 'line', texts] = match;

      if (texts) {
        for (const [text] of texts.matchAll(quotedText)) {
          words.add(text.slice(1, -1));
        }

        continue;
      }

      if (name === 'highlight') {
        const isOpen = active.highlight === 'start';

        if (isOpen && edge === 'line') {
          continue;
        }

        if (isOpen !== (edge === 'end')) {
          throw new Error(UNMATCHED_HIGHLIGHT);
        }

        active.highlight = edge;
        continue;
      }

      if (edge === 'end' ? active.focus !== 'start' : focus) {
        throw new Error('Expected one @focus region');
      }

      active.focus = edge;
      focus ??= { line: lines.length, count: 0 };
      continue;
    }

    if (focus && active.focus !== 'end') {
      focus.count += 1;
    }

    if (active.highlight !== 'end') {
      marks.push({ line: lines.length });
    }

    words.delete('');
    marks.push(...getTextMarks(source, lines.length, words));
    words.clear();

    if (active.focus === 'line') {
      active.focus = 'end';
    }

    if (active.highlight === 'line') {
      active.highlight = 'end';
    }

    lines.push(source);
  }

  if (active.focus !== 'end') {
    throw new Error('Expected one @focus region');
  }

  if (active.highlight !== 'end') {
    throw new Error(UNMATCHED_HIGHLIGHT);
  }

  return { source: lines.join('\n'), marks, focus };
}
