import type { Root, RootData } from 'hast';
import type { Delta } from 'jsondiffpatch';
import type { FallbackNode, CompressedFallback } from './fallbackFormat';

export type Components = { [key: string]: React.ReactNode };

type CodeMeta = {
  /** The name of the file, for example, `'Button.tsx'`. */
  fileName?: string;
  /** The language for syntax highlighting, for example, `'tsx'` or `'css'`. When it's provided, `fileName` isn't required. */
  language?: string;
  /** The flattened path of the file. */
  path?: string;
};

/**
 * Records the transforms available for a source. Each entry can provide a
 * jsondiffpatch `delta` (the patch to apply against the source's parsed hast
 * tree), an optional renamed `fileName`, and an optional `comments` map.
 *
 * When `comments` is present, it represents the post-transform comment map
 * (1-indexed by line number in the transformed source) and is used as-is by
 * `applyCodeTransformWithComments` instead of auto-shifting the caller's
 * comments via the surviving `dataLn` mapping. Source transformers should
 * only emit `comments` when they add or relocate lines; transforms that only
 * wipe lines (replacing them with empty strings) are handled automatically.
 *
 * `hasDelta` indicates whether the entry actually produced a code-level
 * difference. When `false` (or omitted), the entry is rename-only — it
 * carries a renamed `fileName` (and optionally `comments`) but the
 * transformed source is structurally identical to the original. Rename-only
 * entries are excluded from `getAvailableTransforms` (so the toggle stays
 * hidden when nothing meaningful changes) but still apply the rename when
 * the user has the matching transform preference selected.
 *
 * After serialization (`output: 'hastJson' | 'hastCompressed'`), the deltas
 * are moved inside the source's `HastRoot.data.transforms` so they ride
 * along inside the compressed payload and never appear as plain JSON in the
 * rendered HTML or in the demo module graph. In that mode the variant-level
 * `transforms` field acts as a manifest — entries keep `fileName`,
 * `comments` (when set), and `hasDelta`, but `delta` is omitted. Consumers that need the
 * delta should look it up inside the decompressed `root.data.transforms`.
 */
/**
 * A contiguous editable view into a file's complete source. Replacing the
 * range from `start` to `end` with an edited `source` produces the complete
 * source sent to the live runner.
 */
export interface EditableSourceProjection {
  source: string;
  start: number;
  end: number;
  /** The common leading whitespace hidden in the collapsed focused view. */
  indentation?: string;
}

export type Transforms = Record<
  string,
  {
    delta?: Delta;
    fileName?: string;
    comments?: SourceComments;
    hasDelta?: boolean;
    /** The focused projection after this transform is applied. */
    sourceProjection?: EditableSourceProjection;
  }
>;

// External import definition matching parseImportsAndComments.ts
export interface ExternalImportItem {
  name: string;
  type: 'named' | 'default' | 'namespace';
  isType?: boolean;
}

export type Externals = Record<string, ExternalImportItem[]>;

export interface HastRoot extends Root {
  data?: RootData & {
    totalLines?: number;
    /**
     * The number of source lines visible in the focused window when the code block is
     * collapsed.
     * It's the sum of the sizes of frames whose `data-frame-type` is `'highlighted'`,
     * `'focus'`, `'padding-top'`, or `'padding-bottom'`.
     * It equals `totalLines` when no emphasis directives are present, because the whole
     * source is then the focused window.
     * `enhanceCodeEmphasis()` sets it.
     */
    focusedLines?: number;
    collapsible?: boolean;
    frameSize?: number;
    appliedEnhancers?: string[];
    /**
     * The transform deltas embedded in the HAST root.
     * They're compressed along with the tree and stay out of the rendered HTML and the module
     * graph.
     * The variant-level `transforms` field is a `TransformManifest`, with keys only, that
     * mirrors `Object.keys(this.transforms)`.
     * `hast-util-to-jsx-runtime` doesn't serialize `Root.data` to the DOM.
     */
    transforms?: Transforms;
  };
}

export type VariantSource = string | HastRoot | { hastJson: string } | { hastCompressed: string };

/**
 * The additional files associated with a code variant.
 * Each one is either plain string content or an object with the source and transformation
 * options.
 */
