import { describe, it, expect } from 'vitest';
import type * as tae from '@mui/internal-typescript-api-extractor';
import { formatHookData, isPublicHook } from './formatHook';
import type { TypeRewriteContext } from './rewriteTypes';

/** Default rewrite context for testing - empty map and empty export names */
const defaultRewriteContext: TypeRewriteContext = {
  typeCompatibilityMap: new Map(),
  exportNames: [],
};

/**
 * Creates a mock ExportNode for testing purposes.
 * This helper centralizes the type assertion for test mocks, making it easier to maintain
 * and ensuring consistency across all mock objects in the test suite.
 *
 * Note: We cast through `unknown` as recommended for test mocks that don't implement
 * the full interface from external libraries like typescript-api-extractor.
 */
function createMockExportNode(partial: {
  name: string;
  type: { kind: string; [key: string]: unknown };
  isValue?: boolean;
  isPublic?: () => boolean;
  documentation?: { [key: string]: unknown };
}): tae.ExportNode {
  return {
    isValue: true,
    isPublic: () => true,
    ...partial,
  } as unknown as tae.ExportNode;
}

/**
 * Creates a mock hook ExportNode with FunctionNode type for testing.
 * Used specifically for tests that call formatHookData which requires a FunctionNode type.
 */
function createMockHookExportNode(partial: {
  name: string;
  type: { kind: 'function'; [key: string]: unknown };
  isPublic?: () => boolean;
  documentation?: { [key: string]: unknown };
}): tae.ExportNode & { type: tae.FunctionNode } {
  return {
    isPublic: () => true,
    ...partial,
  } as unknown as tae.ExportNode & { type: tae.FunctionNode };
}

