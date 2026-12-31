import { parseSync } from 'rolldown/utils';
import type { ESTree, ParserOptions } from 'rolldown/utils';

export function parseProgram(
  file: string,
  source: string,
  options?: ParserOptions,
): ESTree.Program {
  const { program, errors } = parseSync(file, source, options);

  if (errors.length) {
    throw new Error(`${file}: ${errors[0].message}`);
  }

  return program;
}
