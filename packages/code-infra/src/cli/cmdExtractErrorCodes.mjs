/* eslint-disable no-console */

import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import { DEFAULT_ERROR_CODES_PATH, resolveErrorCodes } from '../utils/babel.mjs';
import { markFn, measureFn } from '../utils/build.mjs';

/**
 * @typedef {Partial<import('../utils/extractErrorCodes.mjs').Args> & { path?: string }} Args
 */

export default /** @type {import('yargs').CommandModule<{}, Args>} */ ({
  command: 'extract-error-codes',
  describe: 'Extracts error codes from package(s).',
  builder(yargs) {
    return yargs
      .option('path', {
        type: 'string',
        describe:
          'Output JSON relative to the workspace. Prefix with ./ or ../ for a path relative to the current directory.',
        requiresArg: true,
      })
      .option('errorCodesPath', {
        type: 'string',
        deprecated: 'Use --path instead.',
        describe: 'Alias of --path, which takes precedence.',
        requiresArg: true,
      })
      .option('detection', {
        type: 'string',
        describe: `Detection strategy (defaults to opt-out). Without a path, writes ${DEFAULT_ERROR_CODES_PATH} in the workspace.`,
        choices: ['opt-in', 'opt-out'],
      })
      .option('skip', {
        type: 'array',
        describe: 'List of package names to skip.',
        default: [],
      });
  },
  async handler(args) {
    const cwd = process.cwd();
    const workspaceDir = await findWorkspaceDir(cwd);
    if (!workspaceDir) {
      throw new Error('Workspace directory not found');
    }
    const errorCodes = await resolveErrorCodes(
      workspaceDir,
      cwd,
      args.path ?? args.errorCodesPath,
      args.detection,
    );
    if (!errorCodes) {
      throw new Error(
        'Pass --path or --detection, or set code-infra.build.error-codes in the workspace package.json.',
      );
    }
    const commandName = /** @type {string} */ (args._[0]);
    await markFn(commandName, async () => {
      const module = await import('../utils/extractErrorCodes.mjs');
      await module.default({ ...args, ...errorCodes });
    });
    console.log(
      `✅ Extracted error codes in ${(measureFn(commandName).duration / 1000.0).toFixed(3)}s`,
    );
  },
});
