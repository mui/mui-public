import { join } from 'node:path';
import { expect, it } from 'vitest';
import { mdxToMarkdown, preparePages } from '@mui/internal-docs-kit/node';

it('exports the demo and API description together without running Next.js', async () => {
  const root = join(import.meta.dirname, 'site');
  const { default: docs } = await import(join(root, 'docs-kit.config.mjs'));
  const { pages, snapshots } = await preparePages({ ...docs, root });
  const price = pages.find((page) => page.url === '/price');

  if (!price) {
    throw new Error('Missing /price in the storefront pages');
  }

  const { markdown } = await mdxToMarkdown(price.source, price.file, {
    ...docs,
    root,
    tree: price.tree,
    snapshots,
  });

  expect(markdown).toMatchInlineSnapshot(`
    "# Prices

    ## Example

    \`\`\`tsx Price.tsx
    import * as React from 'react';

    export default function Price() {
      return <output>$2.50</output>;
    }

    \`\`\`

    \`\`\`tsx Price.tsx
    import * as React from 'react';

    export default function Price() {
      return <output>$2.50</output>;
    }

    \`\`\`

    Use \`formatPrice\` to display a price.

    ## API reference

    Formats a price in cents.

    **formatPrice Parameters:**

    | Parameter | Type     | Description |
    | :-------- | :------- | :---------- |
    | cents     | \`number\` |             |

    **formatPrice Return Value:**

    \`\`\`typescript
    string
    \`\`\`
    "
  `);
});
