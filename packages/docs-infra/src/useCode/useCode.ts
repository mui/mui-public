import * as React from 'react';

import { useCodeHighlighterContextOptional } from '../CodeHighlighter/CodeHighlighterContext';
import { useCodeContext } from '../CodeProvider/CodeContext';
import type { Code, ContentProps, SourceEnhancers } from '../CodeHighlighter/types';
import { useControlledCode } from '../CodeControllerContext';
import { extractNameAndSlugFromUrl } from '../pipeline/loaderUtils';
import { useVariantSelection } from './useVariantSelection';
import { useTransformManagement } from './useTransformManagement';
import { useFileNavigation } from './useFileNavigation';
import { useUIState } from './useUIState';
import { useCopyFunctionality } from './useCopyFunctionality';
import { useSourceEditing } from './useSourceEditing';
import { shouldHighlightForRender } from './useCodeUtils';
import type { UseCopierOpts } from '../useCopier';
import { hasSourceChanges } from '../CodeHighlighter/hasSourceChanges';

export type ActionSource = 'current' | 'initial';

export type UseCodeOpts = {
  preClassName?: string;
  copy?: UseCopierOpts;
  githubUrlPrefix?: string;
  initialVariant?: string;
  initialTransform?: string;
  /**
   * How the URL hash is removed when your users interact with file tabs:
   * - `'remove-hash'`: removes the entire hash.
   * - `'remove-filename'`: removes only the file name, and keeps the variant in the hash.
   *
   * By default, it's `'remove-hash'`.
   */
  fileHashMode?: 'remove-hash' | 'remove-filename';
  /**
   * When to save the hash variant to `localStorage`:
   * - `'on-load'`: saves it as soon as the page loads with a hash.
   * - `'on-interaction'`: saves it only when your users click a tab.
   * - `'never'`: never saves it.
   *
   * By default, it's `'on-interaction'`.
   */
  saveHashVariantToLocalStorage?: 'on-load' | 'on-interaction' | 'never';
  /**
   * The enhancer functions to apply to parsed HAST sources.
   * Enhancers receive the HAST root, the comments extracted from the source, and the file name.
   * They run asynchronously when the code changes.
   */
  sourceEnhancers?: SourceEnhancers;
  /**
   * Whether editing of the code block is disabled, even when a `CodeControllerContext` is
   * present.
   */
  disabled?: boolean;
  /**
   * Called when the code block is asked to expand its collapsed window.
   * Most importantly, the editor calls it when the caret navigates past the visible region,
   * for example, on <kbd>Arrow Up</kbd> at the top of a collapsed block.
   * It's called synchronously, *before* the expansion renders again, so a host can capture the
   * still-collapsed layout and engage a scroll anchor, for example, the
   * `anchorScroll('expand')` of `useCodeWindow()`.
   * This matches the timing of a click on the expand toggle.
   * Without it, keyboard-driven expansion would jump the viewport instead of smoothly anchoring
   * it.
   */
  onExpand?: () => void;
  /**
   * Whether to discard all controller-owned edits before a collapsed focused source expands.
   * The selected variant, file, and transform are preserved.
   */
  resetOnExpand?: boolean;
  /**
   * The source that copy and export actions use: the controlled source or the initial
   * repository source.
   * By default, it's `'current'`.
   */
  actionSource?: ActionSource;
  /**
   * The selected transform, for controlled mode.
   * When it's supplied, internal stored transform preferences don't override it.
   */
  selectedTransform?: string | null;
  /** Called when a transform is selected in controlled mode. */
  onSelectedTransformChange?: (transform: string | null) => void;
};

type UserProps<T extends {} = {}> = T & {
  name?: string;
  slug?: string;
};

