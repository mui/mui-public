import { parseSync } from 'rolldown/utils';
import type { ESTree } from 'rolldown/utils';

export function parseProgram(file: string, source: string): ESTree.Program {
  const { program, errors } = parseSync(file, source);

  if (errors.length) {
    throw new Error(`${file}: ${errors[0].message}`);
  }

  return program;
}
