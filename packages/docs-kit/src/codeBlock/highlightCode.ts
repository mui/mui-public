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

const ADDED = '+';
const REMOVED = '-';

const changeClasses = new Map([
  [ADDED, 'dk-added'],
  [REMOVED, 'dk-removed'],
]);

const sharedSyntax = {
  keyword: 'keyword',
  operator: 'operator',
  'punctuation.delimiter.jsx': 'attr-equals',
  'punctuation.delimiter.html': 'attr-equals',
  string: 'string',
  'string.regex': 'regexp',
  variable: 'variable',
  'variable.parameter': 'parameter',
  'variable.special': 'this',
  type: 'type',
  'type.builtin': 'builtin-type',
  namespace: 'namespace',
  comment: 'comment',
  constant: 'constant',
  'constant.builtin': 'nullish',
  number: 'number',
  boolean: 'boolean',
  tag: 'tag',
  'tag.component.jsx': 'jsx',
  function: 'function',
  constructor: 'constructor',
  attribute: 'attribute',
};

const syntax = {
  ...sharedSyntax,
  property: 'property',
  'property.json_key': 'json-key',
};

const cssSyntax = {
  ...sharedSyntax,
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

  return tokens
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
}

async function tokenize(source: string, language: string): Promise<Token[][]> {
  if (!langs.some((lang) => Object.hasOwn(lang.aliases, language))) {
    return source.split('\n').map((content) => [{ content }]);
  }

  const engine = await highlighter;
  const theme = Object.hasOwn(css.aliases, language) ? 'css' : 'kit';
  const { tokens } = engine.codeToTokens(source, { lang: language, theme });

  return theme === 'css' ? tokens.map((line) => line.flatMap(splitUnits)) : tokens;
}

/** Tokenizes the old and new code separately, so that a removed line can't affect an added one. */
async function tokenizeDiff(source: string, language: string) {
  const lines = source.split('\n').map((line) => {
    const sign = /^[-+ ]/.exec(line)?.[0] ?? '';

    return { sign, code: line.slice(sign.length) };
  });

  async function tokenizeWithout(sign: string) {
    const kept = lines.filter((line) => line.sign !== sign);
    const tokens = await tokenize(kept.map(({ code }) => code).join('\n'), language);

    return new Map(kept.map((line, index) => [line, tokens[index]]));
  }

  const [before, after] = await Promise.all([tokenizeWithout(ADDED), tokenizeWithout(REMOVED)]);

  return lines.map((line) => [
    { content: line.sign },
    ...((line.sign === REMOVED ? before : after).get(line) ?? []),
  ]);
}

export async function highlightCode({
  source,
  language,
  diffLanguage = 'tsx',
  marks = [],
}: CodeBlockProps) {
  const isDiff = language === 'diff';
  const lines = await (isDiff ? tokenizeDiff(source, diffLanguage) : tokenize(source, language));

  return lines
    .map((tokens, index) => {
      const lineMarks = marks.filter((mark) => mark.line === index);
      const lineBreak = index < lines.length - 1 ? '\n' : '';
      const line = `${renderLine(tokens, lineMarks)}${lineBreak}`;
      const change = isDiff ? changeClasses.get(tokens[0].content) : undefined;
      const highlight = lineMarks.some((mark) => mark.start === undefined) ? 'dk-line' : undefined;
      const names = [change, highlight].filter(Boolean).join(' ');

      // Each span is a block. A line break after it would add an empty row.
      return names ? `<span class="${names}">${line}</span>` : line;
    })
    .join('');
}
