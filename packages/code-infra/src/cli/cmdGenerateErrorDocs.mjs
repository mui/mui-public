/* eslint-disable no-console */

/**
 * @typedef {import('../utils/errorCodesMarkdown.mjs').Args} Args
 */

export default /** @type {import('yargs').CommandModule<{}, Args>} */ ({
  command: 'generate-error-docs',
  describe: 'Writes the error code map as markdown, one section per code, for the bundled docs.',
  builder(yargs) {
    return yargs
      .option('errorCodesPath', {
        type: 'string',
        describe: 'The json file with the error codes, as written by `extract-error-codes`.',
        demandOption: true,
      })
      .option('out', {
        type: 'string',
        describe: 'The markdown file to write, for example `published-docs/errors.md`.',
        demandOption: true,
      });
  },
  async handler(args) {
    const { default: generateErrorDocs } = await import('../utils/errorCodesMarkdown.mjs');
    const { count } = await generateErrorDocs(args);
    console.log(`📝 Wrote ${count} error code${count === 1 ? '' : 's'} to "${args.out}"`);
  },
});
