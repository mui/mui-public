// This is the export format expected by a remark plugin.

import { transformMarkdownCode } from './transformMarkdownCode';

// eslint-disable-next-line docs-infra-conventions/named-exports -- Preserve the existing public default export for consumers.
export default transformMarkdownCode;
export type { TransformMarkdownCodeOptions } from './transformMarkdownCode';
