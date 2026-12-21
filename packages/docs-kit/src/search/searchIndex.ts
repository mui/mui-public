import type { SearchPage } from './searchTypes.js';

function requireLoader(): SearchPage[] {
  throw new Error('Wrap next.config with withDocs to load the search index.');
}

export default requireLoader();
