import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { escapePath, glob } from 'tinyglobby';
import { watch } from 'chokidar';
import { writeChanged } from './writeChanged.js';
import { parsePage, mdxToMarkdown } from '../mdx/markdown.js';
import { generateSearch, headingTree, pageUrl, slugify } from '../search/generateSearch.js';
import { normalizeConfig } from './config.js';
import type { DocsConfig, NormalizedConfig, SourcePage } from './config.js';
import { createTypeGenerator } from '../reference/extract.js';
import type { ReferenceGeneration } from '../reference/types.js';

const routeGroup = /(^|\/)\([^/()|]+\)(?=\/|$)/g;

async function readPages(
  config: NormalizedConfig,
  cache: Map<string, SourcePage>,
  changed?: Set<string>,
) {
  const patterns = config.include.map((pattern) => pattern.replace(routeGroup, escapePath));
  const files = await glob(patterns, { cwd: config.root, absolute: true });

  return Promise.all(
    files.sort().map(async (file) => {
      const cached = cache.get(file);

      if (cached && !changed?.has(file)) {
        return cached;
      }

      const source = await readFile(file, 'utf8');
      const tree = parsePage(source, file);
      const url = config.pageUrl?.(file) ?? pageUrl(config.root, file);
      const { references } = headingTree(tree, url, config.slugifyHeading ?? slugify);

      const page = {
        file,
        source,
        tree,
        url,
        references: references.map((ref) => ({
          ...ref,
          url,
          file,
          anchor: ref.heading?.url.split('#')[1],
        })),
      };

      cache.set(file, page);

      return page;
    }),
  );
}

async function writeMarkdown(
  config: NormalizedConfig,
  pages: SourcePage[],
  modules: ReferenceGeneration['modules'],
) {
  const snapshots = new Map(Object.entries(modules));

  const output = await Promise.all(
    pages.map(async (page) => {
      const plugins = config.markdownPlugins?.({ file: page.file, pages }) ?? [];

      const result = await mdxToMarkdown(page.source, page.file, {
        ...config,
        tree: page.tree,
        snapshots,
        remarkPlugins: plugins,
      });

      return { ...page, ...result };
    }),
  );

  if (config.markdown) {
    await config.markdown({ pages: output, writeChanged });

    return;
  }

  const directory = path.join(config.root, 'public');
  await Promise.all(
    output.map((page) => writeChanged(path.join(directory, `${page.url}.md`), page.markdown)),
  );
  await writeChanged(
    path.join(directory, 'llms.txt'),
    `${output.map((page) => `- [${page.title}](${page.url}.md)`).join('\n')}\n`,
  );
}

interface GenerateOptions {
  mode?: 'all' | 'types';
  watchMode?: 'once' | 'watch';
  startup?: 'progressive' | 'complete';
}

export async function generate(
  options: DocsConfig,
  { mode = 'all', watchMode = 'once', startup = 'complete' }: GenerateOptions = {},
) {
  const config = normalizeConfig(options, options.root);
  const cache = new Map<string, SourcePage>();

  const types = createTypeGenerator({
    root: config.root,
    outputDir: config.generatedDir,
    types: config.types ?? {},
  });

  const searchFile = path.join(config.generatedDir, 'search.json');
  let pages = await readPages(config, cache);

  if (startup === 'progressive' && mode === 'all' && !existsSync(searchFile)) {
    const navigation = generateSearch({ ...config, scope: 'pages' }, pages);
    await writeChanged(searchFile, JSON.stringify(navigation));
  }

  async function update(changed?: string[]) {
    if (changed?.some((file) => file.endsWith('.mdx'))) {
      pages = await readPages(config, cache, new Set(changed));
    }

    const refs = pages.flatMap((page) => page.references);

    const result: ReferenceGeneration = refs.length
      ? await types.generate(
          changed?.filter((file) => !file.endsWith('.mdx')),
          refs,
        )
      : { links: {}, modules: {}, files: [] };

    await writeChanged(path.join(config.generatedDir, 'links.json'), JSON.stringify(result.links));

    if (mode !== 'types') {
      const sitemap = generateSearch(config, pages, result.links, result.modules);
      await writeChanged(searchFile, JSON.stringify(sitemap));

      if (watchMode === 'once') {
        await writeMarkdown(config, pages, result.modules);
      }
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
