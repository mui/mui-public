import type { Root } from 'mdast';
import { unified } from 'unified';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';

const parser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);

export function parsePage(source: string, file: string): Root {
  return parser.parse({ value: source, path: file });
}
