import * as React from 'react';
import type { PluggableList } from 'unified';
import type { HighlightedTypesMeta } from '@mui/internal-docs-infra/pipeline/loadServerTypes';
import enhanceCodeInline from '../pipeline/enhanceCodeInline';
import enhanceCodeTypes from '../pipeline/enhanceCodeTypes';
import type { EnhanceCodeTypesOptions } from '../pipeline/enhanceCodeTypes';
import type { ModuleLinkMapEntry } from '../pipeline/enhanceCodeTypes/scanState';
import { typeToJsx, additionalTypesToJsx } from './typesToJsx';
import type { TypesJsxOptions } from './typesToJsx';
import type { TypesTableProps } from '../useTypes/useTypes';

/**
 * Default enhancers applied when no enhancers are specified.
 * Note: enhanceCodeTypes is added dynamically when the page has anchors to link, or external
 * types to link to their docs.
 */
const DEFAULT_ENHANCERS: PluggableList = [enhanceCodeInline];

/**
 * Default inline enhancers applied to shortType and default fields.
 * These are simpler than full enhancers since inline fields don't need
 * block-level processing like export links.
 */
const DEFAULT_ENHANCERS_INLINE: PluggableList = [enhanceCodeInline];

/**
 * An export's data: its main type and its related additional types.
 * The `precompute` field uses it for structured type data.
 */
export interface ExportData {
  /** The main component, hook, or function type of this export. */
  type: HighlightedTypesMeta;
  /** The related types of this export, such as `.Props`, `.State`, and `.ChangeEventDetails`. */
  additionalTypes: HighlightedTypesMeta[];
}