export interface UseCodeResult<T extends {} = {}> {
  variants: string[];
  selectedVariant: string;
  selectVariant: (variant: string | null) => void;
  files: Array<{ name: string; slug?: string; component: React.ReactNode }>;
  selectedFile: React.ReactNode;
  selectedFileLines: number;
  /** The number of source lines the collapsed editor shows. */
  selectedFileFocusedLines: number;
  /** Whether the selected file has distinct collapsed and complete views. */
  selectedFileCollapsible: boolean;
  /** Whether collapsed editing uses a contiguous focused projection. */
  selectedFileHasFocusProjection: boolean;
  /** The canonical repository file name, before a transform renames the display. */
  selectedFileOriginalName: string | undefined;
  selectedFileName: string | undefined;
  /**
   * The URL of the selected file, derived from the selected variant's `url`, the file's name,
   * and its `relativeUrl` when set.
   * It's `undefined` when the variant has no `url`, or the URL can't be resolved.
   */
  selectedFileUrl: string | undefined;
  /**
   * The slug of the selected file.
   * It's always derived from the canonical, original file name, because transforms are a view
   * preference and don't produce separate slugs.
   * Use it to build permalinks, for example, `#${slug}`, that survive transform changes.
   */
  selectedFileSlug: string | undefined;
  selectFileName: (fileName: string) => void;
  allFilesSlugs: Array<{ fileName: string; slug: string; variantName: string }>;
  expanded: boolean;
  expand: () => void;
  setExpanded: (expanded: boolean) => void;
  copy: (event: React.MouseEvent<Element>) => Promise<void>;
  /**
   * Copies all files in the current variant to the clipboard as a Markdown snippet: a heading
   * and a fenced code block per file.
   */
  copyMarkdown: (event: React.MouseEvent<Element>) => Promise<void>;
  availableTransforms: string[];
  selectedTransform: string | null | undefined;
  selectTransform: (transformName: string | null) => void;
  /** Whether the surrounding controller owns edited source. */
  hasControlledEdits: boolean;
  /**
   * Whether edit mode is on.
   * By default, it's `true`.
   * It starts `false` when the block opts in through `initialDisabled`, per demo through the
   * `createDemo()` `meta`, or across a factory's demos through `createDemoFactory()`.
   * While it's `false`, the block renders read-only, and the live-editing engine isn't even
   * warmed.
   * Flip it with {@link setEditable}.
   * It's independent of `editActivation`, which governs *when* the engine loads once editing
   * is on, and of `disabled`, which turns editing off permanently.
   */
  editable: boolean;
  /**
   * Turns edit mode on or off.
   * It's `undefined` when the block can't be edited at all, because there's no
   * `CodeControllerContext` with `setCode` in scope, or editing is hard-`disabled`.
   * Render a toggle button only when it's defined.
   * Turning editing off keeps the reader's edits.
   * To discard them, use {@link reset}.
   */
  setEditable?: (editable: boolean) => void;
  /**
   * Replaces the source of the selected file, or of `fileName` when provided, in the
   * controlled code.
   * Internal hooks may pass additional arguments, such as the caret position or pre-parsed
   * HAST, that aren't part of the public contract.
   */
  setSource?: (source: string, fileName?: string) => void;
  /**
   * Clears the entire controlled code state back to `undefined`, discarding the edits across
   * **all variants and files** owned by the surrounding `CodeControllerContext`, not only the
   * selected file or variant.
   * It's available only when a `CodeControllerContext` with `setCode` is in scope and editing
   * isn't disabled.
   */
  reset?: () => void;
  /**
   * Fetches the block's data again on the client by rerunning the full variant loader.
   * It then swaps in the fresh result, keeping the current highlighted output visible until the
   * new tree lands (stale-while-revalidate).
   * It invalidates the pre-parsed HAST cache.
   * It's `undefined`, or does nothing, for a block with no `url` to fetch from, or with no
   * `CodeProvider` in scope.
   */
  refresh?: () => void;
  userProps: UserProps<T>;
}

