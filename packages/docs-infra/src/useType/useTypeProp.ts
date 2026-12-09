'use client';

import type * as React from 'react';
import { useTypesDataContext } from './TypesDataContext';
import type { TypePropData } from './TypesDataContext';

/**
 * The props passed to the custom `typePropRefComponent` element.
 */
export interface TypePropRefProps {
  /** The anchor `id`, when this is the definition site. */
  id?: string;
  /** The anchor `href`, when this is a reference to the definition. */
  href?: string;
  /** The owner type name, for example, `'Root'` or `'Trigger'`. */
  name: string;
  /** The property path, for example, `'className'` or `'open'`. */
  prop: string;
  /** The CSS class names inherited from syntax highlighting. */
  className?: string;
  /** The rendered text content. */
  children: React.ReactNode;
}

/**
 * Returns the data of a single type property, looked up from the nearest `TypesDataProvider`.
 *
 * It returns the `TypePropData` for the given type and property name, or `undefined` if:
 * - No `TypesDataProvider` is present in the tree.
 * - The type or property hasn't been registered.
 *
 * @param typeName - The type name, for example, `'Root'` or `'Trigger'`.
 * @param propName - The property name, for example, `'className'` or `'defaultOpen'`.
 */
export function useTypeProp(typeName: string, propName: string): TypePropData | undefined {
  const context = useTypesDataContext();
  return context?.typeProps.get(`${typeName}:${propName}`);
}
