import type { ParserOptions } from '@mui/internal-typescript-api-extractor';

/**
 * Props to re-include for a single externally declared type. Either a list of
 * prop names, or an object that additionally pins the package the type must be
 * declared in — use the object form when another installed package could
 * declare a type with the same name.
 */
export type InheritedExternalPropsEntry =
  | string[]
  | {
      /** Name of the package the type must be declared in (e.g. `@base-ui/react`). */
      from: string;
      props: string[];
    };

/**
 * Props to re-include when they are inherited from externally declared types,
 * keyed by the name of the type (interface or type alias) that declares them.
 *
 * @example { BaseUIComponentProps: ['className', 'render', 'style'] }
 * @example { BaseUIComponentProps: { from: '@base-ui/react', props: ['className'] } }
 */
export interface InheritedExternalPropsConfig {
  [typeName: string]: InheritedExternalPropsEntry;
}

/** Tells the extractor which props declared in installed packages to keep. */
export function selectInheritedProps(
  config: InheritedExternalPropsConfig = {},
): NonNullable<ParserOptions['shouldIncludeExternalProperty']> {
  return ({ name, typeName, packageName }) => {
    if (typeName === undefined || !Object.hasOwn(config, typeName)) {
      return false;
    }

    const entry = config[typeName];

    if (Array.isArray(entry)) {
      return entry.includes(name);
    }

    return entry.from === packageName && entry.props.includes(name);
  };
}