export type TypesTableMeta = {
  precompute?: {
    /**
     * The structured export data, where each export has a main type and related additional
     * types.
     * The keys are export names, such as `"Root"` and `"Trigger"`.
     */
    exports: Record<string, ExportData>;
    /**
     * The top-level types that aren't namespaced under any component part, and that no
     * variant-only group claims.
     */
    additionalTypes: HighlightedTypesMeta[];
    /**
     * The types of variant-only groups, that is, variants with no main export.
     * It's keyed by variant name, and holds the types from that variant.
     * It's separate from `additionalTypes` to avoid duplication.
     */
    variantOnlyAdditionalTypes?: Record<string, HighlightedTypesMeta[]>;
    /**
     * The map from variant names to the type names that originated from that variant.
     * Namespace imports, for example, `* as Types`, use it to filter `additionalTypes` down to
     * the types from that specific module.
     */
    variantTypeNames?: Record<string, string[]>;
    singleComponentName?: string;
    /**
     * The platform-scoped anchor maps for linking type references in code.
     * `enhanceCodeTypes` uses them to create links to type documentation.
     */
    anchorMap?: {
      js?: Record<string, string>;
      css?: Record<string, string>;
    };
    /**
     * The links for the built-in types on the page, such as `HTMLElement` to its MDN page,
     * keyed by the name they're printed as.
     * `enhanceCodeTypes` uses them.
     */
    externalTypeLinks?: Record<string, string>;
  };
  name?: string;
  displayName?: string;
  disableOptimization?: boolean;
  watchSourceDirectly?: boolean;
  /**
   * Whether to exclude this component from the parent index page.
   * The component types are still processed, but aren't added to the index.
   */
  excludeFromIndex?: boolean;
  components?: TypesJsxOptions['components'];
  /**
   * The pre component for type code blocks.
   * When set, it overrides the factory-level `TypePre`.
   */
  TypePre?: TypesJsxOptions['TypePre'];
  /**
   * The pre component for `shortType` code blocks.
   * When set, it overrides the factory-level `ShortTypePre`.
   */
  ShortTypePre?: TypesJsxOptions['ShortTypePre'];
  /**
   * The pre component for detailed type blocks.
   * When set, it overrides the factory-level `DetailedTypePre`.
   */
  DetailedTypePre?: TypesJsxOptions['DetailedTypePre'];
  /**
   * The code component for `shortType` fields.
   * When set, it overrides the factory-level `ShortTypeCode`.
   */
  ShortTypeCode?: TypesJsxOptions['ShortTypeCode'];
  /**
   * The code component for default value fields.
   * When set, it overrides the factory-level `DefaultCode`.
   */
  DefaultCode?: TypesJsxOptions['DefaultCode'];
  /**
   * The pre component for raw type formatted code blocks.
   * When set, it overrides the factory-level `RawTypePre`.
   */
  RawTypePre?: TypesJsxOptions['RawTypePre'];
  /**
   * The rehype plugins to run on HAST before converting it to JSX.
   * When set, it completely overrides `enhancers` from `AbstractCreateTypesOptions`.
   * When it's `undefined`, it's `[enhanceCodeInline]`.
   * Pass an empty array to disable all enhancers.
   */
  enhancers?: PluggableList;
  /**
   * The rehype plugins to run on inline HAST fields (`shortType` and `default`).
   * When set, it completely overrides `enhancersInline` from `AbstractCreateTypesOptions`.
   * When it's `undefined`, it's `[enhanceCodeInline]`.
   * Pass an empty array to disable all inline enhancers.
   */
  enhancersInline?: PluggableList;
  /**
   * When to convert the expensive `detailedType` and `formattedCode` HAST fields to fully
   * highlighted JSX.
   * When set, it overrides the factory-level `highlightAt`.
   */
  highlightAt?: TypesJsxOptions['highlightAt'];
  /**
   * The custom component tag name to use instead of `<a>` for type reference links.
   * When set, `enhanceCodeTypes` emits elements with this tag name, adding a `name` prop, the
   * matched identifier, alongside `href`.
   * This enables interactive type popovers through a `TypeRef` component.
   */
  typeRefComponent?: string;
  /**
   * The custom component tag name to use instead of a plain HTML element for property
   * references within type definitions, object literals, function calls, and JSX.
   * For definitions, the element receives `id`, and for references, it receives `href`.
   * Both also receive `name`, the owner, and `prop`, the kebab-case property path.
   */
  typePropRefComponent?: string;
  /**
   * The custom component tag name to use instead of a plain HTML element for function
   * parameter references.
   * For definitions, the element receives `id`, and for references, it receives `href`.
   * Both also receive `name`, the owner, and `param`, the parameter name.
   */
  typeParamRefComponent?: string;
  /**
   * The opt-in property linking mode of `enhanceCodeTypes`:
   * - `'shallow'`: links only the top-level properties of known owners.
   * - `'deep'`: links nested properties with dotted paths, for example, `address.street-name`.
   * - `undefined`: no property linking.
   *
   * By default, it's `undefined`.
   */
  linkProps?: 'shallow' | 'deep';
  /**
   * Whether `enhanceCodeTypes` links function parameter names to documentation anchors.
   */
  linkParams?: boolean;
  /**
   * Whether `enhanceCodeTypes` links variable references to the type from their declaration,
   * with single-pass scope tracking.
   */
  linkScope?: boolean;
  /**
   * The module import linking map of `enhanceCodeTypes`.
   * It maps module specifiers to their documentation page and exports.
   */
  moduleLinkMap?: {
    js?: Record<string, ModuleLinkMapEntry>;
    css?: Record<string, ModuleLinkMapEntry>;
  };
  /**
   * The default anchor slug for default and namespace imports, when the module entry in
   * `moduleLinkMap` doesn't specify a `defaultSlug`.
   */
  defaultImportSlug?: string;
};

