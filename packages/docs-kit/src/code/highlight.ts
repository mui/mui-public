import { createHighlighter } from '@pierre/highlights/core';
import type { ThemeSyntaxSettings, ThemedToken } from '@pierre/highlights/core';
import typescript from '@pierre/highlights/langs/typescript';
import css from '@pierre/highlights/langs/css';
import html from '@pierre/highlights/langs/html';
import json from '@pierre/highlights/langs/json';
import shell from '@pierre/highlights/langs/shellscript';
import type { CodeBlockProps } from './useCodeBlock.js';

const groups = {
  k: ['keyword'],
  s: ['string'],
  c: ['comment'],
  n: ['number', 'constant', 'boolean'],
  t: ['tag', 'type', 'constructor', 'selector'],
  f: ['function'],
  a: ['attribute', 'property'],
  p: ['punctuation', 'operator'],
};

const syntax: Record<string, ThemeSyntaxSettings> = {};
const classes = new Map<string, string>();

for (const [index, [name, tokens]] of Object.entries(groups).entries()) {
  const color = `#${(index + 1).toString().repeat(6)}`;
  classes.set(color, `dk-${name}`);

  for (const token of tokens) {
    syntax[token] = { color };
  }
}

const langs = [typescript, css, html, json, shell];

const highlighter = createHighlighter({
  langs,
  themes: [{ name: 'kit', appearance: 'light', style: { syntax } }],
});

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function renderLine(
  tokens: Pick<ThemedToken, 'content' | 'color'>[],
  marks: NonNullable<CodeBlockProps['marks']>,
) {
  let offset = 0;

  const line = tokens
    .map(({ content, color }) => {
      const name = color === undefined ? undefined : classes.get(color);
      const start = offset;
      offset += content.length;
      let cursor = start;
      let result = '';

      for (const mark of marks) {
        if (
          mark.start === undefined ||
          mark.end === undefined ||
          mark.end <= cursor ||
          mark.start >= offset
        ) {
          continue;
        }

        const from = Math.max(mark.start, cursor);
        const to = Math.min(mark.end, offset);
        result += `${escape(
          content.slice(cursor - start, from - start),
        )}<mark class="dk-m">${escape(content.slice(from - start, to - start))}</mark>`;
        cursor = to;
      }

      result += escape(content.slice(cursor - start));

      return name ? `<span class="${name}">${result}</span>` : result;
    })
    .join('');

  return marks.some((mark) => mark.start === undefined)
    ? `<span class="dk-h">${line}</span>`
    : line;
}

export async function highlight({ source, language, marks = [] }: CodeBlockProps) {
  const engine = await highlighter;

  const lines = langs.some((lang) => Object.hasOwn(lang.aliases, language))
    ? engine.codeToTokens(source, { lang: language, theme: 'kit' }).tokens
    : source.split('\n').map((content) => [{ content }]);

  return lines
    .map((tokens, line) =>
      renderLine(
        tokens,
        marks.filter((mark) => mark.line === line),
      ),
    )
    .join('\n');
}
