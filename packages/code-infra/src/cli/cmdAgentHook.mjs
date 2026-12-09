import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { minimatch } from 'minimatch';

const CLI_PATH = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));

/** @type {import('yargs').CommandModule} */
export default {
  command: 'agent-hook <command>',
  describe: 'Run agent lifecycle hooks.',
  builder(yargs) {
    return yargs
      .command({
        command: 'extract-error-codes',
        describe: 'Extract changed error messages and request one review continuation.',
        builder(command) {
          return command
            .option('error-codes-path', { type: 'string', demandOption: true })
            .option('source-glob', { type: 'string', demandOption: true })
            .option('detection', {
              type: 'string',
              choices: ['opt-in', 'opt-out'],
              default: 'opt-out',
            });
        },
        handler(args) {
          try {
            const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
            const isAntigravity = 'hookEventName' in input;

            if (input.stop_hook_active || input.continuationActive) {
              return;
            }

            if (isAntigravity && input.terminationReason !== 'NO_TOOL_CALL') {
              return;
            }

            const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            }).trim();

            const gitOptions = {
              cwd: root,
              encoding: /** @type {const} */ ('utf8'),
              stdio: /** @type {['ignore', 'pipe', 'pipe']} */ (['ignore', 'pipe', 'pipe']),
            };

            const changed = [
              ...execFileSync('git', ['diff', '--name-only', '-z', 'HEAD'], gitOptions).split('\0'),
              ...execFileSync(
                'git',
                ['ls-files', '--others', '--exclude-standard', '-z'],
                gitOptions,
              ).split('\0'),
            ];

            const sourceGlob = String(args.sourceGlob);

            if (!changed.some((file) => file && minimatch(file, sourceGlob, { dot: true }))) {
              return;
            }

            const codesPath = String(args.errorCodesPath);

            const absolutePath = path.resolve(root, codesPath);

            const before = fs.existsSync(absolutePath)
              ? fs.readFileSync(absolutePath, 'utf8')
              : undefined;

            execFileSync(
              process.execPath,
              [
                CLI_PATH,
                'extract-error-codes',
                '--errorCodesPath',
                codesPath,
                '--source-glob',
                sourceGlob,
                '--detection',
                String(args.detection),
              ],
              { cwd: root, stdio: 'pipe' },
            );

            const after = fs.existsSync(absolutePath)
              ? fs.readFileSync(absolutePath, 'utf8')
              : undefined;

            // Antigravity 1.5.27 omits continuationActive; unchanged output must terminate the loop.
            if (after === before) {
              return;
            }

            process.stdout.write(
              JSON.stringify({
                decision: isAntigravity ? 'continue' : 'block',
                reason: `Error-code extraction updated ${codesPath}. Review the diff: when a new code replaces a message whose arguments and meaning did not change, update the original entry instead and drop the new code.`,
              }),
            );
          } catch {
            // A failed extraction must not prevent an agent from stopping.
          }
        },
      })
      .demandCommand(1);
  },
  handler() {},
};
