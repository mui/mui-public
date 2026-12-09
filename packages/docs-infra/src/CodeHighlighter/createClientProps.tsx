import * as React from 'react';
import type {
  Code,
  CodeHighlighterBaseProps,
  CodeHighlighterClientProps,
  ContentProps,
  ContentFrameProps,
  ContentLoadingProps,
} from './types';
import type { CompressedFallback } from './fallbackFormat';
import { replaceUrlPrefix } from '../pipeline/loaderUtils/applyUrlPrefix';
import { resolveFallbackCritical } from './resolveFallbackCritical';

export interface CreateClientPropsOptions<T extends {}> extends CodeHighlighterBaseProps<T> {
  code?: Code;
  fallback?: React.ReactNode;
  skipFallback?: boolean;
  processedGlobalsCode?: Array<Code>;
  residualFallbacks?: CompressedFallback;
}

/**
 * Render the `ContentFrame` with the initial loading props, or `undefined` when no
 * frame applies (no `ContentFrame`, a skipped fallback, or no prepared fallback).
 */
export function createContentFrame<T extends {}>(
  props: Pick<CreateClientPropsOptions<T>, 'ContentFrame' | 'fallback' | 'skipFallback'>,
  children: React.ReactNode,
): React.ReactElement<ContentFrameProps<T>> | undefined {
  if (!props.ContentFrame || props.skipFallback) {
    return undefined;
  }

  if (!React.isValidElement<ContentLoadingProps<T>>(props.fallback)) {
    return undefined;
  }

  return <props.ContentFrame {...props.fallback.props}>{children}</props.ContentFrame>;
}

/**
 * Whether the deferred load waits for the reader: only under
 * `hiddenSourceLoad: 'interaction'`, for a block that starts collapsed with no
 * visible source.
 */
function resolveDeferredLoad<T extends {}>(
  props: CreateClientPropsOptions<T>,
  collapseToEmpty: boolean,
  initialExpanded: boolean,
): 'visible' | 'interaction' {
  if (props.hiddenSourceLoad !== 'interaction' || !props.loadPrecompute || initialExpanded) {
    return 'visible';
  }

  if (collapseToEmpty) {
    return 'interaction';
  }

  if (!React.isValidElement<ContentLoadingProps<T>>(props.fallback)) {
    return 'visible';
  }

  return props.fallback.props.focusedLines === 0 ? 'interaction' : 'visible';
}

/**
 * Assemble the props for the `'use client'` `CodeHighlighterClient` from the
 * server/isomorphic props: rewrite the top-level URL to its hosted form, pre-render
 * the `Content` element (functions can't cross the server-client boundary), and
 * forward the loading `fallback` and compressed `residualFallbacks`.
 */
export function createClientProps<T extends {}>(
  props: CreateClientPropsOptions<T>,
): CodeHighlighterClientProps {
  const highlightAfter = props.highlightAfter === 'stream' ? 'init' : props.highlightAfter;
  const enhanceAfter = props.enhanceAfter === 'stream' ? 'init' : props.enhanceAfter;

  // Resolve the staging `fallbackCritical` on every variant of both carriers before
  // they cross to the client: under `highlightAfter: 'init'` (not `collapseToEmpty`)
  // promote it over the plain `fallback` so the first paint is highlighted with no
  // decompression, and always strip it so it never reaches `Content`/`ContentLoading`
  // or bloats the payload. `code` and `precompute` are forwarded separately (the
  // client seeds its `code` state from `precompute`), so both must be resolved.
  const collapseToEmpty =
    props.collapseToEmpty ??
    (props.contentProps as { collapseToEmpty?: boolean } | undefined)?.collapseToEmpty ??
    false;

  const initialExpanded =
    props.initialExpanded ??
    (props.contentProps as { initialExpanded?: boolean } | undefined)?.initialExpanded ??
    false;
  const code = resolveFallbackCritical(props.code, highlightAfter, collapseToEmpty);
  const precompute = resolveFallbackCritical(props.precompute, highlightAfter, collapseToEmpty);

  // Rewrite the top-level URL before it leaves the server. The client never
  // receives `urlPrefix` (and shouldn't deal with `file://` URLs), so any
  // local URL must be translated to its hosted form here. Variant-level URLs
  // inside `code`/`precompute` are already rewritten upstream (by
  // `loadIsomorphicCodeVariant` on the server, or by the demo factory for precomputed
  // input).
  const url =
    props.urlPrefix && props.url ? replaceUrlPrefix(props.url, props.urlPrefix) : props.url;

  const contentProps = {
    ...props.contentProps,
    code: code || precompute,
    components: props.components,
    name: props.name,
    slug: props.slug,
    url,
    variantType: props.variantType,
    // Thread the render-time display flags into the content channel so both
    // `useCode`/`<Pre>` and the loading fallback honor them. A top-level prop
    // wins over one already present in `contentProps`.
    ...(props.collapseToEmpty !== undefined
      ? { collapseToEmpty: props.collapseToEmpty }
      : undefined),
    ...(props.initialExpanded !== undefined
      ? { initialExpanded: props.initialExpanded }
      : undefined),
    ...(props.initialDisabled !== undefined
      ? { initialDisabled: props.initialDisabled }
      : undefined),
  } as ContentProps<T>;

  return {
    frame: createContentFrame(props, null),
    url,
    code,
    precompute,
    loadPrecompute: props.loadPrecompute,
    deferredLoad: resolveDeferredLoad(props, collapseToEmpty, initialExpanded),
    components: props.components,
    variants: props.variants,
    variant: props.variant,
    fileName: props.fileName,
    initialVariant: props.initialVariant,
    defaultVariant: props.defaultVariant,
    highlightAfter: highlightAfter || 'idle',
    enhanceAfter: enhanceAfter || 'idle',
    skipFallback: props.skipFallback,
    controlled: props.controlled,
    editActivation: props.editActivation,
    residualFallbacks: props.residualFallbacks,
    name: props.name,
    slug: props.slug,
    // Use processedGlobalsCode if available, otherwise fall back to raw globalsCode
    globalsCode: props.processedGlobalsCode || props.globalsCode,

    // Note: it is important that we render components before passing them to the client
    // otherwise we will get an error because functions can't be serialized
    // On the client, in order to send data to these components, we have to set context
    fallback: props.fallback,
    children: <props.Content {...contentProps} />,
  };
}
