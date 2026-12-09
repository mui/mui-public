import type { Metadata } from 'next';

/**
 * A section of a page in the sitemap.
 */
export interface SitemapSection {
  title: string;
  children?: Record<string, SitemapSection>;
}

/**
 * The data of a component part in the sitemap.
 */
export interface SitemapPart {
  props?: string[];
  dataAttributes?: string[];
  cssVariables?: string[];
  parameters?: (string | string[])[];
  returns?: string[];
}

/**
 * The data of an exported function or component in the sitemap.
 */
export interface SitemapExport {
  props?: string[];
  dataAttributes?: string[];
  cssVariables?: string[];
}

/**
 * The data of a page in the sitemap.
 */
export interface SitemapPage {
  title?: string;
  slug: string;
  path: string;
  description?: string;
  keywords?: string[];
  sections?: Record<string, SitemapSection>;
  parts?: Record<string, SitemapPart>;
  exports?: Record<string, SitemapExport>;
  types?: string[];
  tags?: string[];
  skipDetailSection?: boolean;
  audience?: Audience;
  index?: boolean;
  /**
   * The title of the route-group section this page is listed under in a grouped index, for
   * example, `Components`.
   * It's resolved from the page's route group.
   * It's `null` for a page in a flat index or with no route group, so the field is always
   * present.
   * Use it to group or facet search results.
   */
  section: string | null;
  image?: {
    url: string;
    alt?: string;
  };
}

/**
 * A route-group section heading in a grouped index. See `SitemapSectionData.sections`.
 * It maps a Next.js route group to the human-editable heading its pages are listed under.
 */
export interface PageIndexSection {
  /** The route group this section collects, for example, `(components)`. */
  group: string;
  /** The human-editable heading text shown for the section. */
  title: string;
  /** The heading depth of the section title. By default, it's `2` (`##`). */
  depth?: number;
}

/**
 * The data of a section in the sitemap.
 */
export interface SitemapSectionData {
  title: string;
  prefix: string;
  pages: SitemapPage[];
  /**
   * The ordered route-group sections when the index is grouped, that is, its `##` subtitles.
   * Search uses them to recover the sections a page belongs to.
   * It's an empty array for a flat index, so the field is always present.
   */
  sections: PageIndexSection[];
  /** The heading of the detail-region wrapper in a grouped index. By default, it's `Details`. */
  detailsSectionTitle?: string;
}

/**
 * The Orama schema property types.
 * See [Schema properties and types](https://docs.orama.com/docs/orama-js/usage/create#schema-properties-and-types).
 */
export type OramaSchemaType =
  'string' | 'number' | 'boolean' | 'string[]' | 'number[]' | 'boolean[]' | `vector[${number}]`;

/**
 * The sitemap: the search schema and the data of each section.
 */
export interface Sitemap {
  schema: Record<string, OramaSchemaType>;
  data: Record<string, SitemapSectionData>;
}

export type Audience = 'private' | 'introductory' | 'intermediate' | 'advanced' | 'business';

/**
 * The page metadata type, extending the Next.js `Metadata`.
 *
 * It adds the `audience` field under `other`, using the WHATWG MetaExtensions `audience` meta
 * name.
 * All standard Next.js metadata fields, such as `title`, `description`, and `openGraph`,
 * remain available.
 *
 * @see https://nextjs.org/docs/app/api-reference/functions/generate-metadata#metadata-fields
 */
export type NextMetadata = Metadata & {
  other?: {
    /**
     * The principal intended audience of the page.
     * It uses the WHATWG MetaExtensions `audience` meta name.
     *
     * When it's omitted, the page is public and intended for all audiences.
     *
     * - `'private'`: an internal page, not intended for public consumption.
     *   Pair it with `robots: { index: false }` to exclude it from public indexing.
     * - `'introductory'`: content aimed at beginners.
     * - `'intermediate'`: content aimed at intermediate users.
     * - `'advanced'`: content aimed at advanced users.
     * - `'business'`: content aimed at prospective customers and decision-makers, for example,
     *   marketing pages, pricing, and product overviews.
     *
     * @see https://wiki.whatwg.org/wiki/MetaExtensions
     * @see https://brittlebit.org/specifications/html-meta-audience/specification-for-html-meta-element-with-name-value-audience.html
     */
    audience?: Audience;
    [key: string]: unknown;
  };
};
