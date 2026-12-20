export interface Sitemap {
  data: Record<string, { pages: SitemapPage[] }>;
}

export interface SitemapPage {
  title: string;
  slug: string;
  path: string;
  url: string;
  description?: string;
  keywords?: string | string[];
  tags?: string[];
  audience?: string;
  sections?: SearchHeading[];
  parts?: SearchPart[];
  types?: Record<string, string[] | undefined>;
}

interface SearchHeading {
  title: string;
  url: string;
  tags?: string[];
  children: SearchHeading[];
}

interface SearchPart {
  title: string;
  url: string;
  props?: Record<string, string | undefined>;
  dataAttributes?: Record<string, string | undefined>;
  cssVariables?: Record<string, string | undefined>;
  parameters?: Record<string, string | undefined>;
}
