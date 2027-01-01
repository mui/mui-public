import path from 'node:path';
import { watch } from 'chokidar';
import { writeChanged } from './writeChanged.js';
import { addSearchApi, readPages } from '../search/generateSearch.js';
import { checkReferences, readReferences, writeReferences } from '../reference/referenceFiles.js';
import { writeSnapshot } from '../reference/readSnapshot.js';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';
import type { ReferenceGeneration } from '../reference/referenceTypes.js';

interface PrepareDocsDataOptions {
  /** Generate search and API data by default. Use types for API data alone. */
  mode?: 'docs' | 'types';
}

interface GenerateDocsDataOptions extends PrepareDocsDataOptions {
  /** Run once or return a watcher for listed pages and TypeScript dependencies. */
  watchMode?: 'once' | 'watch';
}

type LinkedReferences = Pick<ReferenceGeneration, 'links' | 'modules'>;

function writeLinks(config: NormalizedConfig, links: LinkedReferences['links']) {
  return writeChanged(path.join(config.generatedDir, 'links.json'), JSON.stringify(links));
}

function writeSearch(
  config: NormalizedConfig,
  sources: Awaited<ReturnType<typeof readPages>>,
  { links, modules }: LinkedReferences,
) {
  const search = addSearchApi(sources, config.generatedDir, links, modules);

  return writeChanged(path.join(config.generatedDir, 'search.json'), JSON.stringify(search));
}

/** Builds the data for the loaders from the pages and the committed API data. */
export async function prepareDocsData(
  options: DocsConfig,
  { mode = 'docs' }: PrepareDocsDataOptions = {},
) {
  const config = normalizeConfig(options, options.root);
  const sources = await readPages(config);

  const result = await readReferences(
    config.referenceDir,
    sources.flatMap((source) => source.references),
  );

  await Promise.all([
    ...Object.entries(result.modules).map(([of, snapshot]) =>
      writeSnapshot(config.generatedDir, of, snapshot),
    ),
    writeLinks(config, result.links),
    mode === 'docs' && writeSearch(config, sources, result),
  ]);
}

/** Fails when the committed API data doesn't match the types. */
export async function checkDocsData(options: DocsConfig) {
  const { createTypeGenerator } = await import('../reference/createTypeGenerator.js');
  const config = normalizeConfig(options, options.root);
  const sources = await readPages(config);

  const { modules } = await createTypeGenerator({
    root: config.root,
    types: config.types ?? {},
    references: sources.flatMap((source) => source.references),
  }).generate();

  await checkReferences(config.referenceDir, modules);
}

export async function generateDocsData(
  options: DocsConfig,
  { mode = 'docs', watchMode = 'once' }: GenerateDocsDataOptions = {},
) {
  const config = normalizeConfig(options, options.root);

  if (watchMode === 'watch') {
    // Serve the committed data at once. Extraction below reports or repairs any problem with it.
    await prepareDocsData(options, { mode }).catch(() => {});
  }

  let sources = await readPages(config);
  const pageFiles = new Set(sources.flatMap(({ file }) => file ?? []));

  const { createTypeGenerator } = await import('../reference/createTypeGenerator.js');

  const types = createTypeGenerator({
    root: config.root,
    outputDir: config.generatedDir,
    types: config.types ?? {},
  });

  let previous: { key: string; result: ReferenceGeneration } | undefined;

  async function update(changed?: string[]) {
    if (changed?.some((file) => pageFiles.has(file))) {
      sources = await readPages(config, { sources, changed: new Set(changed) });
    }

    const files = changed?.filter((file) => !pageFiles.has(file));
    const references = sources.flatMap((source) => source.references);

    const key = JSON.stringify(
      references.map(({ of, name, part, url, anchor }) => [of, name, part, url, anchor]),
    );

    if (files?.length || previous?.key !== key) {
      previous = undefined;
      const result = await types.generate(files, references);
      await writeReferences(config.referenceDir, result.modules);
      await writeLinks(config, result.links);
      previous = { key, result };
    }

    const { result } = previous;

    if (mode === 'docs') {
      await writeSearch(config, sources, result);
    }

    return result.files;
  }

  const files = await update();

  if (watchMode === 'once') {
    return undefined;
  }

  const watcher = watch(
    [...files, ...pageFiles, path.resolve(config.root, config.types?.tsconfig ?? 'tsconfig.json')],
    { ignoreInitial: true },
  );

  const pending = new Set<string>();
  const unprocessed = new Set<string>();
  let running = false;

  async function drain() {
    if (running || watcher.closed || !pending.size) {
      return;
    }

    running = true;

    // Changes from a failed update are sent again with the next one.
    for (const file of pending) {
      unprocessed.add(file);
    }

    pending.clear();

    try {
      const dependencies = await update([...unprocessed]);
      unprocessed.clear();

      if (!watcher.closed) {
        watcher.add(dependencies);
      }
    } catch (error) {
      console.error(error);
    } finally {
      running = false;

      if (pending.size) {
        void drain();
      }
    }
  }

  const debounceMs = 40;
  let timer: ReturnType<typeof setTimeout>;
  watcher.on('all', (event, file) => {
    if (event.endsWith('Dir')) {
      return;
    }

    pending.add(file);
    clearTimeout(timer);
    timer = setTimeout(drain, debounceMs);
  });
  await new Promise<void>((resolve) => {
    watcher.once('ready', resolve);
  });

  return watcher;
}
