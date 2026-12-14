import type { PluginObject, PluginPass, types as BabelTypes } from '@babel/core';

export interface Options {
  errorCodesPath?: string;
  /**
   * Module whose default export formats minified errors. It is called with
   * `(code, ...runtimeValues)` in production. Development code appends the message template, in
   * which each `%s` stands for the next runtime value: `(code, ...runtimeValues, template)`.
   */
  runtimeModule?: string;
  detection?: 'opt-in' | 'opt-out';
  outExtension?: string;
  collectErrors?: Set<string | Error>;
}

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
