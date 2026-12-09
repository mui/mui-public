'use client';

import * as React from 'react';
import type { ControlledCode, SourceEnhancers } from '../CodeHighlighter/types';

export type Selection = { variant: string; fileName?: string; transformKey?: string };

/**
 * The value of the context that controls the code shown in the `CodeHighlighter` component.
 *
 * To benefit from server or build-time rendering, don't provide the initial code to the
 * controller context.
 * We recommend setting `code` only after the first `setCode` event fires.
 */
export interface CodeControllerContext {
  /**
   * The code shown in the code highlighter.
   * Unlike in the `CodeHighlighter` component, the code is always a string to simplify use.
   * It's highlighted when it's passed as `code`.
   * This behavior depends on client-side highlighting and the `CodeProvider` component.
   */
  code?: ControlledCode | null;

  /**
   * The state that controls how the given code is displayed.
   * It works with build-time and client-side loading.
   * With server loading, the selection doesn't work for fallback loading.
   * Pass it directly to the `CodeHighlighter` component in a server component instead.
   */
  selection?: Selection;

  /**
   * The setter that updates the code.
   * When provided in the context, it's called when your users interact with the code
   * highlighting.
   * To benefit from server or build-time rendering, set `code` only after the first `setCode`
   * event fires.
   */
  setCode?: React.Dispatch<React.SetStateAction<ControlledCode | null>>;

  /**
   * The setter that updates the selection state.
   * When provided in the context, it's called when your users interact with the code
   * highlighting interface.
   */
  setSelection?: React.Dispatch<React.SetStateAction<Selection>>;

  /**
   * The preview components that override the ones shown in the `CodeHighlighter`.
   * We recommend keeping this value `undefined` until a component's code changes and is passed
   * as `code`.
   * Each variant has its own component, for example, `{ variantA: {}, variantB: {} }`.
   */
  components?: Record<string, React.ReactNode> | undefined;

  /**
   * The current runtime error message per variant key, as reported by the preview components.
   * A variant's message is `null` when it rendered cleanly.
   * Demos surface the selected variant's error through `useDemo().error`.
   */
  errors?: Record<string, string | null> | undefined;

  /**
   * The additional source enhancers to apply to parsed HAST sources.
   * They're merged with the enhancers from `CodeProvider` and the `useCode()` options.
   */
  sourceEnhancers?: SourceEnhancers;

  /**
   * Called once when a block in this controller's scope first activates for editing.
   * With `editActivation: 'eager'`, that's immediately.
   * With `'interaction'`, it's on first engagement: hover, focus, or click.
   * It lets the host react to editing starting, for example, to fetch the editable source,
   * light up UI, or preload its live runtime.
   * `deps` reports which file kinds the block spans, so the host can warm only the engine chunks
   * it needs:
   * - `js`: the block has a JS, TS, JSX, TSX, or MJS file.
   * - `css`: the block has a CSS file.
   *
   * `CodeHighlighter` warms its own live-editing dependencies (engine, grammars, and worker) at
   * the same moment.
   * A host that only wants the default behavior can leave this unset.
   */
  onActivate?: (deps: { js: boolean; css: boolean }) => void;
}

/**
 * The props a code-controller component receives: `children` to wrap, the optional `url` that
 * identifies the demo, and any custom props `T`, typically a specific controller's options.
 * It mirrors `ContentProps`: a small base extended by `T`.
 */
export type CodeControllerProps<T extends {} = {}> = {
  children: React.ReactNode;
  /**
   * The demo's URL, which custom controllers use to identify the demo they wrap.
   * The demo factory supplies it, or you can pass it explicitly.
   */
  url?: string;
} & T;

/**
 * A code-controller component, the counterpart to `DemoContent`.
 * It wraps `children` in a {@link CodeControllerContext} provider, typically sourcing the value
 * from a hook such as `useDemoController()`.
 * Parameterize it with `T` for the controller's own props, for example,
 * `CodeController<UseDemoControllerOptions>`.
 */
export type CodeController<T extends {} = {}> = React.ComponentType<CodeControllerProps<T>>;

export const CodeControllerContext = React.createContext<CodeControllerContext | undefined>(
  undefined,
);

/**
 * Returns the controlled code state and its setters.
 * Use it in custom components that interact with the controlled code state and need direct
 * access to the `setCode()` and `setSelection()` functions from the `CodeControllerContext`.
 * To access the code data along with control functions, use `useCode()` instead.
 * In typical cases, `useCode()` and `useDemo()` handle controlling the selection.
 *
 * @returns An object containing:
 *   - `code`: the current code being controlled
 *   - `selection`: the current selection state
 *   - `setCode`: the function that updates the controlled code
 *   - `setSelection`: the function that updates the selection
 *   - `components`: the override components for the preview
 */
export function useControlledCode(): {
  code: ControlledCode | null;
  selection: Selection | undefined;
  setCode: React.Dispatch<React.SetStateAction<ControlledCode | null>> | undefined;
  setSelection: React.Dispatch<React.SetStateAction<Selection>> | undefined;
  components: Record<string, React.ReactNode> | undefined;
  errors: Record<string, string | null> | undefined;
  sourceEnhancers: SourceEnhancers | undefined;
  onActivate: ((deps: { js: boolean; css: boolean }) => void) | undefined;
} {
  const context = React.useContext(CodeControllerContext);

  return {
    code: context?.code ?? null,
    selection: context?.selection,
    setCode: context?.setCode,
    setSelection: context?.setSelection,
    components: context?.components,
    errors: context?.errors,
    sourceEnhancers: context?.sourceEnhancers,
    onActivate: context?.onActivate,
  };
}
