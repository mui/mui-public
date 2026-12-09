import * as React from 'react';
import type { ComponentPartState } from '../Part/ComponentPart';

export interface ComponentRootState {
  /** Whether the component is disabled. */
  disabled: boolean;
  /** Whether the component is active. */
  active: boolean;
}

export interface ComponentRootChangeEventDetails {
  /** The previous state. */
  previousState: ComponentRootState;
  /** The new state. */
  newState: ComponentRootState;
}

export interface ComponentRootProps {
  /** The title to display. */
  title: string;
  /** Whether the component is disabled. */
  disabled?: boolean;
  /** The child elements. */
  children?: React.ReactNode;
  /**
   * Runs when the state changes.
   * It receives the event details, with the previous and new states.
   */
  onStateChange?: (details: ComponentRootChangeEventDetails) => void;
  /**
   * The optional state from the Part component.
   * This demonstrates cross-component type references.
   */
  partState?: ComponentPartState;
}

/**
 * A simple component that displays a title and optional children.
 */
export function ComponentRoot(props: ComponentRootProps) {
  // @focus-start @padding 1
  const handleClick = (event: React.MouseEvent) => {
    console.warn('Clicked', event);

    if (props.onStateChange) {
      props.onStateChange({
        previousState: { disabled: false, active: false },
        newState: { disabled: !!props.disabled, active: true },
      });
    }

    if (props.partState) {
      console.warn('Part state:', props.partState);
    }
  };

  return (
    <button type="button" onClick={handleClick}>
      {props.title}
      {!props.disabled ? props.children : null}
    </button>
  );
  // @focus-end
}

// eslint-disable-next-line @typescript-eslint/no-namespace -- Using namespace for type grouping as per Base UI convention
export namespace ComponentRoot {
  export type State = ComponentRootState;
  export type Props = ComponentRootProps;
  export type ChangeEventDetails = ComponentRootChangeEventDetails;
}