export type VariantExtraFiles = {
  [fileName: string]:
    | string
    | {
        /** The source content of this file. */
        source?: VariantSource;
        /** The contiguous source shown by the collapsed editor. */
        sourceProjection?: EditableSourceProjection;
        /**
         * The compact fallback for this extra file.
         * See `VariantCode.fallback` for details.
         */
        fallback?: FallbackNode[];
        /** The line counts of this file. See `VariantCode.totalLines` and `focusedLines`. */
        totalLines?: number;
        focusedLines?: number;
        collapsible?: boolean;
        /** The language for syntax highlighting, for example, `'tsx'` or `'css'`. When it's not provided, it's derived from the `fileName` extension. */
        language?: string;
        /** The transformations that can be applied to this file. */
        transforms?: Transforms;
        /** Whether to skip generating source transformers for this file. */
        skipTransforms?: boolean;
        /** Whether to include metadata for this file. */
        metadata?: boolean;
        /** The file system path of this file. */
        path?: string;
        /**
         * The path of this file relative to the variant's `url`.
         * It's set when the `extraFiles` key was rewritten, for example, flattened, and no
         * longer resolves to the file's URL on its own.
         * Consumers derive the file URL with `new URL(relativeUrl, variant.url)`.
         * When it's omitted, the `extraFiles` key itself resolves to the file URL against
         * `variant.url`.
         *
         * It's always normalized to start with `./` or `../`.
         */
        relativeUrl?: string;
        /** The comments extracted from the source, stored for later use when parsing is disabled. */
        comments?: SourceComments;
      };
};

/**
 * A complete code variant definition, with its source, metadata, and configuration.
 * It extends `CodeMeta` with all the information needed to display and process a code example.
 */
export type VariantCode = CodeMeta & {
  /** The source URL where this variant originates. */
  url?: string;
  /** The main source content of this variant. */
  source?: VariantSource;
  /** The contiguous source shown by the collapsed editor. */
  sourceProjection?: EditableSourceProjection;
  /**
   * The compact fallback of the main source, with highlighting spans removed.
   * It's converted from HAST with `hastToFallback()` for smaller RSC payloads.
   * It's the visual fallback before full highlighting loads.
   * Its text content, from `fallbackToText()`, serves as the DEFLATE dictionary for
   * decompressing `hastCompressed` payloads.
   */
  fallback?: FallbackNode[];
  /**
   * The staging-only highlighted fallback of the visible frames, stored **sparsely**.
   * It maps a frame index to the highlighted `FallbackNode` for only the frames visible on
   * the initial render, which is collapsed with `collapseToEmpty: false`.
   * Off-screen frames are omitted, because they're byte-identical to the plain output of
   * `fallback`, and storing them would duplicate `fallback` in the precompute.
   * It's computed at load time, when the source is still a live `HastRoot` and needs no
   * decompression, and is carried in precomputed payloads alongside `fallback`.
   * Under `highlightAfter: 'init'`, the server-client boundary promotes it over `fallback`
   * with `promoteCriticalFallback()`, so the first paint is highlighted with no client-side
   * decompression, then deletes it.
   * `fallbackCritical` must never reach the `Content` or `ContentLoading` components.
   * The promoted `fallback` has byte-identical text, so it stays a valid DEFLATE dictionary.
   * See `resolveFallbackCritical()`.
   */
  fallbackCritical?: { [frameIndex: number]: FallbackNode };
  /**
   * The line counts of this variant's main source.
   * They're the same for the full, highlighted source and its `fallback`, since they're the
   * same file.
   * `totalLines` is the whole file, and `focusedLines` is the collapsed-window size.
   * The loader surfaces them with `collapsible`, so consumers can size and flag the `<code>`
   * without re-deriving them from counts.
   * This matters most for deferred plain-string sources, where the compact `fallback` drops
   * `root.data` and a string can't recompute the metadata.
   */
  totalLines?: number;
  focusedLines?: number;
  collapsible?: boolean;
  /** The additional files associated with this variant. */
  extraFiles?: VariantExtraFiles;
  /** The prefix for metadata keys, for example, `/src`. */
  metadataPrefix?: string;
  /** The external module dependencies. */
  externals?: string[];
  /** The name of the export for this variant's entry point. */
  namedExport?: string;
  /** The order in which files are displayed. */
  filesOrder?: string[];
  /** The transformations that can be applied to the source. */
  transforms?: Transforms;
  /** Whether all files in the variant are explicitly listed. */
  allFilesListed?: boolean;
  /** Whether to skip generating source transformers for this variant. */
  skipTransforms?: boolean;
  /** The comments extracted from the source, stored for later use when parsing is disabled. */
  comments?: SourceComments;
};

