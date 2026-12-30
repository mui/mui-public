import type * as tae from '@mui/internal-typescript-api-extractor';
import {
  formatProperties,
  formatParameters,
  parseMarkdownToHast,
  applyDescriptionReplacements,
} from './format';
import type {
  FormattedProperty,
  FormattedParameter,
  FormatInlineTypeOptions,
  DescriptionReplacement,
} from './format';
import { formatType } from './formatType';
import { isFunctionType, isAnonymousObjectType, isObjectType } from './typeGuards';
import { rewriteTypeStringsDeep } from './rewriteTypes';
import type { TypeRewriteContext } from './rewriteTypes';
import type { ExternalTypesCollector } from './externalTypes';
import type { HastRoot } from '../../CodeHighlighter/types';

export type HookTypeMeta = {
  name: string;
  description?: HastRoot;
  /** Plain text version of description for markdown generation */
  descriptionText?: string;
  /** Ordered function parameters */
  parameters?: FormattedParameter[];
  /**
   * Expanded properties from a single anonymous object parameter.
   * When populated, `parameters` should be omitted and headings should
   * say "Properties" instead of "Parameters".
   */
  expandedProperties?: Record<string, FormattedProperty>;
  returnValue: Record<string, FormattedProperty> | string;
  /** Plain text version of returnValue for markdown generation (when returnValue is string) */
  returnValueText?: string;
  /** Description of the return value (parsed markdown as HAST) */
  returnValueDescription?: HastRoot;
  /** Plain text version of returnValueDescription for markdown generation */
  returnValueDescriptionText?: string;
};

export interface FormatHookOptions {
  /** Pattern/replacement pairs to apply to descriptions */
  descriptionReplacements?: DescriptionReplacement[];
  /** Options for inline type formatting (e.g., unionPrintWidth) */
  formatting?: FormatInlineTypeOptions;
  /** Collector for external types discovered during formatting */
  externalTypes?: ExternalTypesCollector;
}

export async function formatHookData(
  hook: tae.ExportNode & { type: tae.FunctionNode },
  typeNameMap: Record<string, string>,
  rewriteContext: TypeRewriteContext,
  options: FormatHookOptions = {},
): Promise<HookTypeMeta> {
  const { descriptionReplacements, formatting, externalTypes } = options;

  const { exportNames } = rewriteContext;

  const descriptionText = hook.documentation?.description
    ? applyDescriptionReplacements(hook.documentation.description, descriptionReplacements)
    : undefined;
  const description = descriptionText ? await parseMarkdownToHast(descriptionText) : undefined;

  // Handle hook overloads: pick the signature with the most parameters,
  // then mark parameters as optional if they don't appear in all signatures.
  const callSignatures = hook.type.callSignatures;
  const signature = callSignatures.reduce((longest, current) =>
    current.parameters.length > longest.parameters.length ? current : longest,
  );
  const parameters = signature.parameters;

  // Determine which parameters are optional by checking if they exist in all overloads
  const minParamCount = Math.min(...callSignatures.map((sig) => sig.parameters.length));
  const optionalFromIndex = minParamCount;

  let formattedParameters: FormattedParameter[] | undefined;
  let formattedProperties: Record<string, FormattedProperty> | undefined;
  if (
    parameters.length === 1 &&
    isObjectType(parameters[0].type) &&
    isAnonymousObjectType(parameters[0].type)
  ) {
    formattedProperties = await formatProperties(parameters[0].type.properties, {
      exportNames,
      typeNameMap,
      formatting,
      externalTypes,
      descriptionReplacements,
    });
  } else {
    formattedParameters = await formatParameters(parameters, {
      exportNames,
      typeNameMap,
      formatting,
      externalTypes,
      descriptionReplacements,
    });

    // Mark parameters as optional if they don't appear in all overloads
    parameters.forEach((param, index) => {
      if (index >= optionalFromIndex) {
        const entry = formattedParameters!.find((p) => p.name === param.name);
        if (entry) {
          entry.optional = true;
        }
      }
    });
  }

  let formattedReturnValue: Record<string, FormattedProperty> | string;
  let returnValueText: string | undefined;
  // Only expand anonymous object types into a property table.
  // Named types (like class instances `DialogHandle<Payload>`) are kept as type references.
  const returnType = signature.returnValueType;
  const shouldExpandReturnType =
    isObjectType(returnType) &&
    isAnonymousObjectType(returnType) &&
    returnType.properties &&
    returnType.properties.length > 0;

  if (shouldExpandReturnType) {
    formattedReturnValue = await formatProperties(returnType.properties, {
      exportNames,
      typeNameMap,
      formatting,
      externalTypes,
      descriptionReplacements,
    });
  } else {
    // Format type as plain text - highlighting is deferred to loadServerTypes
    // Only expand anonymous objects (no type name) — named types should be shown as references.
    const shouldExpand = isObjectType(returnType) && isAnonymousObjectType(returnType);
    returnValueText = formatType(signature.returnValueType, {
      expandObjects: shouldExpand,
      exportNames,
      typeNameMap,
      externalTypesCollector: externalTypes,
    });
    formattedReturnValue = returnValueText;
  }

  // Get return value description from @returns tag
  const returnsTag = hook.documentation?.tags?.find((tag) => tag.name === 'returns');
  const returnValueDescriptionText = returnsTag?.value;
  const returnValueDescription = returnValueDescriptionText
    ? await parseMarkdownToHast(returnValueDescriptionText)
    : undefined;

  const raw: HookTypeMeta = {
    name: hook.name,
    description,
    descriptionText,
    ...(formattedParameters && { parameters: formattedParameters }),
    ...(formattedProperties && { expandedProperties: formattedProperties }),
    returnValue: formattedReturnValue,
    returnValueText,
    returnValueDescription,
    returnValueDescriptionText,
  };

  // Post-process type strings to align naming across re-exports
  return rewriteTypeStringsDeep(raw, rewriteContext);
}

export function isPublicHook(
  exportNode: tae.ExportNode,
): exportNode is tae.ExportNode & { type: tae.FunctionNode } {
  const isPublic =
    exportNode.documentation?.visibility !== 'private' &&
    exportNode.documentation?.visibility !== 'internal';

  const hasIgnoreTag = exportNode.documentation?.tags?.some((tag) => tag.name === 'ignore');

  return (
    exportNode.isValue !== false &&
    isFunctionType(exportNode.type) &&
    exportNode.name.startsWith('use') &&
    !hasIgnoreTag &&
    isPublic
  );
}
