import type { SearchPage } from './searchTypes.js';

function requireLoader(): SearchPage[] {
  // withDocs finds this file by the package specifier in this message. Keep it.
  throw new Error('Wrap next.config with withDocs to load @mui/internal-docs-kit/search-index.');
}

export default requireLoader();
