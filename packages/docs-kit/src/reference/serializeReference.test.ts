import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { exportPage } from '../../test/exportPage.js';
import { generate } from '../node.js';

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

  const site = { root, pages: [{ file: 'page.mdx', url }] };
  await generate(site);

  return site;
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
  /**
   * @example { delay: 100 }
   * @example { delay: 0 }
   */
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

    \`\`\`typescript
    { delay: 0 }
    \`\`\`

    **popup Return Value:**

    \`\`\`typescript
    void
    \`\`\`
    "
  `);
});

it('includes the description of a type', async () => {
  const site = await createSite(`
export function open() {}

/** Closes after a delay. */
export type CloseOptions = { delay: number };`);

  expect(await exportPage(site, url)).toContain('CloseOptions\n\nCloses after a delay.\n\n```');
});

it('writes a description with code and quotes once in a table cell', async () => {
  const site = await createSite(`
export interface Options {
  /**
   * Sets the mode.
   *
   * \`\`\`ts
   * open({
   *   mode: 'a' });
   * \`\`\`
   *
   * > Only on touch.
   */
  mode: string;
}

export function open(options: Options) {}`);

  const rows = (await exportPage(site, url))
    .split('\n')
    .filter((line) => line.startsWith('| mode'));

  expect(rows).toEqual([
    "| mode      | `string` | Sets the mode. `open({ mode: 'a' });` Only on touch. |",
  ]);
});

it('adds the extra types after a reference inside another element', async () => {
  const site = await createSite(`
export function open() {}
export type CloseOptions = { delay: number };`);

  await writeFile(
    join(site.root, 'page.mdx'),
    `# Popup\n\n<div>\n\n<Reference of="${of}" />\n\n</div>`,
  );
  await generate(site);

  expect(await exportPage(site, url)).toContain('### CloseOptions');
});
