import type { PluginObject, PluginPass, types as BabelTypes } from '@babel/core';

export interface Options {
  errorCodesPath?: string;
  runtimeModule?: string;
  detection?: 'opt-in' | 'opt-out';
  outExtension?: string;
  collectErrors?: Set<string | Error>;
}

export function getErrorMinification(
  comments: readonly { value: string }[],
  detection: NonNullable<Options['detection']>,
): 'enabled' | 'disabled' | 'unmarked';

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
