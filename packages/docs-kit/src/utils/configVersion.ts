import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';

const scriptFile = /\.[cm]?[jt]s$/;

function readImports(file: string, source: string) {
  const { staticImports, staticExports } = parseSync(file, source).module;

  const requests = [
    ...staticImports.map((item) => item.moduleRequest.value),
    ...staticExports.flatMap(({ entries }) => entries.map((item) => item.moduleRequest?.value)),
  ];

  return requests.flatMap((request) =>
    request?.startsWith('.') ? [path.resolve(path.dirname(file), request)] : [],
  );
}

/** Changes when the config or a file it imports by relative path changes. */
export function configVersion(configFile: string) {
  const hash = createHash('sha256');
  const files = new Set([configFile]);

  for (const file of files) {
    if (!existsSync(file)) {
      continue;
    }

    const source = readFileSync(file, 'utf8');
    hash.update(source);

    if (!scriptFile.test(file)) {
      continue;
    }

    for (const imported of readImports(file, source)) {
      files.add(imported);
    }
  }

  return hash.digest('hex');
}
