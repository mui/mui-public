'use client';

import * as React from 'react';
import EditorImport from 'react-simple-code-editor';
import type { EditableSourceProjection, HastRoot } from '../CodeHighlighter/types';
import { useGrammarsReady } from '../CodeHighlighter/useGrammarsReady';
import { useCodeContext, useDemandSourceParser } from '../CodeProvider/CodeContext';
import { hastToJsx } from '../pipeline/hastUtils';
import { resolveGrammarScope } from '../pipeline/parseSource/grammarMaps';
import { stripLeadingPerLine } from './stripLeadingPerLine';
import type { SetSource } from './useSourceEditing';

type EditorComponent = typeof EditorImport;

function resolveEditor(editor: EditorComponent | { default: EditorComponent }): EditorComponent {
  return 'default' in editor ? editor.default : editor;
}

const Editor = resolveEditor(EditorImport);

export interface CodeEditorProps {
  source: string;
  sourceProjection?: EditableSourceProjection;
  expanded?: boolean;
  fileName?: string;
  displayFileName?: string;
  language?: string;
  className?: string;
  fallback?: React.ReactNode;
  setSource: SetSource;
  onActivate?: () => void;
  onBoundary?: () => void;
  onExit?: () => void;
  onReady?: (textarea: HTMLTextAreaElement) => void;
}

function getEditorValue(
  source: string,
  sourceProjection: EditableSourceProjection | undefined,
  expanded: boolean,
): string {
  if (expanded || !sourceProjection) {
    return source;
  }
  const indentationLength = sourceProjection.indentation?.length ?? 0;
  return stripLeadingPerLine(sourceProjection.source, indentationLength, indentationLength);
}

function restoreProjectionIndentation(source: string, indentation: string | undefined): string {
  if (!indentation) {
    return source;
  }
  return `${indentation}${source.replaceAll('\n', `\n${indentation}`)}`;
}

function toCanonicalProjectionOffset(
  source: string,
  offset: number,
  indentation: string | undefined,
): number {
  if (!indentation) {
    return offset;
  }
  let lineCount = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === '\n') {
      lineCount += 1;
    }
  }
  return offset + lineCount * indentation.length;
}