export type Code = { [key: string]: undefined | string | VariantCode }; // TODO: only preload should be able to pass highlighted code

/**
 * A record of the comments collapsed onto a line when their original lines were deleted.
 * It's keyed by the line they collapsed onto.
 * Each entry records the original offset from the edited line, so the collapse can be
 * reversed.
 */
export type CollapseMap = Record<
  number,
  Array<{ offset: number; comments: string[]; boundary?: true }>
>;

export type ControlledVariantExtraFiles = {
  [fileName: string]: Omit<Exclude<VariantExtraFiles[string], string>, 'source'> & {
    source: string | null;
    collapseMap?: CollapseMap;
    totalLines?: number;
    focusedLines?: number;
    collapsible?: boolean;
    emptyLines?: number[];
  };
};
export type ControlledVariantCode = CodeMeta & {
  url?: string;
  source?: string | null;
  sourceProjection?: EditableSourceProjection;
  extraFiles?: ControlledVariantExtraFiles;
  /** The transform manifest, with line deltas materialized against the string `source`. */
  transforms?: Transforms;
  filesOrder?: string[];
  comments?: SourceComments;
  collapseMap?: CollapseMap;
  totalLines?: number;
  focusedLines?: number;
  collapsible?: boolean;
  emptyLines?: number[];
  /**
   * The pre-edit build inputs.
   * They're carried only on the first edit of a variant, the transition from precomputed to
   * controlled.
   * The live runner builds them as a baseline first, so a broken first edit has a last good
   * render to fall back to, then swaps to the edited `source`.
   * `useVariantBuilds()` reads them, and the next edit strips them so they don't linger in
   * the controlled state.
   */
  original?: Pick<ControlledVariantCode, 'source' | 'extraFiles'>;
};
export type ControlledCode = { [key: string]: undefined | null | ControlledVariantCode };

/**
 * The base props passed to `Content` components to render code examples.
 * They provide the data needed to display code, previews, and metadata.
 */
type BaseContentProps = CodeIdentityProps &
  Pick<CodeContentProps, 'code' | 'components' | 'variantType'> & {
    /**
     * Whether to collapse the code block to an empty window at render time, so the whole
     * block is hidden until the reader expands it.
     * It's runtime-only: it never changes the precomputed HAST, only how it's rendered.
     */
    collapseToEmpty?: boolean;
    /**
     * Whether the collapsible code block starts expanded.
     * It's runtime-only.
     * It lives on `contentProps` rather than in the `useCode()` options, so the loading
     * fallback can see it too.
     */
    initialExpanded?: boolean;
    /**
     * Whether an editable block starts read-only.
     * The `editable` and `setEditable` toggle that `useCode()` returns then turns editing on.
     * It's runtime-only and lives on `contentProps`.
     * The demo factory resolves a demo's `initialDisabled` into it, from the instance prop,
     * then `meta`, then the `createDemoFactory()` default.
     * It's distinct from the hard `disabled` option, which forbids editing outright.
     */
    initialDisabled?: boolean;
  };

export type ContentProps<T extends {}> = BaseContentProps & T;
/**
 * A record of compact fallbacks extracted from variants, keyed by file name.
 * It's the DEFLATE dictionary for `hastCompressed` decompression, and the visual fallback
 * before full highlighting loads.
 */
export type Fallbacks = Record<string, FallbackNode[]>;

/**
 * A framed fallback for one file: the compact `source` frames plus the file's loading
 * metadata.
 * That metadata is `totalLines` for the whole file, `focusedLines` for the collapsed window,
 * and `collapsible` for the frame state.
 * It's carried per extra file, so a `ContentLoading` can render the full framed code, with
 * the right collapsed window, for every file and variant passed to the fallback, not only
 * the displayed one.
 * The main file's equivalent metadata lives on the variant as top-level fields, alongside its
 * top-level `source`.
 */
export type ContentLoadingFile = {
  source: FallbackNode[];
  totalLines?: number;
  focusedLines?: number;
  collapsible?: boolean;
};

