import { existsSync } from 'node:fs';

export function isPending(file: string) {
  const pending = process.env.DOCS_KIT_PENDING;

  return !!pending && existsSync(pending) && !existsSync(file);
}
