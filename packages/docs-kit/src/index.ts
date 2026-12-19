export * from './code/CodeBlock.js';

export * from './demo/Demo.js';

export { exportDemo } from './demo/exportDemo.js';

export * from './reference/Reference.js';

export type * from './reference/types.js';

export * from './search/useSearch.js';

export function Subtitle({ children }: { children: React.ReactNode }) {
  return children;
}

export function Meta() {
  return null;
}
