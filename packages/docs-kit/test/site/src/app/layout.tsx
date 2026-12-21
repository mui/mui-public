import * as React from 'react';
import '@mui/internal-docs-kit/syntax.css';
// eslint-disable-next-line import/extensions
import search from '../../docs-kit.config.mjs?search';

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          {search.map((page) => (
            <a key={page.url} href={page.url}>
              {[page.title, ...(page.parts ?? []).map((part) => part.title)].join(' · ')}
            </a>
          ))}
        </nav>
        {children}
      </body>
    </html>
  );
}
