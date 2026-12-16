/* eslint-disable no-console */

import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import { DEFAULT_ERROR_CODES_PATH, resolveErrorCodesPath } from '../utils/babel.mjs';
import { markFn, measureFn } from '../utils/build.mjs';

/**
 * @typedef {Partial<import('../utils/extractErrorCodes.mjs').Args>} Args
 */

export default /** @type {import('yargs').CommandModule<{}, Args>} */ ({
  command: 'extract-error-codes',
  describe: 'Extracts error codes from package(s).',
  builder(yargs) {
    return yargs
      .option('errorCodesPath', {
        type: 'string',
        describe:
          'Output JSON relative to the workspace. Prefix with ./ or ../ for a path relative to the current directory.',
        requiresArg: true,
      })
      .option('detection', {
        type: 'string',
        describe: `Detection strategy (defaults to opt-in). Without a path, writes ${DEFAULT_ERROR_CODES_PATH} in the workspace.`,
        choices: ['opt-in', 'opt-out'],
      })
      .option('skip', {
        type: 'array',
        describe: 'List of package names to skip.',
        default: [],
      });
  },
  async handler(args) {
    if (args.errorCodesPath === undefined && args.detection === undefined) {
      throw new Error('Pass --errorCodesPath or --detection to extract error codes.');
    }
    const cwd = process.cwd();
    const workspaceDir = await findWorkspaceDir(cwd);
    if (!workspaceDir) {
      throw new Error('Workspace directory not found');
    }
    const errorCodesPath = resolveErrorCodesPath(workspaceDir, cwd, args.errorCodesPath);
    const commandName = /** @type {string} */ (args._[0]);
    await markFn(commandName, async () => {
      const module = await import('../utils/extractErrorCodes.mjs');
      await module.default({ ...args, errorCodesPath });
    });
    console.log(
      `✅ Extracted error codes in ${(measureFn(commandName).duration / 1000.0).toFixed(3)}s`,
    );
  },
});
