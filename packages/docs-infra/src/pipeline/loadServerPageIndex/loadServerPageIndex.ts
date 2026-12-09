import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { markdownToMetadata } from '../syncPageIndex/metadataToMarkdown';
import { withFileCache } from '../cacheUtils';
import type { FileCacheRef } from '../cacheUtils';
import { enrichPageIndex } from './enrichPageIndex';
import { resolvePageIndexCacheKey, PAGE_INDEX_CACHE_NAMESPACE } from './resolvePageIndexCacheKey';
import type { SitemapSectionData } from '../../createSitemap/types';

/**
 * Options for `createLoadServerPageIndex()`.
 */
export interface CreateLoadServerPageIndexOptions {
  /**
   * The root context directory for resolving relative paths.
   * Defaults to `process.cwd()`.
   */
  rootContext?: string;
  /**
   * Directory for the SHA-256-validated JSON cache of parsed page indexes.
   *
   * When set, a read first checks the page-index cache in `cacheDir`. On a hash
   * match, it returns the cached data and skips the Markdown parse. On a miss, it
   * parses, writes the cache, and returns. When unset, no cache is read or written.
   */
  cacheDir?: string;
}

/**
 * A function that loads page index data from a Markdown file.
 */
export type LoadServerPageIndex = (filePath: string) => Promise<SitemapSectionData | null>;

/**
 * Loads page index data from a Markdown file.
 * It uses `process.cwd()` as the root context for resolving relative paths.
 */
export const loadServerPageIndex: LoadServerPageIndex = createLoadServerPageIndex();

/**
 * Creates a `loadServerPageIndex()` function with custom options.
 *
 * The returned `LoadServerPageIndex` function:
 * 1. Reads the Markdown file from the provided file path
 * 2. Returns a cached `SitemapSectionData` when `cacheDir` is set and the Markdown is unchanged
 * 3. Otherwise parses the Markdown to extract metadata with `markdownToMetadata()`
 * 4. Enriches the metadata with a prefix and title derived from the file path
 * 5. Pre-populates the cache (when `cacheDir` is set) for the next cold read
 *
 * @param options - Configuration options for the loader
 */
export function createLoadServerPageIndex(
  options: CreateLoadServerPageIndexOptions = {},
): LoadServerPageIndex {
  const rootContext = options.rootContext ?? process.cwd();
  const { cacheDir } = options;

  return function loadPageIndex(filePath: string): Promise<SitemapSectionData | null> {
    // Convert file:// URLs to proper file system paths for reading the file.
    // Using fileURLToPath handles Windows drive letters correctly (e.g., file:///C:/... → C:\...)
    const absolutePath = filePath.startsWith('file://') ? fileURLToPath(filePath) : filePath;

    const cacheRef: FileCacheRef | undefined = cacheDir
      ? {
          cacheDir,
          namespace: PAGE_INDEX_CACHE_NAMESPACE,
          cacheKey: resolvePageIndexCacheKey(absolutePath, rootContext),
        }
      : undefined;

    // The cache stores the enriched read-model keyed by the markdown hash, so a hit skips the
    // markdownToMetadata parse.
    return withFileCache({
      ref: cacheRef,
      readOrigin: () => fs.readFile(absolutePath, 'utf-8'),
      getCacheContent: (markdownContent) => markdownContent,
      processor: async (markdownContent) => {
        const metadata = await markdownToMetadata(markdownContent);
        if (!metadata) {
          return null;
        }
        return enrichPageIndex(metadata, absolutePath, rootContext);
      },
    });
  };
}