export function useCode<T extends {} = {}>(
  contentProps: ContentProps<T>,
  opts?: UseCodeOpts,
): UseCodeResult<T> {
  const {
    copy: copyOpts,
    initialVariant,
    initialTransform,
    preClassName,
    fileHashMode = 'remove-hash',
    saveHashVariantToLocalStorage = 'on-interaction',
    sourceEnhancers,
    disabled,
    onExpand,
    resetOnExpand = false,
    actionSource = 'current',
    selectedTransform,
    onSelectedTransformChange,
  } = opts || {};

  // Safely try to get context values - will be undefined if not in context
  const context = useCodeHighlighterContextOptional();
  const codeContext = useCodeContext();
  const controllerContext = useControlledCode();

  // Merge enhancers from CodeProvider, CodeControllerContext, and useCode opts.
  // Provider enhancers run first so they match the order applied by
  // `loadPrecomputedCodeHighlighter` on the server, then controller and
  // per-call enhancers layer on top. This lets a single `<CodeProvider>`
  // configure the baseline (e.g., `@highlight` / `@focus` framing) while
  // individual `useCode` callers add demo-specific extras without losing the
  // shared defaults.
  // Hoist the optional controller member into a stable local so the memo's
  // inferred dependency matches the source dependency. `useControlledCode()`
  // always returns a fresh object, so `controllerContext` is never null but
  // changes identity every render; depending on the narrowed value keeps the
  // memo correct (and lets the compiler preserve the manual memoization).
  const controllerEnhancers = controllerContext?.sourceEnhancers;
  const mergedEnhancers = React.useMemo((): SourceEnhancers | undefined => {
    const enhancers: SourceEnhancers = [];
    if (codeContext.sourceEnhancers) {
      enhancers.push(...codeContext.sourceEnhancers);
    }
    if (controllerEnhancers) {
      enhancers.push(...controllerEnhancers);
    }
    if (sourceEnhancers) {
      enhancers.push(...sourceEnhancers);
    }
    return enhancers.length > 0 ? enhancers : undefined;
  }, [codeContext.sourceEnhancers, controllerEnhancers, sourceEnhancers]);

  // Context code can lag behind freshly seeded controller source.
  const controlledCode = controllerContext?.code;
  const effectiveCode = React.useMemo(() => {
    if (controlledCode && controlledCode !== context?.controlledCode) {
      return Object.fromEntries(
        Object.entries(controlledCode).filter((entry) => entry[1] != null),
      ) as Code;
    }
    return context?.code || contentProps.code || {};
  }, [controlledCode, context?.controlledCode, context?.code, contentProps.code]);
  const initialCode = contentProps.code ?? context?.initialCode ?? context?.code;

  // Memoize userProps with auto-generated name and slug if missing
  const userProps = React.useMemo((): UserProps<T> => {
    // Extract only the user-defined properties (T) from contentProps
    const {
      name: contentName,
      slug: contentSlug,
      code,
      components,
      url: contentUrl,
      // `collapseToEmpty` / `initialExpanded` are render-time display flags, not
      // user-facing props — strip them (rest siblings) so they don't leak into
      // the demo's props.
      collapseToEmpty: collapseToEmptyContentProp,
      initialExpanded: initialExpandedContentProp,
      ...userDefinedProps
    } = contentProps;
    // Get URL from context first, then fall back to contentProps
    const effectiveUrl = context?.url || contentUrl;

    let name = contentName;
    let slug = contentSlug;
    // Generate name and slug from URL if they're missing and we have a URL
    if ((!name || !slug) && effectiveUrl) {
      try {
        const generated = extractNameAndSlugFromUrl(effectiveUrl);
        name = name || generated.name;
        slug = slug || generated.slug;
      } catch {
        // If URL parsing fails, keep the original values (which might be undefined)
      }
    }

    return {
      ...userDefinedProps,
      name,
      slug,
    } as UserProps<T>;
  }, [contentProps, context?.url]);

  // Resolve the render-time display flags. They must come from `contentProps`
  // (threaded by the demo factory / `CodeHighlighter` / code transforms) rather
  // than `useCode` opts: the loading fallback derives its own copy from the same
  // `contentProps`, so a per-call opt would let the live render and the fallback
  // disagree.
  const collapseToEmpty = contentProps.collapseToEmpty === true;
  const initialExpanded = contentProps.initialExpanded === true;
  const initialDisabled = contentProps.initialDisabled === true;

  // Sub-hook: UI State Management (needs slug to check for relevant hash)
  const hashExpandRef = React.useRef<() => void>(() => {});
  const expandFromHash = React.useCallback(() => hashExpandRef.current(), []);
  const uiState = useUIState({
    initialExpanded,
    initialDisabled,
    mainSlug: userProps.slug,
    onExpand: expandFromHash,
  });

  // `useFileNavigation` consumes this value as controlled state so the
  // selected file survives transform renames and variant updates.
  const [selectedFileNameState, setSelectedFileNameState] = React.useState<string | undefined>(
    undefined,
  );

  // Sub-hook: Variant Selection
  const variantSelection = useVariantSelection({
    effectiveCode,
    initialVariant,
    variantType: contentProps.variantType,
    mainSlug: userProps.slug,
    saveHashVariantToLocalStorage,
    deferHighlight: context?.deferHighlight,
  });

  // Seed the selected file name from the variant's main file the
  // first time the variant resolves. Subsequent file selections come
  // through `useFileNavigation`'s controlled setter. Set-state during
  // render triggers one extra render on first mount; we accept that
  // cost because the alternative (lazy `useState` initializer)
  // requires resolving the variant key here, which depends on
  // `useUrlHashState` / `usePreference` hooks that already live
  // inside `useVariantSelection`. Duplicating them at this level
  // would be worse than the extra render.
  if (selectedFileNameState === undefined && variantSelection.selectedVariant?.fileName) {
    setSelectedFileNameState(variantSelection.selectedVariant.fileName);
  }

  const shouldHighlight = shouldHighlightForRender({
    deferHighlight: context?.deferHighlight,
    highlightReady: context?.highlightReady,
  });

  // Keep rendering the last ready variant while the highlighter rebuilds.
  const renderedVariant = variantSelection.readyVariant ?? variantSelection.selectedVariant;
  const renderedVariantKey =
    variantSelection.readyVariantKey || variantSelection.selectedVariantKey;

  // Sub-hook: Transform Management
  const transformManagement = useTransformManagement({
    context,
    effectiveCode,
    selectedVariantKey: renderedVariantKey,
    selectedVariant: renderedVariant,
    initialTransform,
    selectedTransform,
    onSelectedTransformChange,
  });

  // Sub-hook: Source Editing
  const sourceEditing = useSourceEditing({
    context,
    selectedVariantKey: renderedVariantKey,
    effectiveCode,
    selectedVariant: renderedVariant,
    disabled,
  });

  const rawSetExpanded = uiState.setExpanded;
  const onExpandRef = React.useRef(onExpand);
  React.useLayoutEffect(() => {
    onExpandRef.current = onExpand;
  });
  const controllerSetCode = controllerContext?.setCode;
  const sourceEditingReset = sourceEditing.reset;
  const resetSource = React.useCallback(() => {
    if (sourceEditingReset) {
      sourceEditingReset();
    } else {
      controllerSetCode?.(null);
    }
  }, [sourceEditingReset, controllerSetCode]);
  const expand = React.useCallback(() => {
    if (uiState.expanded) {
      return;
    }
    onExpandRef.current?.();
    if (resetOnExpand) {
      resetSource?.();
    }
    rawSetExpanded(true);
  }, [uiState.expanded, resetOnExpand, resetSource, rawSetExpanded]);
  React.useLayoutEffect(() => {
    hashExpandRef.current = expand;
  }, [expand]);
  const setExpanded = React.useCallback(
    (nextExpanded: boolean) => {
      if (nextExpanded) {
        expand();
      } else {
        rawSetExpanded(false);
      }
    },
    [expand, rawSetExpanded],
  );

  const sourceEditingActivate = sourceEditing.activate;
  const onEditingActivated = context?.onEditingActivated;
  const activateEditing = React.useCallback(() => {
    sourceEditingActivate?.();
    onEditingActivated?.();
  }, [sourceEditingActivate, onEditingActivated]);

  // Whether the reader has edited the source. `useFileNavigation` needs it to
  // tell a live source projection from a precomputed one, and `selectTransform`
  // to know whether there are edits to discard.
  const hasControlledEdits = React.useMemo(
    () =>
      hasSourceChanges(
        controllerContext?.code ?? null,
        initialCode,
        renderedVariantKey,
        context?.fallbacks,
      ),
    [controllerContext?.code, initialCode, renderedVariantKey, context?.fallbacks],
  );

  // Sub-hook: File Navigation
  const fileNavigation = useFileNavigation({
    hasControlledEdits,
    selectedVariant: renderedVariant,
    transformedFiles: transformManagement.transformedFiles,
    selectedTransform: transformManagement.selectedTransform,
    mainSlug: userProps.slug,
    selectedVariantKey: renderedVariantKey,
    selectVariant: variantSelection.selectVariantProgrammatic,
    variantKeys: variantSelection.variantKeys,
    shouldHighlight,
    preClassName,
    setSource: sourceEditing.setSource,
    editActivation: context?.editActivation,
    onActivate: activateEditing,
    onBoundary: expand,
    editable: uiState.editable,
    effectiveCode,
    fileHashMode,
    saveHashVariantToLocalStorage,
    saveVariantToLocalStorage: variantSelection.saveVariantToLocalStorage,
    hashVariant: variantSelection.hashVariant,
    sourceEnhancers: mergedEnhancers,
    fallbacks: context?.fallbacks,
    expanded: uiState.expanded,
    collapseToEmpty,
    selectedFileName: selectedFileNameState,
    setSelectedFileName: setSelectedFileNameState,
  });

  // Sub-hook: Copy Functionality
  const initialActionCode = initialCode?.[renderedVariantKey];
  const initialActionVariant =
    initialActionCode && typeof initialActionCode === 'object' ? initialActionCode : null;
  const copyFunctionality = useCopyFunctionality({
    selectedFile: fileNavigation.selectedFile,
    selectedVariant: renderedVariant,
    transformedFiles: transformManagement.transformedFiles,
    // Per-file dictionaries for the active variant (decodes `hastCompressed`
    // sources back to text); `selectedFileFallback` covers the single-file copy.
    fallbacks: context?.fallbacks,
    selectedFileFallback: fileNavigation.selectedFileFallback,
    title: userProps.name,
    copyOpts,
    actionSource,
    initialVariant: initialActionVariant,
    selectedFileName: fileNavigation.selectedFileOriginalName,
    selectedTransform: transformManagement.selectedTransform,
    transformEngineLoader: codeContext.transformEngineLoader,
  });

  // Editing can be toggled only where it's possible at all: a controller with `setCode`
  // is in scope and the block isn't hard-`disabled`. Otherwise `setEditable` is omitted,
  // so a host renders no toggle.
  const canToggleEditing = Boolean(controllerContext?.setCode) && !disabled;

  // Discard live edits when the reader switches language.
  const rawSelectTransform = transformManagement.selectTransform;
  const selectTransform = React.useCallback(
    (transformName: string | null) => {
      if (hasControlledEdits) {
        resetSource?.();
      }
      rawSelectTransform(transformName);
    },
    [hasControlledEdits, resetSource, rawSelectTransform],
  );

  return {
    variants: variantSelection.variantKeys,
    selectedVariant: variantSelection.selectedVariantKey,
    selectVariant: variantSelection.selectVariant,
    files: fileNavigation.files,
    selectedFile: fileNavigation.selectedFileComponent,
    selectedFileLines: fileNavigation.selectedFileLines,
    selectedFileFocusedLines: fileNavigation.selectedFileFocusedLines,
    selectedFileCollapsible: fileNavigation.selectedFileCollapsible,
    selectedFileHasFocusProjection: fileNavigation.selectedFileHasFocusProjection,
    selectedFileOriginalName: fileNavigation.selectedFileOriginalName,
    selectedFileName: fileNavigation.selectedFileName,
    selectedFileUrl: fileNavigation.selectedFileUrl,
    selectedFileSlug: fileNavigation.selectedFileSlug,
    selectFileName: fileNavigation.selectFileName,
    allFilesSlugs: fileNavigation.allFilesSlugs,
    expanded: uiState.expanded,
    expand,
    setExpanded,
    copy: copyFunctionality.copy,
    copyMarkdown: copyFunctionality.copyMarkdown,
    availableTransforms: transformManagement.availableTransforms,
    selectedTransform: transformManagement.selectedTransform,
    selectTransform,
    hasControlledEdits,
    editable: uiState.editable,
    setEditable: canToggleEditing ? uiState.setEditable : undefined,
    setSource: sourceEditing.setSource,
    reset: sourceEditing.reset,
    refresh: context?.refresh,
    userProps,
  };
}
