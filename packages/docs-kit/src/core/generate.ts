import { existsSync } from 'node:fs';
import path from 'node:path';
import { watch } from 'chokidar';
import { writeChanged } from './writeChanged.js';
import { readPages } from './pages.js';
import type { SourcePage } from './pages.js';
import { generateSearch } from '../search/generateSearch.js';
import { normalizeConfig } from './config.js';
import type { DocsConfig } from './config.js';
import { createTypeGenerator } from '../reference/extract.js';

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

  const types = createTypeGenerator({
    root: config.root,
    outputDir: config.generatedDir,
    types: config.types ?? {},
  });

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

  async function update(changed?: string[]) {
    if (changed?.some((file) => file.endsWith('.mdx'))) {
      pages = await readPages(config, cache, new Set(changed));
    }

    const result = await types.generate(
      changed?.filter((file) => !file.endsWith('.mdx')),
      pages.flatMap((page) => page.references),
    );

    await writeChanged(path.join(config.generatedDir, 'links.json'), JSON.stringify(result.links));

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
    if (running) {
      return;
    }

    running = true;
    const changes = [...pending];
    pending.clear();

    try {
      watcher.add(await update(changes));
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