function getCaretLine(source: string, position: number): { content: string; line: number } {
  let line = 0;
  let lineStart = 0;
  for (let index = 0; index < position; index += 1) {
    if (source[index] === '\n') {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { content: source.slice(lineStart, position), line };
}

function validateProjection(
  source: string,
  sourceProjection: EditableSourceProjection | undefined,
): EditableSourceProjection | undefined {
  if (
    !sourceProjection ||
    sourceProjection.start < 0 ||
    sourceProjection.end < sourceProjection.start ||
    sourceProjection.end > source.length ||
    source.slice(sourceProjection.start, sourceProjection.end) !== sourceProjection.source
  ) {
    return undefined;
  }
  return sourceProjection;
}

/** Textarea editor adapter with projection patching and asynchronous highlighting. */
export function CodeEditor({
  source,
  sourceProjection,
  expanded = false,
  fileName,
  displayFileName,
  language,
  className,
  fallback,
  setSource,
  onActivate,
  onBoundary,
  onExit,
  onReady,
}: CodeEditorProps) {
  const { ensureParseSourceWorker, loadSourceParser, parseSource, parseSourceAsync } =
    useCodeContext();
  const parseFileName = displayFileName ?? fileName ?? 'code.txt';
  const grammarScope = resolveGrammarScope(parseFileName, language);
  const grammarScopes = React.useMemo(() => (grammarScope ? [grammarScope] : []), [grammarScope]);
  const grammarsReady = useGrammarsReady(grammarScopes, Boolean(loadSourceParser));
  useDemandSourceParser(loadSourceParser, !parseSource);
  const editableProjection = React.useMemo(
    () => validateProjection(source, sourceProjection),
    [source, sourceProjection],
  );

  const sourceValue = React.useMemo(
    () => getEditorValue(source, editableProjection, expanded),
    [source, editableProjection, expanded],
  );

  const [value, setValue] = React.useState(sourceValue);
  const deferredValue = React.useDeferredValue(value);
  const [highlighted, setHighlighted] = React.useState<{
    source: string;
    fileName: string;
    language: string | undefined;
    hast: HastRoot;
  } | null>(null);
  const highlightedNode = React.useMemo(
    () => (highlighted ? hastToJsx(highlighted.hast) : null),
    [highlighted],
  );
  const rootRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<React.ComponentRef<typeof Editor>>(null);

  const original = React.useRef<{ source: string; projection?: EditableSourceProjection }>({
    source,
    projection: editableProjection,
  });
  const lastEmittedSourceRef = React.useRef<string | null>(null);
  const projected = !expanded && Boolean(editableProjection);

  const previousIdentityRef = React.useRef({
    fileName,
    parseFileName,
    projected,
    value: sourceValue,
  });

  const parserPending = !parseSource && Boolean(loadSourceParser);
  const grammarPending = Boolean(parseSource && grammarScope && !grammarsReady);
  const showFallback = Boolean(fallback) && (parserPending || grammarPending);

  React.useLayoutEffect(() => {
    const textarea = rootRef.current?.querySelector('textarea');
    if (!textarea) {
      return;
    }
    textarea.tabIndex = -1;
    textarea.setAttribute('aria-label', fileName ? `Edit ${fileName}` : 'Edit code');
    onReady?.(textarea);
  }, [fileName, onReady, showFallback]);

  React.useLayoutEffect(() => {
    const previous = previousIdentityRef.current;

    const scopeChanged =
      previous.fileName !== fileName ||
      previous.parseFileName !== parseFileName ||
      previous.projected !== projected;

    previousIdentityRef.current = { fileName, parseFileName, projected, value: sourceValue };
    original.current = { source, projection: editableProjection };

    if (scopeChanged && editorRef.current) {
      const textarea = rootRef.current?.querySelector('textarea');
      const selectionStart = Math.min(textarea?.selectionStart ?? 0, sourceValue.length);
      const selectionEnd = Math.min(textarea?.selectionEnd ?? selectionStart, sourceValue.length);

      // A projected undo record would replace the entire file after expanding.
      editorRef.current.session = {
        history: {
          stack: [{ value: sourceValue, selectionStart, selectionEnd, timestamp: 0 }],
          offset: 0,
        },
      };
    }

    if (
      scopeChanged ||
      (previous.value !== sourceValue && source !== lastEmittedSourceRef.current)
    ) {
      setValue(sourceValue);
    }
  }, [source, sourceValue, editableProjection, projected, fileName, parseFileName]);

  React.useEffect(() => {
    if ((!parseSourceAsync && !parseSource) || !grammarsReady) {
      return undefined;
    }

    const abortController = new AbortController();
    const highlight = async () => {
      try {
        if (grammarScope) {
          await ensureParseSourceWorker?.([grammarScope]);
        }
        let hast: HastRoot;
        if (parseSourceAsync) {
          hast = await parseSourceAsync(
            deferredValue,
            parseFileName,
            language,
            abortController.signal,
          );
        } else if (parseSource) {
          hast = parseSource(deferredValue, parseFileName, language);
        } else {
          return;
        }
        if (!abortController.signal.aborted) {
          React.startTransition(() => {
            setHighlighted({ source: deferredValue, fileName: parseFileName, language, hast });
          });
        }
      } catch {
        // Keep the editor usable as plain text if highlighting fails.
      }
    };
    void highlight();
    return () => abortController.abort();
  }, [
    deferredValue,
    parseFileName,
    language,
    grammarScope,
    grammarsReady,
    ensureParseSourceWorker,
    parseSource,
    parseSourceAsync,
  ]);

  const handleValueChange = React.useCallback(
    (nextValue: string) => {
      setValue(nextValue);
      const indentation = !expanded ? editableProjection?.indentation : undefined;
      const canonicalValue = restoreProjectionIndentation(nextValue, indentation);
      const initial = original.current;
      const projected = !expanded && initial.projection;
      const prefix = projected ? initial.source.slice(0, projected.start) : '';
      const suffix = projected ? initial.source.slice(projected.end) : '';
      const nextSource =
        !expanded && editableProjection ? `${prefix}${canonicalValue}${suffix}` : canonicalValue;
      lastEmittedSourceRef.current = nextSource;

      const textarea = rootRef.current?.querySelector('textarea');
      const selectionStart = textarea?.selectionStart ?? nextValue.length;
      const selectionEnd = textarea?.selectionEnd ?? selectionStart;
      const canonicalSelectionStart = toCanonicalProjectionOffset(
        nextValue,
        selectionStart,
        indentation,
      );
      const canonicalSelectionEnd = toCanonicalProjectionOffset(
        nextValue,
        selectionEnd,
        indentation,
      );
      const sourcePosition =
        !expanded && editableProjection
          ? prefix.length + canonicalSelectionStart
          : canonicalSelectionStart;
      const caretLine = getCaretLine(nextSource, sourcePosition);
      React.startTransition(() => {
        setSource(
          nextSource,
          fileName,
          {
            position: sourcePosition,
            extent: canonicalSelectionEnd - canonicalSelectionStart,
            ...caretLine,
          },
          undefined,
          !expanded && editableProjection
            ? {
                source: canonicalValue,
                start: editableProjection.start,
                end: editableProjection.start + canonicalValue.length,
                indentation: editableProjection.indentation,
              }
            : undefined,
        );
      });
    },
    [expanded, editableProjection, setSource, fileName],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onExit?.();
        return;
      }
      if (
        expanded ||
        !editableProjection ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const textarea = rootRef.current?.querySelector('textarea');
      if (!textarea || textarea.selectionStart !== textarea.selectionEnd) {
        return;
      }
      const atStart = textarea.selectionStart === 0;
      const atEnd = textarea.selectionEnd === textarea.value.length;
      if (
        ((event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'PageUp') &&
          atStart) ||
        ((event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'PageDown') &&
          atEnd)
      ) {
        onBoundary?.();
      }
    },
    [expanded, editableProjection, onBoundary, onExit],
  );

  if (showFallback) {
    return fallback;
  }

  return (
    <div ref={rootRef} className="editable-code-editor">
      <Editor
        ref={editorRef}
        value={value}
        onValueChange={handleValueChange}
        highlight={(currentValue) => {
          let content: React.ReactNode;
          if (
            highlighted?.source === currentValue &&
            highlighted.fileName === parseFileName &&
            highlighted.language === language
          ) {
            content = highlightedNode;
          } else if (parseSource && grammarsReady) {
            content = hastToJsx(parseSource(currentValue, parseFileName, language));
          } else {
            content = currentValue;
          }
          return <code className={language ? `language-${language}` : undefined}>{content}</code>;
        }}
        tabSize={2}
        insertSpaces
        preClassName={className}
        textareaClassName="editable-code-textarea"
        onFocus={onActivate}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
}
