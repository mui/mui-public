export function escapeHtmlId(str: string): string {
  return str
    .replace(/[^a-zA-Z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The id of a file's diff card, which deep links point at with `#<id>`. */
export function getFileAnchorId(path: string): string {
  return `file-${escapeHtmlId(path)}`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function scrollToHash(): void {
  const { hash } = window.location;
  if (hash) {
    window.location.hash = '';
    window.location.hash = hash;
  }
}
