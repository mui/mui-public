import { existsSync } from 'node:fs';
import path from 'node:path';
import { watch } from 'chokidar';
import { writeChanged } from './writeChanged.js';
import { readPages } from './pages.js';
import type { SourcePage } from './pages.js';
import { generateSearch } from '../search/generateSearch.js';
import { normalizeConfig } from './config.js';
import type { DocsConfig } from './config.js';
import type { ReferenceGeneration } from '../reference/types.js';

interface GenerateOptions {
  mode?: 'docs' | 'types';
  watchMode?: 'once' | 'watch';
  startup?: 'progressive' | 'complete';
}

export async function generate(
  options: DocsConfig,
  { mode = 'docs', watchMode = 'once', startup = 'complete' }: GenerateOptions = {},
) {
  const config = normalizeConfig(options, options.root);
  const cache = new Map<string, SourcePage>();

  let previousWarning = '';

  function warnMissingPages(message: string) {
    if (message && message !== previousWarning) {
      console.warn(message);
    }

    previousWarning = message;
  }

  const searchConfig = {
    ...config,
    reportMissingPages: watchMode === 'watch' ? warnMissingPages : undefined,
  };

  const searchFile = path.join(config.generatedDir, 'search.json');
  let pages = await readPages(config, cache);

  if (startup === 'progressive' && mode === 'docs' && !existsSync(searchFile)) {
    const navigation = generateSearch({ ...searchConfig, scope: 'pages' }, pages);
    await writeChanged(searchFile, JSON.stringify(navigation));
  }

  const { createTypeGenerator } = await import('../reference/extract.js');

  const types = createTypeGenerator({
    root: config.root,
    outputDir: config.generatedDir,
    types: config.types ?? {},
  });

  let previous: { key: string; result: ReferenceGeneration } | undefined;

  async function update(changed?: string[]) {
    if (changed?.some((file) => file.endsWith('.mdx'))) {
      pages = await readPages(config, cache, new Set(changed));
    }

    const files = changed?.filter((file) => !file.endsWith('.mdx'));
    const references = pages.flatMap((page) => page.references);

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
      const sitemap = generateSearch(searchConfig, pages, result.links, result.modules);
      await writeChanged(searchFile, JSON.stringify(sitemap));
    }

    return result.files;
  }

  const files = await update();

  if (watchMode === 'once') {
    return undefined;
  }

  const source = path.resolve(config.root, 'src/app');

  const watcher = watch(
    [...files, source, path.resolve(config.root, config.types?.tsconfig ?? 'tsconfig.json')],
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
    if (event.endsWith('Dir') || (file.startsWith(source + path.sep) && !file.endsWith('.mdx'))) {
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
