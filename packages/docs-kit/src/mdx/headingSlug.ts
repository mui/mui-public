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

export function createHeadingSlugger() {
  const counts = new Map<string, number>();

  return (node: Heading) => {
    const text = toString(node);
    const match = node.depth > 1 ? HEADING_TAG.exec(text) : null;
    const title = match ? text.slice(0, match.index) : text;
    const explicit = node.data?.hProperties?.id;

    if (typeof explicit === 'string' || typeof explicit === 'number') {
      const id = String(explicit);
      counts.set(id, 0);

      return { title, id, tag: match?.[1] };
    }

    const base = slugify(title);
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
