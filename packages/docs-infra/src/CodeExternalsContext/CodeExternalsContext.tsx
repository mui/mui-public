'use client';

import * as React from 'react';

/** Represents any imported module or object that can be provided as an external dependency */
type Module = NonNullable<unknown>;

/**
 * The value of the context that provides external dependencies to demo components.
 * Demo client providers use it to make precomputed externals available to child components.
 */
export interface CodeExternalsContext {
  /** The map of module specifiers to their imported values, for example, `{ 'react': React, '@mui/material': { Button } }`. */
  externals?: Record<string, Module>;
}

/**
 * React context for managing external dependencies in demo components.
 * Primarily used internally by demo client providers created with abstractCreateDemoClient.
 */
export const CodeExternalsContext = React.createContext<CodeExternalsContext | undefined>(
  undefined,
);

/**
 * Returns the external dependencies from the `CodeExternalsContext`.
 * It returns `undefined` when used outside a provider.
 */
export function useCodeExternals() {
  return React.useContext(CodeExternalsContext);
}
