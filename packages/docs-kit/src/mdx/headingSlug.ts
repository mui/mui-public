import type { Heading } from 'mdast';
import { toString } from 'mdast-util-to-string';

const HEADING_TAG = /\s+\[(New|Preview)\]\s*$/;
const SLUG_LOCALE = 'en';

export function slugify(title: string) {
  return (
    title
      .toLocaleLowerCase(SLUG_LOCALE)
      .replace(/['’‘/]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'section'
  );
}

export interface HeadingContext {
  title: string;
  depth: number;
  /** Titles of the enclosing headings, outermost first. */
  parents: string[];
}

export type GetHeadingId = (heading: HeadingContext) => string | undefined;

export function createHeadingSlugger(getHeadingId?: GetHeadingId) {
  const counts = new Map<string, number>();
  const stack: { title: string; depth: number }[] = [];

  return (node: Heading) => {
    const text = toString(node);
    const match = node.depth > 1 ? HEADING_TAG.exec(text) : null;
    const title = match ? text.slice(0, match.index) : text;

    while (stack.length > 0 && stack[stack.length - 1].depth >= node.depth) {
      stack.pop();
    }

    const parents = stack.map((heading) => heading.title);
    stack.push({ title, depth: node.depth });
    const explicit = node.data?.hProperties?.id;

    if (typeof explicit === 'string' || typeof explicit === 'number') {
      const id = String(explicit);
      counts.set(id, 0);

      return { title, id, tag: match?.[1] };
    }

    const base = getHeadingId?.({ title, depth: node.depth, parents }) || slugify(title);
    let id = base;
    let suffix = counts.get(base) ?? 0;

    while (counts.has(id)) {
      suffix += 1;
      id = `${base}-${suffix}`;
    }

    counts.set(base, suffix);
    counts.set(id, 0);

    return { title, id, tag: match?.[1] };
  };
}
