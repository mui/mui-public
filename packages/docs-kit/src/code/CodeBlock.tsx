'use client';

import * as React from 'react';

export interface CodeBlockProps {
  source: string;
  language: string;
  title?: string;
  html?: string;
  marks?: { line: number; start?: number; end?: number }[];
  className?: string;
}

export function Code({ source, language, html, marks, className }: CodeBlockProps) {
  const ref = React.useRef<HTMLElement>(null);
  const [result, setResult] = React.useState<CodeBlockProps>();
  React.useEffect(() => {
    if (html !== undefined || !ref.current) {
      return undefined;
    }

    let active = true;

    async function load() {
      const { highlight } = await import('./highlight.js');
      const output = await highlight({ source, language, marks });

      if (active) {
        setResult({ source, language, marks, html: output });
      }
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: '300px' },
    );

    observer.observe(ref.current);

    return () => {
      active = false;
      observer.disconnect();
    };
  }, [source, language, html, marks]);

  const output =
    html ??
    (result?.source === source && result.language === language && result.marks === marks
      ? result.html
      : undefined);

  const props = { ref, className, 'data-language': language };

  if (output !== undefined) {
    // Only the highlighter emits markup. It escapes every source token.
    // eslint-disable-next-line react/no-danger
    return <code {...props} dangerouslySetInnerHTML={{ __html: output }} />;
  }

  return <code {...props}>{source}</code>;
}

export function CodeBlock({ title, className, ...props }: CodeBlockProps) {
  return (
    <pre className={className} title={title}>
      <Code {...props} />
    </pre>
  );
}
