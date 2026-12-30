import { describe, it, expect, onTestFinished } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { processTypes } from './processTypes';
import type { VariantResult } from './processTypes';
import { matchConstantGroups } from './constantGroups';
import { isPublicClass } from './formatClass';
import { isPublicComponent } from './formatComponent';
import { isPublicFunction } from './formatFunction';
import { isPublicHook } from './formatHook';
import { formatRawData } from './formatRaw';

/**
 * Runs the types worker's processing over sources written to a temporary project, the way the
 * pipeline does. The first source is the entrypoint.
 */
async function processSources(sources: Record<string, string>): Promise<VariantResult> {
  const projectDir = mkdtempSync(path.join(tmpdir(), 'docs-infra-process-types-'));
  onTestFinished(() => rmSync(projectDir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(sources)) {
    const filePath = path.join(projectDir, name);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, text);
  }

  const entrypoint = path.join(projectDir, Object.keys(sources)[0]);
  const response = await processTypes({
    projectPath: projectDir,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      rootDir: projectDir,
    },
    resolvedVariantMap: [['Default', pathToFileURL(entrypoint).href]],
    dependencies: [],
    rootContextDir: `${projectDir}/`,
    relativePath: 'types.md',
  });
  if (!response.success || !response.variantData) {
    throw new Error(response.error);
  }
  return response.variantData.Default;
}