describe('formatHook', () => {
  describe('isPublicHook', () => {
    it('should reject non-FunctionNode types', () => {
      const mockExport = createMockExportNode({
        name: 'useButton',
        type: { kind: 'component' },
      });

      expect(isPublicHook(mockExport)).toBe(false);
    });

    it('should reject non-hook names', () => {
      // Tests the hook naming convention check (must start with 'use').
      // The type instanceof check is bypassed using a plain object mock.
      const mockExport = createMockExportNode({
        name: 'createButton',
        type: { kind: 'function', callSignatures: [] },
      });

      expect(isPublicHook(mockExport)).toBe(false);
    });

    it('should reject @ignore tagged hooks', () => {
      const mockExport = createMockExportNode({
        name: 'useInternal',
        type: { kind: 'function', callSignatures: [] },
        documentation: {
          tags: [{ name: 'ignore', value: undefined }],
        },
      });

      expect(isPublicHook(mockExport)).toBe(false);
    });

    it('should reject non-public hooks', () => {
      const mockExport = createMockExportNode({
        name: 'usePrivate',
        type: { kind: 'function', callSignatures: [] },
        documentation: {
          visibility: 'internal',
          tags: [],
        },
      });

      expect(isPublicHook(mockExport)).toBe(false);
    });

    it('should accept value hook exports', () => {
      const mockExport = createMockExportNode({
        name: 'useButton',
        type: { kind: 'function', callSignatures: [] },
        isValue: true,
      });

      expect(isPublicHook(mockExport)).toBe(true);
    });

    it('should reject type-only hook exports (isValue: false)', () => {
      const mockExport = createMockExportNode({
        name: 'useButton',
        type: { kind: 'function', callSignatures: [] },
        isValue: false,
      });

      expect(isPublicHook(mockExport)).toBe(false);
    });
  });

  describe('formatHookData', () => {
    it('should format basic hook metadata including name, description, and empty parameters', async () => {
      const hook = createMockHookExportNode({
        name: 'useButton',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [],
              returnValueType: { kind: 'intrinsic', intrinsic: 'void' },
            },
          ],
        },
        documentation: { description: 'A button hook' },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext);

      expect(result.name).toBe('useButton');
      expect(result.description).toMatchObject({
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'p',
            children: [{ type: 'text', value: 'A button hook' }],
          },
        ],
      });
      expect(result.parameters).toEqual([]);
    });

    it('should remove documentation URL suffix from description', async () => {
      const hook = createMockHookExportNode({
        name: 'useInput',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [],
              returnValueType: { kind: 'intrinsic', intrinsic: 'void' },
            },
          ],
        },
        documentation: { description: 'Input hook\n\nDocumentation: url' },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext, {
        descriptionReplacements: [
          { pattern: '\\n\\nDocumentation:.*$', replacement: '', flags: 'm' },
        ],
      });

      expect(result.description).toMatchObject({
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'p',
            children: [{ type: 'text', value: 'Input hook' }],
          },
        ],
      });
    });

    it('should format hook with simple parameters', async () => {
      const hook = createMockHookExportNode({
        name: 'useCounter',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [
                {
                  name: 'initial',
                  type: { kind: 'intrinsic', intrinsic: 'number' },
                  optional: false,
                  documentation: { description: 'Initial value' },
                },
              ],
              returnValueType: { kind: 'intrinsic', intrinsic: 'number' },
            },
          ],
        },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext);

      expect(result.parameters!.find((p) => p.name === 'initial')!).toBeDefined();
      // Parameter type is now plain text (HAST generation deferred to highlightTypesMeta)
      expect(result.parameters!.find((p) => p.name === 'initial')!.typeText).toBe('number');
      expect(result.parameters!.find((p) => p.name === 'initial')!.description).toMatchObject({
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'p',
            children: [{ type: 'text', value: 'Initial value' }],
          },
        ],
      });
    });

    it('should expand anonymous object parameter into properties regardless of parameter name', async () => {
      // Tests that any single anonymous object parameter gets expanded into properties,
      // not just parameters named 'params'.
      const hook = createMockHookExportNode({
        name: 'useButton',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [
                {
                  name: 'options',
                  type: {
                    kind: 'object',
                    properties: [
                      {
                        name: 'disabled',
                        type: { kind: 'intrinsic', intrinsic: 'boolean' },
                        optional: true,
                        documentation: { description: 'Is disabled' },
                      },
                    ],
                  },
                },
              ],
              returnValueType: { kind: 'intrinsic', intrinsic: 'void' },
            },
          ],
        },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext);

      // Anonymous object parameters are always expanded into properties
      expect(result.expandedProperties).toBeDefined();
      expect(result.expandedProperties!.disabled).toBeDefined();
      expect(result.expandedProperties!.disabled.typeText).toBe('boolean | undefined');
    });

    it('should format return value as string for simple types', async () => {
      const hook = createMockHookExportNode({
        name: 'useValue',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [],
              returnValueType: { kind: 'intrinsic', intrinsic: 'string' },
            },
          ],
        },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext);

      // returnValue is now plain string for simple types (HAST generation deferred to highlightTypesMeta)
      expect(typeof result.returnValue).toBe('string');
      expect(result.returnValue).toBe('string');
    });

    it('should format return value as object when type guard detects object type', async () => {
      // Tests that return value is correctly expanded when the type has kind: 'object'.
      // With type guards (checking kind property), plain serialized objects are correctly
      // identified as ObjectNode types and expanded into their properties structure.
      const hook = createMockHookExportNode({
        name: 'useButton',
        type: {
          kind: 'function',
          callSignatures: [
            {
              parameters: [],
              returnValueType: {
                kind: 'object',
                properties: [
                  {
                    name: 'ref',
                    type: { kind: 'intrinsic', intrinsic: 'function' },
                    optional: false,
                    documentation: { description: 'Ref callback' },
                  },
                ],
              },
            },
          ],
        },
      });

      const result = await formatHookData(hook, {}, defaultRewriteContext);

      // With type guards, the return value is correctly formatted as an object
      // with individual properties extracted from the ObjectNode structure.
      expect(typeof result.returnValue).toBe('object');
      expect(result.returnValue).toHaveProperty('ref');
    });
  });
});
