import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { exportPage } from '../../test/exportPage.js';

const of = '@test/popup';
const url = '/popup';

async function createSite(source: string) {
  const root = await createFixture({
    'page.mdx': `# Popup\n\n<Reference of="${of}" />`,
    'popup.ts': source,
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: { [of]: ['./popup.ts'] },
        types: [],
      },
    }),
  });

  return { root, pages: [{ file: 'page.mdx', url }] };
}

it('includes type values, links and examples', async () => {
  const site = await createSite(`
type Side = 'top' | 'bottom';
type Offset = (side: Side) => number;

export function popup(options: {
  /**
   * Preferred side.
   * @see [Placement](/placement)
   */
  side: Side;
  /**
   * Distance from the anchor.
   * @example
   * \`\`\`ts
   * popup({ offset: () => 4 });
   * \`\`\`
   */
  offset: number | Offset;
  /** @example { delay: 100 } */
  delay: number;
}) {}`);

  expect(await exportPage(site, url)).toMatchInlineSnapshot(`
    "# Popup

    **popup Parameters:**

    | Parameter | Type                                              | Description                                 |
    | :-------- | :------------------------------------------------ | :------------------------------------------ |
    | side      | \`'top' \\| 'bottom'\`                               | Preferred side. See [Placement](/placement) |
    | offset    | \`number \\| ((side: 'top' \\| 'bottom') => number)\` | Distance from the anchor.                   |
    | delay     | \`number\`                                          |                                             |

    **\`offset\` Parameter Example:**

    \`\`\`ts
    popup({ offset: () => 4 });
    \`\`\`

    **\`delay\` Parameter Example:**

    \`\`\`typescript
    { delay: 100 }
    \`\`\`

    **popup Return Value:**

    \`\`\`typescript
    void
    \`\`\`
    "
  `);
});

it('reuses saved types for the next export', async () => {
  const site = await createSite('/** Opens. */\nexport function popup() {}');

  expect(await exportPage(site, url)).toContain('Opens.');

  // Mark the saved copy to tell reused types from extracted ones.
  const cacheFile = join(site.root, '.docs-kit/.cache/types.json');
  const cache = await readFile(cacheFile, 'utf8');
  await writeFile(cacheFile, cache.replace('Opens.', 'Saved.'));

  expect(await exportPage(site, url)).toContain('Saved.');
});