export type ContentLoadingVariant = {
  fileNames?: string[];
  source?: FallbackNode[];
  /** The loading metadata of the main `source` file. See {@link ContentLoadingFile}. */
  totalLines?: number;
  focusedLines?: number;
  collapsible?: boolean;
  /**
   * The language hint for the rendered `source`, for example, `'tsx'` or `'css'`.
   * It's derived from the variant's explicit `language` when set, and otherwise from the
   * extension of the selected file name.
   * Consumers typically forward it as a `language-{language}` class on the fallback `<code>`
   * element, so it picks up the same language-scoped styling as the post-load tree.
   */
  language?: string;
  extraSource?: Record<string, ContentLoadingFile>;
};
export type BaseContentLoadingProps = ContentLoadingVariant &
  CodeIdentityProps & {
    extraVariants?: Record<string, ContentLoadingVariant>;
  };
export type ContentLoadingProps<T extends {}> = BaseContentLoadingProps &
  T & {
    component: React.ReactNode;
    components?: Record<string, React.ReactNode>;
    initialFilename?: string;
    /**
     * The name of the variant selected for the fallback render.
     * It's the same key passed to `codeToFallbackProps()` and used to look up `component` and
     * `components`.
     * Consumers use it to label the main variant in the fallback UI or to generate per-file
     * slugs.
     */
    initialVariant?: string;
    /**
     * Whether `source` is only the collapsed window, with the hidden lines arriving later
     * with the full content.
     * It's set when the surrounding `CodeHighlighter` uses `fallbackCollapsed`.
     * While it's `true`, disable any expand control in a `ContentLoading`, because expanding
     * reveals nothing until the full content swaps in.
     * `useCodeFallback()` re-exposes it as `collapsed`.
     */
    fallbackCollapsed?: boolean;
    /**
     * Whether the loading placeholder paints an empty collapsed window at render time,
     * matching the hydrated render.
     * The whole block is then hidden until expanded.
     * `useCodeFallback()` honors it by demoting collapsed-visible frame types in the
     * returned `source`.
     */
    collapseToEmpty?: boolean;
    /**
     * Whether the block starts expanded.
     * The loading placeholder uses it to paint the full content, not only the collapsed
     * window, when the hydrated block starts expanded.
     */
    initialExpanded?: boolean;
    // `totalLines` / `focusedLines` for the displayed (main) file are inherited from
    // `ContentLoadingVariant`; extra files carry theirs in `extraSource[file]`, and
    // each `extraVariants` entry carries its own set. A `ContentLoading` mirrors them
    // onto each fallback `<code>` as `data-total-lines` / `data-focused-lines` so the
    // collapse CSS (keyed on `data-focused-lines='0'`) applies before highlighting.
  };

export type LoadCodeMeta = (url: string) => Promise<Code>;
export type LoadVariantMeta = (variantName: string, url: string) => Promise<VariantCode>;
export type LoadSource = (url: string) => Promise<{
  source: string;
  extraFiles?: VariantExtraFiles;
  extraDependencies?: string[];
  externals?: Externals;
  /** The comments extracted from the source code, keyed by line number. */
  comments?: SourceComments;
}>;
/**
 * A function that transforms a source file into one or more derived sources.
 *
 * @param source - The source code to transform.
 * @param fileName - The file name, used for extension detection and diagnostics.
 * @param comments - The comment map for `source`, keyed by 1-indexed line number, the
 *   convention everywhere a `Code` is stored.
 *   To shift comments manually, return a `comments` map alongside each transformed source,
 *   using the same 1-indexed line scheme relative to the returned source.
 * @returns A record keyed by transform name.
 *   Each entry contains the transformed `source`, and optionally a renamed `fileName` and a
 *   1-indexed `comments` map.
 *   The runtime applies `comments` verbatim when present.
 *   When it's omitted, the comments of surviving lines are shifted automatically, based on
 *   which source lines survived the transform.
 *
 *   A transformer that only **removes** lines should replace them with empty strings rather
 *   than drop them.
 *   The empty lines collapse automatically at runtime, and the auto-shift maps the comments
 *   of the surviving lines correctly.
 *   Only transformers that **add lines** or replace the whole file need to return an explicit
 *   `comments` map.
 */
export type TransformSource = (
  source: string,
  fileName: string,
  comments?: SourceComments,
) => Promise<
  Record<string, { source: string; fileName?: string; comments?: SourceComments }> | undefined
>;

