import * as React from 'react';
import type { LazyContentProps } from './types';

/**
 * Awaits a dynamic import and renders the component, as the server variant of
 * {@link LazyContent}.
 * Render it under a Suspense boundary, so React streams the `fallback` until the import
 * resolves, then streams the resolved component in.
 * It's a plain async render function with no Node-only imports, so it bundles harmlessly
 * with the client surface, where it never runs.
 *
 * Readiness is a client-side concern, because the swap and gate live on the client, so
 * there's no gate here.
 * The server path ignores `fallback` and `gate` on the shared props, because the parent
 * Suspense owns the fallback.
 */
export async function LazyContentServer<T extends {} = {}>({
  content,
  props,
}: LazyContentProps<T>): Promise<React.ReactElement> {
  const loaded = await content();
  const Component = loaded.default;
  const componentProps = (props ?? {}) as T;
  return <Component {...componentProps} />;
}
