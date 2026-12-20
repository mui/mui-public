import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';

const exec = promisify(execFile);
const next = createRequire(import.meta.url).resolve('next/dist/bin/next');

let root: string;

beforeAll(async () => {
  const kit = join(import.meta.dirname, '..');
  root = await mkdtemp(join(kit, '.test-site-'));

  await cp(join(import.meta.dirname, 'site'), root, { recursive: true });
  await writeFile(join(root, 'package.json'), '{"private":true}');
  await mkdir(join(root, 'node_modules/@mui'), { recursive: true });
  await symlink(join(kit, 'build'), join(root, 'node_modules/@mui/internal-docs-kit'), 'junction');

  await exec(process.execPath, [next, 'build'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
  });
}, 90_000);

afterAll(() => rm(root, { recursive: true, force: true }));

it('exports the live demo and its source through Next.js', async () => {
  const page = await readFile(join(root, 'out/price.html'), 'utf8');
  expect(page).toContain('<output>$2.50</output>');
  expect(page).toContain('<figcaption>Basic</figcaption>');
  expect(page).toContain('export default function Price()');
});

it('defers the first demo and prehighlights a later use of the same source', async () => {
  const page = await readFile(join(root, 'out/price.html'), 'utf8');
  const [first, second] = Array.from(page.matchAll(/<pre>(.*?)<\/pre>/gs), ([, code]) => code);

  expect(first).toContain('export default function Price()');
  expect(first).not.toContain('<span');
  expect(second).toContain('<span class="dk-keyword">import ');
});
