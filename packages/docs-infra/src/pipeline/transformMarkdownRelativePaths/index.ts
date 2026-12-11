// This is the export format expected by a remark plugin.

import { transformMarkdownRelativePaths } from './transformMarkdownRelativePaths';

// eslint-disable-next-line docs-infra-conventions/named-exports -- Preserve the existing public default export for consumers.
export default transformMarkdownRelativePaths;
