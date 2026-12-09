import { hasAllVariants } from './hasAllCodeVariants';
import type { Code, VariantExtraFiles, VariantSource } from '../../CodeHighlighter/types';

/**
 * Type guard that determines whether there's enough data to render a code highlighter
 * component immediately, or whether data must be loaded first.
 *
 * It acts as a validation layer to ensure the minimal required data is present
 * to render either a fallback state or the actual code content, which helps prevent
 * rendering errors.
 *
 * **Usage contexts**
 *
 * It's used in two main scenarios:
 *
 * 1. **Server-side rendering (`CodeHighlighter`)**: determines whether it can render with the initial
 *    source content immediately, or whether it must load fallback data with `CodeInitialSourceLoader`
 *
 * 2. **Client-side hydration (`CodeHighlighterClient`)**: within the `useInitialData()` hook, determines
 *    whether to trigger loading effects or render with the available data
 *
 * **Decision flow**
 *
 * It checks data availability in this order:
 * 1. The code object exists and contains the requested variant
 * 2. All required variants are available (if `needsAllVariants` is `true`)
 * 3. The requested file exists (main file or in `extraFiles`)
 * 4. All extra files are loaded (if `needsAllFiles` is `true`)
 * 5. The source content is highlighted (if `needsHighlight` is `true`)
 *
 * **Synchronous vs. asynchronous behavior**
 *
 * It runs **synchronously** and only validates existing data; it never triggers
 * any loading operations. This design matters for performance and rendering strategies:
 *
 * - **Synchronous validation** allows immediate decisions about rendering paths without async overhead
 * - **Enables build-time optimization**: when code is precomputed (for example, through build-time processing),
 *   it can immediately return `initialData`, avoiding async components entirely
 * - **Separates concerns**: data validation is separate from data loading, which makes the codebase
 *   more predictable and easier to reason about
 *
 * When it returns `initialData: false`, the calling component is responsible for starting
 * asynchronous loading operations (for example, `loadCodeFallback()` or `CodeInitialSourceLoader`).
 *
 * @param variants - Array of all available variant names for this code block (for example, `['javascript', 'typescript']`)
 * @param variant - The specific variant to display (must exist in the `variants` array)
 * @param code - The code object containing all variant data (`undefined` if not loaded)
 * @param fileName - Optional specific file to display. Resolution logic:
 *   - When it matches `variantCode.fileName`, uses the main variant source
 *   - When it doesn't match, looks for the file in `variantCode.extraFiles`
 *   - When `undefined`, defaults to the main file of the variant
 * @param needsHighlight - Whether the code needs to be syntax highlighted (the source must be a highlighted object, not a string)
 * @param needsAllFiles - Whether all extra files must be loaded before rendering (checks that all `extraFiles` have source content)
 * @param needsAllVariants - Whether all variants must be available before rendering (validates with `hasAllVariants()`)
 *
 * @returns Object with either:
 * - `initialData: false` with a `reason` string explaining why the data is insufficient for rendering
 * - `initialData: object` containing the validated data ready for immediate rendering, including:
 *   - `code`: The full code object
 *   - `initialFilename`: The resolved filename (`undefined` if the variant has no `fileName`)
 *   - `initialSource`: The source content for the requested file
 *   - `initialExtraFiles`: Extra files associated with the variant (if any)
 *
 * @example
 * ```typescript
 * // Server-side: Check if we can render with initial source or need to load fallback
 * const { initialData, reason } = maybeCodeInitialData(
 *   variants,
 *   initialKey,
 *   code || props.precompute,
 *   undefined,
 *   highlightAfter === 'init',
 *   props.fallbackUsesExtraFiles,
 *   props.fallbackUsesAllVariants,
 * );
 *
 * if (!initialData) {
 *   // Need to load fallback data
 *   return <CodeInitialSourceLoader {...props} />;
 * }
 *
 * // Client-side: Check if we need to trigger loading effects
 * const { initialData, reason } = React.useMemo(() =>
 *   maybeCodeInitialData(
 *     variants,
 *     variantName,
 *     code,
 *     fileName,
 *     highlightAfter === 'init',
 *     fallbackUsesExtraFiles,
 *     fallbackUsesAllVariants,
 *   ), [dependencies]);
 *
 * React.useEffect(() => {
 *   if (initialData || isControlled) {
 *     return; // No loading needed
 *   }
 *   // Trigger loadCodeFallback...
 * }, [initialData, reason, ...]);
 * ```
 */
export function maybeCodeInitialData(
  variants: string[],
  variant: string,
  code?: Code,
  fileName?: string,
  needsHighlight = false,
  needsAllFiles = false,
  needsAllVariants = false,
): {
  initialData:
    | false
    | {
        code: Code;
        initialFilename: string | undefined;
        initialSource: VariantSource;
        initialExtraFiles?: VariantExtraFiles;
      };
  reason?: string;
} {
  if (!code) {
    return {
      initialData: false,
      reason: 'No code provided',
    };
  }

  if (needsAllVariants && !hasAllVariants(variants, code, needsHighlight)) {
    return {
      initialData: false,
      reason: 'Not all variants are available',
    };
  }

  const variantCode = code[variant];
  if (!variantCode || typeof variantCode === 'string') {
    return {
      initialData: false,
      reason: 'Variant code is not loaded yet',
    };
  }

  if (needsAllFiles) {
    if (!variantCode) {
      return {
        initialData: false,
        reason: 'Variant code not found',
      };
    }

    if (!variantCode.source) {
      return {
        initialData: false,
        reason: 'Variant source not found',
      };
    }

    if (
      variantCode.extraFiles &&
      !Object.keys(variantCode.extraFiles).every((file) => {
        const fileData = variantCode.extraFiles?.[file];
        return typeof fileData === 'object' && fileData?.source !== undefined;
      })
    ) {
      return {
        initialData: false,
        reason: 'Not all extra files are available',
      };
    }
  }

  // TODO, filename might need to be determined from filesOrder if provided?
  const initialFilename = fileName || variantCode.fileName;
  let fileSource: VariantSource | undefined;

  if (fileName && fileName !== variantCode.fileName) {
    const fileData = variantCode?.extraFiles?.[fileName];
    if (!fileData) {
      return {
        initialData: false,
        reason: `File not found in code`,
      };
    }

    if (typeof fileData === 'string') {
      // It's a URL, not actual source content
      return {
        initialData: false,
        reason: `File is not loaded yet`,
      };
    }

    fileSource = fileData.source;
  } else {
    fileSource = variantCode.source;
  }

  if (!fileSource) {
    return {
      initialData: false,
      reason: `File source not found`,
    };
  }

  if (needsHighlight && typeof fileSource === 'string') {
    return {
      initialData: false,
      reason: 'File needs highlighting',
    };
  }

  return {
    initialData: {
      code,
      initialFilename,
      initialSource: fileSource,
      initialExtraFiles: variantCode?.extraFiles,
    },
  };
}
