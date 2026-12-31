'use client';

import * as React from 'react';

const highlightRootMargin = '300px';

export interface CodeBlockProps {
  source: string;
  language: string;
  /** Language of the code inside a diff. Defaults to tsx. */
  diffLanguage?: string;
  title?: string;
  html?: string;
  marks?: { line: number; start?: number; end?: number }[];
  focus?: { line: number; count: number };
  className?: string;
}

export function useCodeBlock({ source, language, diffLanguage, html, marks }: CodeBlockProps) {
  const [result, setResult] = React.useState<CodeBlockProps>();

  const ref = React.useCallback(
    (element: HTMLElement | null) => {
      if (html !== undefined || !element) {
        return undefined;
      }

      let active = true;

      async function load() {
        const { highlightCode } = await import('./highlightCode.js');
        const output = await highlightCode({ source, language, diffLanguage, marks });

        if (active) {
          setResult({ source, language, diffLanguage, html: output });
        }
      }

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            void load();
          }
        },
        { rootMargin: highlightRootMargin },
      );

      observer.observe(element);

      return () => {
        active = false;
        observer.disconnect();
      };
    },
    [source, language, diffLanguage, html, marks],
  );

  // Marks can be a new array on every render. Comparing them here would drop the highlight.
  const output =
    html ??
    (result?.source === source &&
    result.language === language &&
    result.diffLanguage === diffLanguage
      ? result.html
      : undefined);

  return { ref, source, language, html: output };
}
