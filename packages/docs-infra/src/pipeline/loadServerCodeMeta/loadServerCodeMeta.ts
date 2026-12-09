import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { LoadCodeMeta, Code } from '../../CodeHighlighter/types';
import { resolveVariantPathsWithFs } from './resolveModulePathWithFs';
import { parseCreateFactoryCall } from '../parseCreateFactoryCall/parseCreateFactoryCall';
import { getFileNameFromUrl } from '../loaderUtils';

export interface CreateLoadCodeMetaOptions {
  // No options needed for simple path resolution
}

/**
 * Resolves variant paths from demo files.
 * It loads code metadata for demos, resolving the paths of the variants defined in the demo files.
 * It reads the demo file, parses it to find `createDemo()` calls with variants, and resolves the paths for those variants.
 * It returns a `Code` object mapping variant names to their resolved file URLs.
 */
export const loadServerCodeMeta = createLoadServerCodeMeta();

/**
 * Creates a `loadCodeMeta()` function that resolves variant paths from demo files.
 *
 * The returned `LoadCodeMeta` function:
 * 1. Parses the demo file to find `createDemo()` calls with variants
 * 2. Resolves all variant entry point paths with `resolveVariantPaths()`
 * 3. Returns a `Code` object mapping variant names to their resolved file URLs
 *
 * The `CodeHighlighter` component loads, parses, and transforms the variants
 * with `loadIsomorphicCodeVariant()`.
 *
 * @param options - Configuration options (unused)
 */
export function createLoadServerCodeMeta(_options: CreateLoadCodeMetaOptions = {}): LoadCodeMeta {
  return async function loadCodeMeta(url: string): Promise<Code> {
    // Convert file:// URL to proper file system path for reading the file
    // Using fileURLToPath handles Windows drive letters correctly (e.g., file:///C:/... → C:\...)
    const filePath = url.startsWith('file://') ? fileURLToPath(url) : url;

    // Read the source file to find createDemo calls
    const source = await readFile(filePath, 'utf-8');

    // Parse the source to find createDemo call with variants
    // Pass the original URL to parseCreateFactoryCall for cross-platform path handling
    const demoCall = await parseCreateFactoryCall(source, url);

    if (!demoCall || !demoCall.variants) {
      // Return empty code object if no variants found
      return {};
    }

    const code: Code = {};

    // Resolve all variant paths and get them as file URLs
    const resolvedVariantMap = await resolveVariantPathsWithFs(demoCall.variants || {});

    // Build Code object from the resolved variant map
    Array.from(resolvedVariantMap.entries()).forEach(([variantName, fileUrl]) => {
      const namedExport = demoCall.namedExports?.[variantName];
      code[variantName] = fileUrl;
      if (namedExport) {
        const { fileName } = getFileNameFromUrl(fileUrl);
        if (!fileName) {
          throw new Error(
            `Cannot determine fileName from URL "${fileUrl}" for variant "${variantName}". ` +
              `Please ensure the URL has a valid file extension.`,
          );
        }

        code[variantName] = { url: fileUrl, fileName, namedExport };
      }
      // TODO: will this cause loadVariantMeta not to run? Maybe we should always run it
    });

    return code;
  };
}
