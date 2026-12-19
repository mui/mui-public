import { existsSync } from 'node:fs';

const pollIntervalMs = 50;

export function isPending(file: string) {
  const pending = process.env.DOCS_KIT_PENDING;

  return !!pending && existsSync(pending) && !existsSync(file);
}

export function waitForInput(file: string) {
  if (!isPending(file)) {
    return undefined;
  }

  return new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      if (!isPending(file)) {
        clearInterval(timer);
        resolve();
      }
    }, pollIntervalMs);
  });
}
