import createMDX from '@next/mdx';
import { withDocs } from '@mui/internal-docs-kit/nextjs';
import docs from './docs-kit.config.mjs';

const withMDX = createMDX({
  options: {
    remarkPlugins: ['@mui/internal-docs-kit/remark'],
  },
});

export default withDocs(withMDX({ output: 'export', pageExtensions: ['mdx', 'ts', 'tsx'] }), docs);