export type AbstractCreateTypesOptions<T extends {} = {}> = {
  TypesTable: React.ComponentType<TypesTableProps<T>>;
  components?: TypesJsxOptions['components'];
  /**
   * The required pre component for type code blocks.
   * Type signatures aren't precomputed, so it has a different contract from `components.pre`.
   * `TypesTableMeta.TypePre` can override it.
   */
  TypePre: TypesJsxOptions['TypePre'];
  /**
   * The pre component for `shortType` code blocks.
   * When it's not provided, `TypePre` is used.
   * `TypesTableMeta.ShortTypePre` can override it.
   */
  ShortTypePre?: TypesJsxOptions['ShortTypePre'];
  /**
   * The pre component for detailed type blocks.
   * When it's not provided, `TypePre` is used.
   * `TypesTableMeta.DetailedTypePre` can override it.
   */
  DetailedTypePre?: TypesJsxOptions['DetailedTypePre'];
  /**
   * The code component for `shortType` fields.
   * When it's not provided, `components.code` is used.
   * `TypesTableMeta.ShortTypeCode` can override it.
   */
  ShortTypeCode?: TypesJsxOptions['ShortTypeCode'];
  /**
   * The code component for default value fields.
   * When it's not provided, `components.code` is used.
   * `TypesTableMeta.DefaultCode` can override it.
   */
  DefaultCode?: TypesJsxOptions['DefaultCode'];
  /**
   * The pre component for raw type formatted code blocks.
   * When it's not provided, `DetailedTypePre` is used, then `TypePre`.
   * `TypesTableMeta.RawTypePre` can override it.
   */
  RawTypePre?: TypesJsxOptions['RawTypePre'];
  /**
   * The rehype plugins to run on HAST before converting it to JSX.
   * `TypesTableMeta.enhancers` can override it.
   * When it's `undefined`, it's `[enhanceCodeInline]`.
   * Pass an empty array to disable all enhancers.
   */
  enhancers?: PluggableList;
  /**
   * The rehype plugins to run on inline HAST fields (`shortType` and `default`).
   * `TypesTableMeta.enhancersInline` can override it.
   * When it's `undefined`, it's `[enhanceCodeInline]`.
   * Pass an empty array to disable all inline enhancers.
   */
  enhancersInline?: PluggableList;
  /**
   * The custom component tag name to use instead of `<a>` for type reference links.
   * When set, `enhanceCodeTypes` emits elements with this tag name, adding a `name` prop, the
   * matched identifier, alongside `href`.
   * `TypesTableMeta.typeRefComponent` can override it.
   */
  typeRefComponent?: string;
  /**
   * The custom component tag name for property reference elements.
   * `TypesTableMeta.typePropRefComponent` can override it.
   */
  typePropRefComponent?: string;
  /**
   * The custom component tag name for function parameter reference elements.
   * `TypesTableMeta.typeParamRefComponent` can override it.
   */
  typeParamRefComponent?: string;
  /**
   * The opt-in property linking mode of `enhanceCodeTypes`.
   * `TypesTableMeta.linkProps` can override it.
   */
  linkProps?: 'shallow' | 'deep';
  /**
   * Whether `enhanceCodeTypes` links function parameters.
   * `TypesTableMeta.linkParams` can override it.
   */
  linkParams?: boolean;
  /**
   * Whether `enhanceCodeTypes` links variables, based on scope.
   * `TypesTableMeta.linkScope` can override it.
   */
  linkScope?: boolean;
  /**
   * The module import linking map of `enhanceCodeTypes`.
   * `TypesTableMeta.moduleLinkMap` can override it.
   */
  moduleLinkMap?: {
    js?: Record<string, ModuleLinkMapEntry>;
    css?: Record<string, ModuleLinkMapEntry>;
  };
  /**
   * The default anchor slug for default and namespace imports.
   * `TypesTableMeta.defaultImportSlug` can override it.
   */
  defaultImportSlug?: string;
  /**
   * When to convert the expensive `detailedType` and `formattedCode` HAST fields to fully
   * highlighted JSX.
   * `TypesTableMeta.highlightAt` can override it.
   */
  highlightAt?: TypesJsxOptions['highlightAt'];
};

/**
 * Resolves the enhancers for type fields: `meta.enhancers`, `options.enhancers`, or the
 * defaults, followed by `enhanceCodeTypes` when the page has anchors or external type links.
 * Meta settings override factory options.
 */
function resolveEnhancers<T extends {}>(
  options: AbstractCreateTypesOptions<T>,
  meta: TypesTableMeta,
): PluggableList {
  const enhancers = meta.enhancers ?? options.enhancers ?? DEFAULT_ENHANCERS;
  const anchorMap = meta.precompute?.anchorMap;
  const externalLinks = meta.precompute?.externalTypeLinks;
  const hasAnchors =
    Object.keys(anchorMap?.js ?? {}).length > 0 || Object.keys(anchorMap?.css ?? {}).length > 0;
  if (!hasAnchors && Object.keys(externalLinks ?? {}).length === 0) {
    return enhancers;
  }

  const enhanceCodeTypesOptions: EnhanceCodeTypesOptions = {
    linkMap: anchorMap ?? {},
    externalLinks,
    typeRefComponent: meta.typeRefComponent ?? options.typeRefComponent,
    typePropRefComponent: meta.typePropRefComponent ?? options.typePropRefComponent,
    typeParamRefComponent: meta.typeParamRefComponent ?? options.typeParamRefComponent,
    linkProps: meta.linkProps ?? options.linkProps,
    linkParams: meta.linkParams ?? options.linkParams,
    linkScope: meta.linkScope ?? options.linkScope,
    moduleLinkMap: meta.moduleLinkMap ?? options.moduleLinkMap,
    defaultImportSlug: meta.defaultImportSlug ?? options.defaultImportSlug,
  };
  return [...enhancers, [enhanceCodeTypes, enhanceCodeTypesOptions]];
}

