import { createHighlighter } from '@pierre/highlights/core';
import type { ThemedToken } from '@pierre/highlights/core';
import typescript from '@pierre/highlights/langs/typescript';
import css from '@pierre/highlights/langs/css';
import html from '@pierre/highlights/langs/html';
import json from '@pierre/highlights/langs/json';
import shell from '@pierre/highlights/langs/shellscript';
import type { CodeBlockProps } from './useCodeBlock.js';

type Token = Pick<ThemedToken, 'content' | 'color'>;

const langs = [typescript, css, html, json, shell];

const syntax = {
  keyword: 'keyword',
  operator: 'operator',
  'punctuation.bracket': 'bracket',
  'punctuation.bracket.html': 'html-bracket',
  'punctuation.bracket.jsx': 'jsx-bracket',
  'punctuation.delimiter': 'delimiter',
  'punctuation.delimiter.jsx': 'attr-equals',
  'punctuation.delimiter.html': 'attr-equals',
  string: 'string',
  'string.regex': 'regexp',
  variable: 'variable',
  'variable.parameter': 'parameter',
  'variable.special': 'this',
  type: 'type',
  'type.builtin': 'builtin-type',
  property: 'property',
  'property.json_key': 'json-key',
  namespace: 'namespace',
  comment: 'comment',
  constant: 'constant',
  'constant.builtin': 'nullish',
  number: 'number',
  boolean: 'boolean',
  tag: 'tag',
  'tag.component.jsx': 'jsx',
  'text.jsx': 'jsx-text',
  function: 'function',
  constructor: 'constructor',
  attribute: 'attribute',
};

const cssSyntax = {
  ...syntax,
  property: 'css-property',
  variable: 'css-variable',
  constant: 'css-value',
  'constant.builtin': 'css-value',
  function: 'css-function',
  attribute: 'css-attribute',
  'string.special': 'css-color',
  operator: 'css-operator',
  selector: 'selector',
};

const classes = new Map(
  [...Object.values(syntax), ...Object.values(cssSyntax), 'unit'].map((name) => [
    `var(--dk-${name})`,
    `dk-${name}`,
  ]),
);

const highlighter = createHighlighter({
  langs,
  themes: Object.entries({ kit: syntax, css: cssSyntax }).map(([name, tokens]) => ({
    name,
    appearance: 'light',
    cssVariables: { prefix: '--dk-' },
    style: { syntax: tokens },
  })),
});

function splitUnits(token: Token): Token | Token[] {
  if (token.color !== 'var(--dk-number)') {
    return token;
  }

  return token.content.split(/(?<=\d)([a-z]+|%)(?=\s|$)/i).map((content, index) => ({
    content,
    color: index % 2 === 0 ? token.color : 'var(--dk-unit)',
  }));
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function renderLine(tokens: Token[], marks: NonNullable<CodeBlockProps['marks']>) {
  let offset = 0;

  const line = tokens
    .map(({ content, color }) => {
      if (!content) {
        return '';
      }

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
        )}<mark class="dk-mark">${escape(content.slice(from - start, to - start))}</mark>`;
        cursor = to;
      }

      result += escape(content.slice(cursor - start));

      return name ? `<span class="${name}">${result}</span>` : result;
    })
    .join('');

  return marks.some((mark) => mark.start === undefined)
    ? `<span class="dk-line">${line}</span>`
    : line;
}

export async function highlightCode({ source, language, marks = [] }: CodeBlockProps) {
  const engine = await highlighter;

  const theme = Object.hasOwn(css.aliases, language) ? 'css' : 'kit';

  const lines = langs.some((lang) => Object.hasOwn(lang.aliases, language))
    ? engine.codeToTokens(source, { lang: language, theme }).tokens
    : source.split('\n').map((content) => [{ content }]);

  return lines
    .map((tokens, line) =>
      renderLine(
        theme === 'css' ? tokens.flatMap(splitUnits) : tokens,
        marks.filter((mark) => mark.line === line),
      ),
    )
    .join('\n');
}
