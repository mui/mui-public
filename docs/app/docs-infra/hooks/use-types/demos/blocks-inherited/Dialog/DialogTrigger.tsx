import * as React from 'react';

export interface DialogTriggerProps {
  /**
   * The CSS class applied to the trigger element.
   * It can be a string, or a function that receives the state.
   */
  className?: string | ((state: DialogTriggerState) => string);
  /**
   * Whether the trigger is disabled.
   */
  disabled?: boolean;
  /**
   * The child elements.
   */
  children?: React.ReactNode;
}

export interface DialogTriggerState {
  /**
   * Whether the dialog is currently open.
   */
  open: boolean;
  /**
   * Whether the trigger is disabled.
   */
  disabled: boolean;
}

/**
 * A button that opens the dialog.
 * Renders a `<button>` element.
 */
// eslint-disable-next-line import/export
export const DialogTrigger = React.forwardRef(function DialogTrigger(
  props: DialogTriggerProps,
  ref: React.ForwardedRef<HTMLButtonElement>,
) {
  // @focus-start @padding 1
  const { className, disabled, children, ...other } = props;

  const state: DialogTriggerState = React.useMemo(
    () => ({
      open: false,
      disabled: disabled ?? false,
    }),
    [disabled],
  );

  const computedClassName = typeof className === 'function' ? className(state) : className;

  return (
    <button type="button" ref={ref} className={computedClassName} disabled={disabled} {...other}>
      {children}
    </button>
  );
  // @focus-end
});

// eslint-disable-next-line @typescript-eslint/no-namespace, import/export
export namespace DialogTrigger {
  export type Props = DialogTriggerProps;
  export type State = DialogTriggerState;
}