export function abstractCreateTypes<T extends {}>(
  options: AbstractCreateTypesOptions<T>,
  url: string,
  meta: TypesTableMeta | undefined,
  exportName?: string,
): React.ComponentType<T> {
  if (!url.startsWith('file:')) {
    throw new Error(
      'abstractCreateTypes() requires the `url` parameter to be a file URL. Use `import.meta.url` to get the current file URL.',
    );
  }

  if (!meta || !meta.precompute) {
    throw new Error('abstractCreateTypes() must be called within a `types.ts` file');
  }

  const singleComponentName = meta.precompute.singleComponentName;

  // Merge components from factory options and meta, with meta taking priority
  const components = {
    ...options.components,
    ...meta.components,
  };

  // Resolve named component slots (meta overrides options)
  const TypePre = meta.TypePre ?? options.TypePre;
  const ShortTypePre = meta.ShortTypePre ?? options.ShortTypePre;
  const DetailedTypePre = meta.DetailedTypePre ?? options.DetailedTypePre;
  const ShortTypeCode = meta.ShortTypeCode ?? options.ShortTypeCode;
  const DefaultCode = meta.DefaultCode ?? options.DefaultCode;
  const RawTypePre = meta.RawTypePre ?? options.RawTypePre;
  const highlightAt = meta.highlightAt ?? options.highlightAt;

  const enhancers = resolveEnhancers(options, meta);

  // Inline enhancers for shortType and default fields
  const enhancersInline =
    meta.enhancersInline ?? options.enhancersInline ?? DEFAULT_ENHANCERS_INLINE;

  // Extract precompute reference to avoid null checks inside component
  const precompute = meta.precompute;

  // Determine target export name outside component - it's static
  let targetExportName = exportName || singleComponentName || Object.keys(precompute.exports)[0];

  // Handle default imports in single-component mode: when a component is imported
  // via default import, singleComponentName is the local binding name (e.g., 'loadPrecomputedTypes')
  // but the API extractor uses 'default' as the export key.
  // Only apply in single-component mode to avoid mapping every key to 'default' in multiple mode.
  if (!exportName && !(targetExportName in precompute.exports) && 'default' in precompute.exports) {
    targetExportName = 'default';
  }

  // For single component mode (createTypes), include global additional types
  // For multiple component mode (createMultipleTypes), they go to the separate AdditionalTypes component
  // Exception: if the export doesn't exist (e.g., namespace import on types-only module),
  // use the variant-only additional types for that specific variant
  const isMultipleMode = Boolean(exportName);
  const exportExists = targetExportName in precompute.exports;

  // For namespace imports on types-only modules, use the pre-separated
  // variantOnlyAdditionalTypes instead of filtering from the shared pool
  const filteredAdditionalTypes =
    !exportExists && precompute.variantOnlyAdditionalTypes?.[targetExportName]
      ? precompute.variantOnlyAdditionalTypes[targetExportName]
      : precompute.additionalTypes;

  function TypesComponent(props: T) {
    // Memoize the conversion from HAST to JSX - only for the single export we need
    const { type, additionalTypes } = React.useMemo(
      () =>
        typeToJsx(
          precompute.exports[targetExportName],
          filteredAdditionalTypes,
          {
            components,
            TypePre,
            ShortTypePre,
            DetailedTypePre,
            ShortTypeCode,
            DefaultCode,
            RawTypePre,
            enhancers,
            enhancersInline,
            highlightAt,
          },
          // Include additionalTypes for:
          // 1. Single component mode (createTypes)
          // 2. Multiple mode when export doesn't exist (namespace import on types-only module)
          !isMultipleMode || !exportExists,
        ),
      [],
    );

    return (
      <options.TypesTable
        {...props}
        type={type}
        additionalTypes={additionalTypes}
        multiple={isMultipleMode}
      />
    );
  }

  if (process.env.NODE_ENV !== 'production') {
    TypesComponent.displayName =
      meta?.displayName ||
      `${meta?.name?.replace(/ /g, '') || ''}${singleComponentName || exportName || ''}Types`;
  }

  return TypesComponent;
}

export function createTypesFactory<T extends {}>(options: AbstractCreateTypesOptions<T>) {
  /**
   * Creates a types table component for displaying TypeScript type information.
   * @param url Depends on `import.meta.url` to determine the source file location.
   * @param typeDef The type definition object to extract types from.
   * @param [meta] Additional meta for the types table.
   */
  const createTypes = (url: string, typeDef: object, meta?: TypesTableMeta | undefined) => {
    return abstractCreateTypes(options, url, meta);
  };

  return createTypes;
}