/**
 * A function that parses source code into a HAST tree with syntax highlighting.
 *
 * @param source - The source code to parse and highlight.
 * @param fileName - The file name, whose extension sets the language.
 * @param language - The explicit language that overrides the one from `fileName`, for
 *   example, `'tsx'`, `'css'`, or `'typescript'`.
 */
export type ParseSource = (source: string, fileName: string, language?: string) => HastRoot;

export type SourceTransformer = {
  extensions: string[];
  transformer: TransformSource;
};
export type SourceTransformers = Array<SourceTransformer>;

/**
 * The comments extracted from source code, keyed by line number.
 * Each line number maps to an array of the comment strings found on that line.
 */
export type SourceComments = Record<number, string[]>;

/**
 * A function that enhances a HAST root node, optionally using source comments for context.
 * Enhancers run after parsing and before transforms are computed.
 *
 * @param root - The HAST root node to enhance.
 * @param comments - The comments extracted from the source code, keyed by line number.
 * @param fileName - The name of the file being processed.
 * @returns The enhanced HAST root node, which can be the same object, mutated.
 */
export interface SourceEnhancer {
  (
    root: HastRoot,
    comments: SourceComments | undefined,
    fileName: string,
  ): HastRoot | Promise<HastRoot>;
  /**
   * The stable identifier of this enhancer.
   * When it's set, the enhancer is recorded on the HAST root as `data.appliedEnhancers` after
   * it runs.
   * Later passes, for example, on the client after a server-side run, then skip it instead of
   * reapplying it.
   * Anonymous enhancers always run.
   */
  enhancerName?: string;
}

/**
 * An array of source enhancer functions that run in order after parsing.
 */
export type SourceEnhancers = Array<SourceEnhancer>;

/**
 * The options that control how files load.
 */
export interface LoadFileOptions {
  /** Whether to skip applying source transformers. */
  disableTransforms?: boolean;
  /** Whether to skip parsing source strings to an AST. */
  disableParsing?: boolean;
  /**
   * Whether to derive a *framed* loading fallback from a plain-string source when parsing is
   * skipped, through `disableParsing` or a deferred highlight.
   * The fallback comes from line-guttered plain-text HAST and the enhancers.
   * The loading fallback loader sets it, so the unhighlighted initial paint is framed, because
   * rendered code needs frames.
   * It's left off for lazy variant loads that don't paint a fallback.
   */
  framePlainFallback?: boolean;
  /** The maximum recursion depth for loading nested extra files. */
  maxDepth?: number;
  /** The set of already loaded file URLs, which prevents circular dependencies. */
  loadedFiles?: Set<string>;
  /** The side-effect code to inject into `extraFiles`. */
  globalsCode?: Array<VariantCode | string>;
  /** The output format of the loaded file.
   * @default 'hast'
   */
  output?: 'hast' | 'hastJson' | 'hastCompressed';
  /**
   * The URL-prefix rewrite applied to the loaded variant's `url` and to any string-form
   * `extraFiles` entries.
   * Use it to translate local `file://` URLs, for example, those that
   * `loadServerCodeSource()` returns, into hosted URLs, for example,
   * `https://github.com/owner/repo/tree/<branch>/`, before they reach the client.
   */
  urlPrefix?: { from: string; to: string };
}

/**
 * The options of the `loadIsomorphicCodeVariant()` function.
 * They extend `LoadFileOptions` with the required function dependencies.
 */
export interface LoadVariantOptions
  extends
    LoadFileOptions,
    Pick<
      CodeFunctionProps,
      'sourceParser' | 'loadSource' | 'loadVariantMeta' | 'sourceTransformers' | 'sourceEnhancers'
    > {}

/**
 * The options for loading fallback code.
 */
export interface LoadFallbackCodeOptions
  extends
    LoadFileOptions,
    CodeFunctionProps,
    Pick<CodeContentProps, 'variants'>,
    Pick<CodeLoadingProps, 'fallbackUsesExtraFiles' | 'fallbackUsesAllVariants'> {
  /** Whether to perform syntax highlighting. */
  shouldHighlight?: boolean;
  /** The file name to display initially. */
  initialFilename?: string;
  /** The global code to include. It overrides `LoadFileOptions.globalsCode` with a different type. */
  globalsCode?: Array<Code | string>;
}

/**
 * The identification and metadata props of a code example.
 */
