export interface SearchPage {
  title: string;
  slug: string;
  url: string;
  group?: string;
  description?: string;
  keywords?: string | string[];
  tags?: string[];
  audience?: string;
  sections: SearchHeading[];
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
