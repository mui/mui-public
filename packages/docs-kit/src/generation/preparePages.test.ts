import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { preparePages } from '../node.js';

it('leaves out pages without an MDX file', async () => {
  const root = await createFixture({ 'intro.mdx': '# Intro', 'tsconfig.json': '{}' });

  const { pages } = await preparePages({
    root,
    pages: [
      { url: '/llms.txt', title: 'llms.txt' },
      { file: 'intro.mdx', url: '/intro' },
    ],
  });

  expect(pages.map(({ url }) => url)).toEqual(['/intro']);
});