describe('processTypes', () => {
  // Base UI declares a part as a value, a callable interface and a namespace of its types, then
  // exports it inside its component's namespace and, flat, through `export type *` of its file.
  it('documents a part exported both namespaced and through `export type *` once', async () => {
    const variant = await processSources({
      'index.ts': `
        export * as Dialog from './index.parts';
        export type * from './trigger';
        export * as DialogTriggerDataAttributes from './attributes';
      `,
      'index.parts.ts': `export { DialogTrigger as Trigger } from './trigger';`,
      'trigger.ts': `
        interface ReactElement {}
        export interface DialogTriggerState {
          open: boolean;
        }
        export interface DialogTriggerProps {
          className?: (state: DialogTrigger.State) => string;
        }
        export const DialogTrigger = ((props: DialogTrigger.Props) => ({})) as DialogTrigger;
        export interface DialogTrigger {
          (props: DialogTrigger.Props): ReactElement;
        }
        export namespace DialogTrigger {
          export type Props = DialogTriggerProps;
          export type State = DialogTriggerState;
        }
      `,
      'attributes.ts': `export const disabled = 'data-disabled';`,
    });

    expect(variant.exports.filter(isPublicComponent).map((node) => node.name)).toEqual([
      'Dialog.Trigger',
    ]);
    expect(matchConstantGroups(variant.exports).targets.get('DialogTriggerDataAttributes')).toEqual(
      { component: 'Dialog.Trigger', kind: 'dataAttributes' },
    );
    expect(variant.typeNameMap).toMatchObject({
      DialogTriggerProps: 'Dialog.Trigger.Props',
      DialogTriggerState: 'Dialog.Trigger.State',
    });
  });

  it('classifies type-only function, hook, component, and class exports as raw types with valid formattedCode', async () => {
    const variant = await processSources({
      'index.ts': `
        interface ReactElement {}
        class InternalClass {
          id: string;
          constructor(id: string) {
            this.id = id;
          }
        }

        class GenericClass<T> {
          static readonly version: string = '1.0';
          static create<U>(value: U): GenericClass<U> {
            return new GenericClass(value);
          }
          value: T;
          constructor(value: T) {
            this.value = value;
          }
          map<R>(fn: (v: T) => R): R {
            return fn(this.value);
          }
        }

        class DocumentedClass {
          /** Current version. */
          static readonly version: string = '1.0';
          /** Creates a default instance. */
          static create(): DocumentedClass {
            return new DocumentedClass('default');
          }
          /** Display label. */
          label: string;
          /** Initializes the instance. */
          constructor(label: string) {
            this.label = label;
          }
          /** Resets the label. */
          reset(): void {
            this.label = '';
          }
        }

        export type MyFunc = (x: number) => string;
        export type useMyHook = (x: number) => boolean;
        export type MyComponent = (props: { label: string }) => ReactElement;
        export type MyClassCtor = typeof InternalClass;
        export type GenericClassCtor = typeof GenericClass;
        export type DocumentedClassCtor = typeof DocumentedClass;
        export interface ClassCtorConfig {
          ctor: typeof InternalClass;
        }
        export type { InternalClass, GenericClass, DocumentedClass };
        export type { ReexportedClass as RenamedClass } from './reexport';
        export * as Dialog from './dialog';

        export function realFunc(x: number): string {
          return String(x);
        }
        export function useRealHook(x: number): boolean {
          return x > 0;
        }
        export function RealComponent(props: { label: string }): ReactElement {
          return {};
        }
        export class RealClass {
          count = 0;
        }
        export { ReexportedComponent } from './reexport';
      `,
      'reexport.ts': `
        interface ReactElement {}
        export function ReexportedComponent(props: { title: string }): ReactElement {
          return {};
        }
        export class ReexportedClass {
          label: string;
          constructor(label: string) {
            this.label = label;
          }
        }
      `,
      'dialog.ts': `
        class Handle {
          id: string;
          constructor(id: string) {
            this.id = id;
          }
        }
        export type { Handle };
      `,
    });

    expect(variant.exports.filter(isPublicFunction).map((node) => node.name)).toEqual(['realFunc']);
    expect(variant.exports.filter(isPublicHook).map((node) => node.name)).toEqual(['useRealHook']);
    expect(variant.exports.filter(isPublicComponent).map((node) => node.name)).toEqual([
      'RealComponent',
      'ReexportedComponent',
    ]);
    expect(variant.exports.filter(isPublicClass).map((node) => node.name)).toEqual(['RealClass']);

    const emptyRewriteContext = { typeCompatibilityMap: new Map(), exportNames: [] };
    const typeOnlyNames = [
      'MyFunc',
      'useMyHook',
      'MyComponent',
      'MyClassCtor',
      'GenericClassCtor',
      'InternalClass',
      'GenericClass',
    ];
    await Promise.all(
      typeOnlyNames.map(async (name) => {
        const node = variant.exports.find((exp) => exp.name === name);
        expect(node, `expected export ${name}`).toBeDefined();
        const raw = await formatRawData(node!, node!.name, {}, emptyRewriteContext);
        expect(raw.formattedCode, `formattedCode for ${name}`).not.toContain('= unknown');
      }),
    );

    const myComponentNode = variant.exports.find((exp) => exp.name === 'MyComponent')!;
    const myComponentRaw = await formatRawData(
      myComponentNode,
      myComponentNode.name,
      {},
      emptyRewriteContext,
    );
    expect(myComponentRaw.formattedCode).toContain('label: string');

    const myClassCtorNode = variant.exports.find((exp) => exp.name === 'MyClassCtor')!;
    const myClassCtorRaw = await formatRawData(
      myClassCtorNode,
      myClassCtorNode.name,
      {},
      emptyRewriteContext,
    );
    expect(myClassCtorRaw.formattedCode).toBe(
      'type MyClassCtor = { new (id: string): InternalClass };',
    );

    const genericClassCtorNode = variant.exports.find((exp) => exp.name === 'GenericClassCtor')!;
    const genericClassCtorRaw = await formatRawData(
      genericClassCtorNode,
      genericClassCtorNode.name,
      {},
      emptyRewriteContext,
    );
    expect(genericClassCtorRaw.formattedCode).toBe(
      'type GenericClassCtor = {\n  new <T>(value: T): GenericClass<T>;\n  readonly version: string;\n  create<U>(value: U): GenericClass<U>;\n};',
    );

    const genericClassNode = variant.exports.find((exp) => exp.name === 'GenericClass')!;
    const genericClassRaw = await formatRawData(
      genericClassNode,
      genericClassNode.name,
      {},
      emptyRewriteContext,
    );
    expect(genericClassRaw.formattedCode).toBe(
      'type GenericClass<T> = { value: T; map<R>(fn: (v: T) => R): R };',
    );

    const classCtorConfigNode = variant.exports.find((exp) => exp.name === 'ClassCtorConfig')!;
    const classCtorConfigRaw = await formatRawData(
      classCtorConfigNode,
      classCtorConfigNode.name,
      {},
      emptyRewriteContext,
    );
    expect(classCtorConfigRaw.formattedCode).toBe(
      'type ClassCtorConfig = { ctor: typeof InternalClass };',
    );

    const renamedClassNode = variant.exports.find((exp) => exp.name === 'RenamedClass')!;
    const renamedClassRaw = await formatRawData(
      renamedClassNode,
      renamedClassNode.name,
      {},
      emptyRewriteContext,
    );
    expect(renamedClassRaw.formattedCode).toBe('type RenamedClass = { label: string };');

    const dialogHandleNode = variant.exports.find((exp) => exp.name === 'Dialog.Handle')!;
    const dialogHandleRaw = await formatRawData(
      dialogHandleNode,
      dialogHandleNode.name,
      {},
      emptyRewriteContext,
    );
    expect(dialogHandleRaw.formattedCode).toBe('type DialogHandle = { id: string };');

    const documentedClassNode = variant.exports.find((exp) => exp.name === 'DocumentedClass')!;
    const documentedClassRaw = await formatRawData(
      documentedClassNode,
      documentedClassNode.name,
      {},
      emptyRewriteContext,
    );
    expect(documentedClassRaw.formattedCode).toBe(
      'type DocumentedClass = {\n  /** Display label. */\n  label: string;\n  /** Resets the label. */\n  reset(): void;\n};',
    );

    const documentedClassCtorNode = variant.exports.find(
      (exp) => exp.name === 'DocumentedClassCtor',
    )!;
    const documentedClassCtorRaw = await formatRawData(
      documentedClassCtorNode,
      documentedClassCtorNode.name,
      {},
      emptyRewriteContext,
    );
    expect(documentedClassCtorRaw.formattedCode).toBe(
      'type DocumentedClassCtor = {\n  /** Initializes the instance. */\n  new (label: string): DocumentedClass;\n  /** Current version. */\n  readonly version: string;\n  /** Creates a default instance. */\n  create(): DocumentedClass;\n};',
    );
  });
});
