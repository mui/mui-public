import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { it, expect } from 'vitest';

it('starts Next with navigation available while docs generation is pending', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const cwd = await mkdtemp(path.join(root, '.test-cli-'));
  const cli = path.join(root, 'src/cli.ts');
  const bin = path.join(root, 'node_modules/.bin');
  await mkdir(path.join(cwd, 'pages'));
  await writeFile(
    path.join(cwd, 'next.config.mjs'),
    `import 'tsx/esm';
     import { readFileSync } from 'node:fs';
     const { withDocs } = await import('../src/next.ts');
     export default await withDocs({}, {});
     JSON.parse(readFileSync('.docs-kit/search.json', 'utf8'));
     console.log('Loaded config');`,
  );
  await writeFile(
    path.join(cwd, 'docs-kit.config.mjs'),
    `import { once } from 'node:events';
     export default { async markdown() {
       await once(process.stdin, 'data');
       process.stdin.pause();
       console.log('Generated docs');
     } };`,
  );

  const child = spawn(
    process.execPath,
    ['--import', 'tsx', cli, 'generate', '--', 'next', 'dev', '--port', '0'],
    {
      cwd,
      env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );

  const exited = once(child, 'exit');
  const output = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill(), 5000);

  try {
    const lines = [];

    for await (const line of output) {
      lines.push(line);

      if (line === 'Loaded config') {
        child.stdin.write('continue\n');
      }

      if (line === 'Generated docs') {
        break;
      }
    }

    expect(lines.join('\n')).toMatch(
      /Local:.*http:\/\/localhost:\d+.*Loaded config.*Generated docs/s,
    );
  } finally {
    clearTimeout(timeout);
    child.kill();
    await exited;
    await rm(cwd, { recursive: true, force: true });
  }
});
