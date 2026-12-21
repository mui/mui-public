import type { SearchPage } from '@mui/internal-docs-kit';

export function navigation(pages: SearchPage[]) {
  return {
    Guides: pages
      .filter((page) => page.url !== '/' && page.audience !== 'private')
      .sort((a, b) => a.title.localeCompare(b.title))
      .map(({ title, url, tags }) => ({ title, url, tags })),
  };
}
