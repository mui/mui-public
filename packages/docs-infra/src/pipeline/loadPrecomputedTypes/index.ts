// This is the export format a webpack / Turbopack loader expects

import { loadPrecomputedTypes } from './loadPrecomputedTypes';

export type { LoaderOptions } from './loadPrecomputedTypes';

// eslint-disable-next-line docs-infra-conventions/named-exports -- Preserve the existing public default export for consumers.
export default loadPrecomputedTypes;
