import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { fallbackToHast } from '../CodeHighlighter/fallbackFormat';
import type { FallbackNode } from '../CodeHighlighter/fallbackFormat';
import { CodeProviderLazy } from '../CodeProvider/CodeProviderLazy';
import { Pre } from './Pre';

const EDITOR_TIMEOUT = { timeout: 15000 };

const FILE = 'example.tsx';
const FOCUSED = '  return 1;';
const BEFORE = 'function example(): number {\n';
const AFTER = '\n}';
const INITIAL = BEFORE + FOCUSED + AFTER;

const FALLBACK: FallbackNode[] = [
  ['span', 'frame', BEFORE],
  [
    'span',
    'frame',
    { dataFrameType: 'focus', dataFrameIndent: 1 },
    ['  ', ['span', 'pl-k', 'return'], ' 1;\n'],
  ],
  ['span', 'frame', '}'],
];

const HAST = fallbackToHast(FALLBACK);

type SourceView = 'collapsed' | 'expanded' | 'javascript';

function Demo({ view = 'collapsed' }: { view?: SourceView }) {
  const [typescript, setTypescript] = React.useState(INITIAL);
  const [javascript, setJavascript] = React.useState(INITIAL.replace(': number', ''));
  const source = view === 'javascript' ? javascript : typescript;
  const setSource = view === 'javascript' ? setJavascript : setTypescript;

  const [projection, setProjection] = React.useState({
    source: FOCUSED,
    start: BEFORE.length,
    end: BEFORE.length + FOCUSED.length,
    indentation: '  ',
  });

  return (
    <CodeProviderLazy preloadGrammars={['tsx', 'js']}>
      <Pre
        key={FILE}
        fileName={FILE}
        displayFileName={view === 'javascript' ? 'example.js' : FILE}
        expanded={view !== 'collapsed'}
        sourceProjection={projection}
        shouldHighlight
        setSource={(next, _file, _selection, _tree, nextProjection) => {
          setSource(next);

          if (nextProjection) {
            setProjection({ ...nextProjection, indentation: nextProjection.indentation ?? '' });
          }
        }}
      >
        {source === INITIAL ? HAST : source}
      </Pre>
      <output>{source}</output>
    </CodeProviderLazy>
  );
}

describe('CodeEditor history - browser', () => {
  afterEach(cleanup);

  it.each(['expanded', 'javascript'] as const)('keeps undo inside the %s source', async (view) => {
    const from = view === 'expanded' ? 'collapsed' : 'expanded';
    const { rerender } = render(<Demo view={from} />);
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', {}, EDITOR_TIMEOUT);

    await userEvent.click(input);
    const digit = input.value.indexOf('1');
    input.setSelectionRange(digit, digit + 1);
    await userEvent.keyboard('2');
    expect(input.value).toContain('return 2;');
    rerender(<Demo view={view} />);

    const expected =
      view === 'expanded' ? INITIAL.replace('1', '2') : INITIAL.replace(': number', '');

    expect(screen.getByRole('textbox')).toBe(input);
    expect(input.value).toBe(expected);
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}');
    expect(input.value).toBe(expected);
    expect(screen.getByRole('status').textContent).toBe(expected);

    input.setSelectionRange(expected.indexOf('return'), expected.indexOf('return') + 6);
    await userEvent.keyboard('x');
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}');
    expect(input.value).toBe(expected);
  });
});
