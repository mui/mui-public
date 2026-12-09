import type * as React from 'react';
import { extractNameAndSlugFromUrl } from '../pipeline/loaderUtils';
import type { CreateDemoDataMeta, DemoData, DemoGlobalData, DemoGlobalProvider } from './types';

/**
 * Creates demo data for displaying code examples with syntax highlighting.
 * A variant is a different implementation style of the same component.
 * It returns a data object with the demo metadata and components, instead of a complete demo
 * component.
 * To create a complete demo component rather than only demo data, we recommend
 * `abstractCreateDemo()`.
 * @param url The source file location, from `import.meta.url`.
 * @param variants The variants of the component to render in the demo.
 * @param meta The additional metadata of the demo.
 */
export function createDemoDataWithVariants<
  T extends React.ComponentType<any> = React.ComponentType,
>(
  url: string,
  variants: { Default: T } | { [key: string]: T },
  meta?: CreateDemoDataMeta,
): DemoData<T> {
  if (!url.startsWith('file:')) {
    throw new Error(
      'createDemoData() requires the `url` argument to be a file URL. Use `import.meta.url` to get the current file URL.',
    );
  }

  if (!meta || (!meta.precompute && !meta.skipPrecompute)) {
    throw new Error(
      `createDemoData() was unable to precompute the code in ${url}. Ensure the createDemoData() function is called within a path used for demo indexes. This is typically app/**/demos/*/index.ts but may be overridden in next.config.js`,
    );
  }

  const precompute = meta.precompute;

  // Generate name and slug from URL if not provided in meta
  const generatedMeta = extractNameAndSlugFromUrl(url);
  const name = meta.name ?? generatedMeta.name;
  const slug = meta.slug ?? generatedMeta.slug;
  const displayName = meta?.displayName || `${name.replace(/ /g, '')}Demo`;

  return {
    name,
    slug,
    displayName,
    precompute,
    loadPrecompute: meta?.loadPrecompute,
    url,
    components: variants,
  };
}

/**
 * Creates demo data for displaying code examples with syntax highlighting.
 * It returns a data object with the demo metadata and components, instead of a complete demo
 * component.
 * To create a complete demo component rather than only demo data, we recommend
 * `abstractCreateDemo()`.
 * @param url The source file location, from `import.meta.url`.
 * @param component The component to render in the demo.
 * @param meta The additional metadata of the demo.
 */
export function createDemoData<T extends React.ComponentType<any> = React.ComponentType>(
  url: string,
  component: T,
  meta?: CreateDemoDataMeta,
): DemoData<T> {
  return createDemoDataWithVariants(url, { Default: component }, meta);
}

/**
 * Creates a demo data object for a global provider component with different variants.
 *
 * @param url The URL of the demo file.
 * @param globalProviders The variants of the global provider to render in the demo.
 * @param meta The additional metadata of the demo data.
 * @returns The demo data object.
 */
export function createDemoGlobalWithVariants(
  url: string,
  globalProviders: { [variant: string]: DemoGlobalProvider },
  meta?: CreateDemoDataMeta,
): DemoGlobalData {
  return createDemoDataWithVariants(url, globalProviders, meta);
}

/**
 * Creates a demo data object for a global provider component.
 *
 * @param url The URL of the demo file.
 * @param globalProvider The global provider to render in the demo.
 * @param meta The additional metadata of the demo data.
 * @returns The demo data object.
 */
export function createDemoGlobal(
  url: string,
  globalProvider: DemoGlobalProvider,
  meta?: CreateDemoDataMeta,
): DemoGlobalData {
  return createDemoGlobalWithVariants(url, { Default: globalProvider }, meta);
}
