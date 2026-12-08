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

export function isSupportedErrorConstructor(name: string): boolean;

interface MessageNode<Expression> {
  type: string;
  value?: unknown;
  operator?: string;
  left?: MessageNode<Expression>;
  right?: MessageNode<Expression>;
  quasis?: readonly { value: { cooked?: string | null } }[];
  expressions?: readonly Expression[];
}

export function readErrorMessage<Expression>(node: MessageNode<Expression>): {
  message: string;
  leadingText: string;
  expressions: readonly Expression[];
} | null;

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