export interface CodeIdentityProps {
  /** The display name of the code example, used for identification and titles. */
  name?: string;
  /** The URL-friendly identifier for deep linking and navigation. */
  slug?: string;
  /** The source URL where the code content originates. */
  url?: string;
}

/**
 * The props for the code content and its variants.
 */
export interface CodeContentProps {
  /** The static code content, with variants and metadata. */
  code?: Code;
  /** The React components for the live preview alongside the code. */
  components?: Components;
  /** The type of the available variants, for example, `packageManager` when the variants are `npm` and `yarn`. */
  variantType?: string;
  /** The static variant names to fetch at runtime. */
  variants?: string[];
  /** The name of the selected variant. */
  variant?: string;
  /** The name of the selected file. */
  fileName?: string;
  /** The language for syntax highlighting, for example, `'tsx'` or `'css'`. When it's provided, `fileName` isn't required for parsing. */
  language?: string;
  /** The variant to show on first load. */
  initialVariant?: string;
  /** The fallback variant when the requested variant isn't available. */
  defaultVariant?: string;
  /** The global static code snippets to inject, typically for styling or tooling. */
  globalsCode?: Array<Code | string>;
}

/**
 * The props that configure loading and processing.
 */
export interface CodeLoadingProps {
  /** The precomputed code data from build-time optimization. */
  precompute?: Code;
  /** Loads the complete precomputed source after the fallback approaches the viewport. */
  loadPrecompute?: () => Promise<Code>;
  /** Whether the fallback content includes extra files. */
  fallbackUsesExtraFiles?: boolean;
  /** Whether the fallback content includes all variants. */
  fallbackUsesAllVariants?: boolean;
  /**
   * Whether to paint only the collapsed window in the `ContentLoading` fallback, and defer each
   * file's full fallback into the compressed payload.
   * It shrinks the initial HTML of a collapsed block to its on-screen lines, but removes the
   * hidden lines from the server-rendered markup.
   * Use it **only** for content that isn't crawled, such as authenticated or internal pages.
   * See "Splitting the Fallback by Visibility" in the prop-compression pattern.
   * @default false
   */
  fallbackCollapsed?: boolean;
  /** Whether to enable controlled mode, for external code state management. */
  controlled?: boolean;
  /**
   * When the textarea editor loads for an editable block:
   *   - `'eager'`: load it as soon as the block is editable, and let `CodeHighlighter`
   *     speculatively preload it on first render.
   *   - `'interaction'`: defer the load until the reader hovers, focuses, or clicks the code,
   *     and suppress the speculative preload, so a block the reader never engages doesn't
   *     fetch the editor chunk at all.
   *
   * It applies only to editable blocks, that is, with a `CodeControllerContext` that exposes
   * `setCode`, and is ignored otherwise.
   * @default 'eager'
   */
  editActivation?: 'eager' | 'interaction';
  /** The raw code string, for basic use cases. */
  children?: string;
  /**
   * When to perform syntax highlighting and code processing.
   * @default 'idle'
   */
  highlightAfter?: 'init' | 'stream' | 'hydration' | 'idle';
  /**
   * When to enhance the code display with interactivity.
   * @default 'idle'
   */
  enhanceAfter?: 'init' | 'stream' | 'hydration' | 'idle';
  /** Whether to force client-side rendering, even when server rendering is available. */
  forceClient?: boolean;
  /** How to defer parsing and populating the AST in memory until the code is enhanced.
   * It applies only in production, with RSC loading.
   * @default 'gzip'
   */
  deferParsing?: 'none' | 'json' | 'gzip';
}

/**
 * The function props for loading and transforming code.
 */
export interface CodeFunctionProps {
  /** Loads code metadata from a URL. */
  loadCodeMeta?: LoadCodeMeta;
  /** Loads the metadata of a specific variant. */
  loadVariantMeta?: LoadVariantMeta;
  /** Loads raw source code and its dependencies. */
  loadSource?: LoadSource;
  /** The source transformers for code processing, for example, TypeScript to JavaScript. */
  sourceTransformers?: SourceTransformers;
  /** A promise that resolves to a source parser for syntax highlighting. */
  sourceParser?: Promise<ParseSource>;
  /** The source enhancers that run after parsing to enhance the HAST tree. */
  sourceEnhancers?: SourceEnhancers;
  /**
   * The URL-prefix rewrite forwarded to {@link LoadFileOptions.urlPrefix}.
   * It lets the demo factory translate the local `file://` URLs that `loadSource` returns into
   * hosted URLs before they reach the client.
   */
  urlPrefix?: { from: string; to: string };
}

