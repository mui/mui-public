'use client';

import type * as React from 'react';
import { useTypesDataContext } from './TypesDataContext';
import type { TypeData } from './TypesDataContext';

/**
 * The props passed to the custom `typeRefComponent` element.
 */
export interface TypeRefProps {
  /** The anchor `href` of the type documentation. */
  href: string;
  /** The matched identifier name, for example, `'Trigger'` or `'Accordion.Trigger'`. */
  name: string;
  /** The CSS class names inherited from the syntax highlighting span. */
  className?: string;
  /** The rendered text content. */
  children: React.ReactNode;
}

/**
 * Returns the data of a single type, looked up by name from the nearest `TypesDataProvider`.
 *
 * It returns the `TypeData` for the given name, or `undefined` if:
 * - No `TypesDataProvider` is present in the tree.
 * - The type name hasn't been registered.
 *
 * @param name - The type name to look up, for example, `'Root'`, `'Trigger'`, or
 *   `'AccordionTrigger'`.
 */
export function useType(name: string): TypeData | undefined {
  const context = useTypesDataContext();
  return context?.types.get(name);
}
