import path from 'node:path';

export function relative(directory: string, file: string) {
  const name = path.relative(directory, file).split(path.sep).join('/');

  return name.startsWith('.') ? name : `./${name}`;
}