export function createMultipleTypesFactory<T extends {}>(options: AbstractCreateTypesOptions<T>) {
  /**
   * Creates multiple types table components for displaying TypeScript type information.
   * Each key in the typeDef object will have a corresponding component in `types`.
   * Also returns an `AdditionalTypes` component for top-level non-namespaced types.
   * @param url Depends on `import.meta.url` to determine the source file location.
   * @param typeDef The type definition object with multiple exports to extract types from.
   * @param [meta] Additional meta for the types tables.
   */
  const createMultipleTypes = <K extends Record<string, any>>(
    url: string,
    typeDef: K,
    meta?: TypesTableMeta | undefined,
  ) => {
    const types = {} as Record<keyof K, React.ComponentType<T>>;
    // When precompute data is available, use its exports keys instead of typeDef keys.
    // This allows the webpack loader to replace the typeDef with a plain object,
    // avoiding the need to import actual component modules at runtime.
    // Also include keys from variantTypeNames for namespace imports on types-only modules.
    let keys: (keyof K)[];
    if (meta?.precompute) {
      const exportKeys = Object.keys(meta.precompute.exports);
      // Add variant names that have types but no export (namespace imports on types-only modules)
      const variantKeys = meta.precompute.variantTypeNames
        ? Object.keys(meta.precompute.variantTypeNames).filter(
            (k) => !exportKeys.includes(k) && meta.precompute!.variantTypeNames![k].length > 0,
          )
        : [];
      keys = [...exportKeys, ...variantKeys] as (keyof K)[];
    } else {
      keys = Object.keys(typeDef) as (keyof K)[];
    }
    keys.forEach((key) => {
      types[key] = abstractCreateTypes(options, url, meta, String(key));
    });

    // Create AdditionalTypes component for top-level non-namespaced types
    const AdditionalTypes = createAdditionalTypesComponent(options, url, meta);

    return { types, AdditionalTypes };
  };

  return createMultipleTypes;
}

function createAdditionalTypesComponent<T extends {}>(
  options: AbstractCreateTypesOptions<T>,
  url: string,
  meta: TypesTableMeta | undefined,
): React.ComponentType<T> {
  if (!url.startsWith('file:')) {
    throw new Error(
      'createAdditionalTypesComponent() requires the `url` parameter to be a file URL. Use `import.meta.url` to get the current file URL.',
    );
  }

  if (!meta || !meta.precompute) {
    throw new Error('createAdditionalTypesComponent() must be called within a `types.ts` file');
  }

  // Merge components from factory options and meta, with meta taking priority
  const components = {
    ...options.components,
    ...meta.components,
  };

  // Resolve named component slots (meta overrides options)
  const TypePre = meta.TypePre ?? options.TypePre;
  const ShortTypePre = meta.ShortTypePre ?? options.ShortTypePre;
  const DetailedTypePre = meta.DetailedTypePre ?? options.DetailedTypePre;
  const ShortTypeCode = meta.ShortTypeCode ?? options.ShortTypeCode;
  const DefaultCode = meta.DefaultCode ?? options.DefaultCode;
  const RawTypePre = meta.RawTypePre ?? options.RawTypePre;
  const highlightAt = meta.highlightAt ?? options.highlightAt;

  const enhancers = resolveEnhancers(options, meta);

  // Inline enhancers for shortType and default fields
  const enhancersInline =
    meta.enhancersInline ?? options.enhancersInline ?? DEFAULT_ENHANCERS_INLINE;

  const precompute = meta.precompute;

  // Include the "Default" variant-only types since they represent the catch-all
  // flat/common types that belong in the Additional Types section.
  const allAdditionalTypes = precompute.variantOnlyAdditionalTypes?.Default
    ? [...precompute.additionalTypes, ...precompute.variantOnlyAdditionalTypes.Default]
    : precompute.additionalTypes;

  function AdditionalTypesComponent(props: T) {
    const additionalTypes = React.useMemo(
      () =>
        additionalTypesToJsx(allAdditionalTypes, {
          components,
          TypePre,
          ShortTypePre,
          DetailedTypePre,
          ShortTypeCode,
          DefaultCode,
          RawTypePre,
          enhancers,
          enhancersInline,
          highlightAt,
        }),
      [],
    );

    return (
      <options.TypesTable {...props} type={undefined} additionalTypes={additionalTypes} multiple />
    );
  }

  if (process.env.NODE_ENV !== 'production') {
    AdditionalTypesComponent.displayName = `${meta?.name?.replace(/ /g, '') || ''}AdditionalTypes`;
  }

  return AdditionalTypesComponent;
}