/**
 * The props of a persistent shell around loading and interactive content.
 * It must be a Client Component.
 * `component` follows the selected variant and its live preview.
 * Every other prop is the initial loading snapshot and doesn't update on the client.
 */
export type ContentFrameProps<T extends {}> = ContentLoadingProps<T> & {
  children: React.ReactNode;
};

/** The component and rendering props. */
export interface CodeRenderingProps<T extends {}> {
  /**
   * The Client Component that keeps the preview shell mounted while the loading and
   * interactive chrome change.
   * It requires `ContentLoading`.
   */
  ContentFrame?: React.ComponentType<ContentFrameProps<T>>;
  /** The component that renders the code content and preview. */
  Content: React.ComponentType<ContentProps<T>>;
  /** The additional props passed to the `Content` component. */
  contentProps?: T;
}

/**
 * The client-specific rendering props.
 */
export interface CodeClientRenderingProps {
  /** The prerendered persistent shell, seeded from the initial loading metadata. */
  frame?: React.ReactElement<Pick<ContentFrameProps<{}>, 'children' | 'component'>>;
  /** The `CodeContent` component that renders the code display and syntax highlighting. */
  children: React.ReactNode;
  /** The loading placeholder shown while the code is processed. */
  fallback?: React.ReactNode;
  /** Whether to skip showing fallback content entirely. */
  skipFallback?: boolean;
}

/**
 * The base props shared across `CodeHighlighter` components and helper functions.
 * The other `CodeHighlighter`-related interfaces build on it.
 */
export interface CodeHighlighterBaseProps<T extends {}>
  extends
    CodeIdentityProps,
    CodeContentProps,
    CodeLoadingProps,
    CodeFunctionProps,
    CodeRenderingProps<T> {
  /**
   * Whether to collapse the code block to an empty window at render time, so the whole block
   * is hidden until expanded.
   * It's threaded into `contentProps` and consumed by `useCode()` and `<Pre>`.
   * It's runtime-only: the precomputed HAST is unchanged.
   */
  collapseToEmpty?: boolean;
  /**
   * Whether the collapsible code block starts expanded.
   * It's threaded into `contentProps`, so both `useCode()` and the loading fallback honor it.
   */
  initialExpanded?: boolean;
  /**
   * Whether the editable code starts read-only.
   * It's threaded into `contentProps`, and `useCode()` seeds its `editable` toggle from it.
   * A reader flips it back with `setEditable`.
   * It's runtime-only.
   */
  initialDisabled?: boolean;
}

/**
 * The props of the client-side `CodeHighlighter` component.
 * It's used when rendering happens in the browser, with lazy loading and interactive features.
 */
export interface CodeHighlighterClientProps
  extends
    CodeIdentityProps,
    CodeContentProps,
    Omit<CodeLoadingProps, 'children'>,
    CodeClientRenderingProps {
  /**
   * When to perform syntax highlighting, for performance optimization.
   * @default 'hydration'
   */
  highlightAfter?: 'init' | 'hydration' | 'idle';
  enhanceAfter?: 'init' | 'hydration' | 'idle';
  /**
   * The variant and file fallbacks that a `ContentLoading` component never renders,
   * consolidated into a single DEFLATE blob.
   * See `compressResidualFallbacks()`.
   * The rendered subset crosses uncompressed on the `ContentLoading` props, and this carries
   * everything else compressed.
   * It's decompressed once on the client, using the hoisted rendered text as its preset
   * dictionary, and scattered back onto `Code` before the content decodes.
   * It's absent when there's no residual worth compressing.
   */
  residualFallbacks?: CompressedFallback;
}

/**
 * The props of the `CodeHighlighter` component.
 * It supports both build-time precomputation and runtime code loading, with extensive
 * customization options.
 * The generic type `T` lets you pass custom props to the `Content` and `ContentLoading`
 * components.
 */
export interface CodeHighlighterProps<T extends {}> extends CodeHighlighterBaseProps<T> {
  /** The component to show while the code is loaded or processed. */
  ContentLoading?: React.ComponentType<ContentLoadingProps<T>>;
}
