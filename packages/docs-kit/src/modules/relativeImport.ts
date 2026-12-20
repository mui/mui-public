import path from 'node:path';

export function relativeImport(directory: string, file: string) {
  const name = path.relative(directory, file).split(path.sep).join('/');

  return name.startsWith('.') ? name : `./${name}`;
}
