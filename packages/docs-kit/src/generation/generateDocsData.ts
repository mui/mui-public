import { existsSync } from 'node:fs';
import path from 'node:path';
import { watch } from 'chokidar';
import { writeChanged } from './writeChanged.js';
import { addSearchApi, readPages } from '../search/generateSearch.js';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig } from '../docsConfig.js';
import type { ReferenceGeneration } from '../reference/referenceTypes.js';

interface GenerateDocsDataOptions {
  /** Generate search and API data by default. Use types for API data alone. */
  mode?: 'docs' | 'types';

  /** Run once or return a watcher for listed pages and TypeScript dependencies. */
  watchMode?: 'once' | 'watch';

  /** On a clean start, progressive mode writes page search results before API extraction. */
  startup?: 'progressive' | 'complete';
}

export async function generateDocsData(
  options: DocsConfig,
  { mode = 'docs', watchMode = 'once', startup = 'complete' }: GenerateDocsDataOptions = {},
) {
  const config = normalizeConfig(options, options.root);
  const searchFile = path.join(config.generatedDir, 'search.json');
  let sources = await readPages(config);
  const pageFiles = new Set(sources.flatMap(({ file }) => file ?? []));

  if (startup === 'progressive' && mode === 'docs' && !existsSync(searchFile)) {
    await writeChanged(searchFile, JSON.stringify(sources.map(({ page }) => page)));
  }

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
      await writeChanged(
        path.join(config.generatedDir, 'links.json'),
        JSON.stringify(result.links),
      );
      previous = { key, result };
    }

    const { result } = previous;

    if (mode === 'docs') {
      const search = addSearchApi(sources, config.generatedDir, result.links, result.modules);
      await writeChanged(searchFile, JSON.stringify(search));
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
  let running = false;

  async function drain() {
    if (running || watcher.closed || !pending.size) {
      return;
    }

    running = true;
    const changes = [...pending];
    pending.clear();

    try {
      const dependencies = await update(changes);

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
