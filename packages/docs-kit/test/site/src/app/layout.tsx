import * as React from 'react';
import '@mui/internal-docs-kit/syntax.css';

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
