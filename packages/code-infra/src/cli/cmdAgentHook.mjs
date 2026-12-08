import { runStopLint } from './agentStopLint.mjs';

export default /** @type {import('yargs').CommandModule<{}, { format: string, "base-branch": string }>} */ ({
  command: 'agent-hook <name>',
  describe: 'Run a project hook for a coding agent',
  builder: (yargs) =>
    yargs
      .positional('name', {
        choices: ['stop-lint'],
        describe: 'Hook to run',
      })
      .option('format', {
        type: 'string',
        default: 'claude',
        describe: 'Agent hook format (claude, codex, antigravity)',
      })
      .option('base-branch', {
        type: 'string',
        default: 'master',
        describe: 'Remote branch to compare changed files against',
      }),
  handler: async ({ format, 'base-branch': baseBranch }) => {
    const feedback = runStopLint({ format, baseBranch });
    if (feedback) {
      process.stdout.write(`${JSON.stringify(feedback)}\n`);
    }
  },
});
