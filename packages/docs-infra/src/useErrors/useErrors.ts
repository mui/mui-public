import { useErrorsContext } from './ErrorsContext';

type Errors = {
  errors?: Error[];
};

/**
 * Returns the error state of an isomorphic error handling system.
 * It implements the Props Context Layering pattern, to work across server and client
 * boundaries.
 *
 * @param props - The props with fallback errors, typically from SSR.
 * @returns An object with the current errors array.
 *   Context errors take precedence over props.
 */
export function useErrors(props?: Errors): Errors {
  const context = useErrorsContext();

  // Context errors take precedence over prop errors
  // This ensures client-side errors override server-side errors
  const errors = context?.errors || props?.errors;

  return { errors };
}
