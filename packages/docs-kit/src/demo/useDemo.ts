'use client';

import * as React from 'react';
import copyText from 'clipboard-copy';
import type { JsonValue } from './exportDemo.js';
import type { CodeBlockProps } from '../codeBlock/useCodeBlock.js';

export interface DemoFile extends CodeBlockProps {
  name: string;
  path: string;
}

export interface DemoVariant {
  name: string;
  label: string;
  live: React.ReactNode;
  files: DemoFile[];
  dependencies: string[];
  metadata?: Record<string, JsonValue>;
  transforms?: Record<string, DemoFile[]>;
}

export interface DemoProps {
  variants: DemoVariant[];
  id: string;
  src: string;
  name?: string;
  className?: string;
}

const changeEvent = 'docs-kit:preference';
const copyFeedbackMs = 2000;
const preferences = new Map<string, string>();

function preference(key: string) {
  try {
    return preferences.get(key) ?? localStorage.getItem(key);
  } catch {
    return preferences.get(key);
  }
}

function subscribe(update: () => void) {
  window.addEventListener('storage', update);
  window.addEventListener(changeEvent, update);

  return () => {
    window.removeEventListener('storage', update);
    window.removeEventListener(changeEvent, update);
  };
}

export function usePreference(names: readonly string[]): [string, (value: string) => void] {
  const key = `_docs_variant_pref:${names.map(encodeURIComponent).join(':')}`;

  const preferred = React.useSyncExternalStore(
    subscribe,
    () => preference(key),
    () => null,
  );

  const save = React.useCallback(
    (value: string) => {
      try {
        localStorage.setItem(key, value);
        preferences.delete(key);
      } catch {
        preferences.set(key, value);
      }

      window.dispatchEvent(new Event(changeEvent));
    },
    [key],
  );

  return [preferred && names.includes(preferred) ? preferred : names[0], save];
}

function fileSlug(value: string) {
  return value
    .replace(/^_/, 'private-')
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

export function anchorForFile(id: string, variant: string, file?: string) {
  return [id, fileSlug(variant), file && fileSlug(file)].filter(Boolean).join(':');
}

export function useDemo(
  { variants, id }: Pick<DemoProps, 'id' | 'variants'>,
  names: readonly string[] = variants.map((variant) => variant.name),
) {
  const [preferred, setPreferred] = usePreference(names);
  const [local, setLocal] = React.useState<string>();
  const [filename, setFile] = React.useState<string>();
  const [expanded, setExpanded] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const variant = variants.find((item) => item.name === (local ?? preferred)) ?? variants[0];
  const file = variant.files.find((item) => item.name === filename) ?? variant.files[0];

  React.useEffect(() => {
    function readHash() {
      const hash = window.location.hash.slice(1);

      const item = variants.find(
        (v) =>
          hash === anchorForFile(id, v.name) || hash.startsWith(`${anchorForFile(id, v.name)}:`),
      );

      if (item) {
        setLocal(item.name);
        setFile(item.files.find((f) => anchorForFile(id, item.name, f.name) === hash)?.name);
        setExpanded(true);
      }
    }

    readHash();
    window.addEventListener('hashchange', readHash);

    return () => window.removeEventListener('hashchange', readHash);
  }, [id, variants]);

  React.useEffect(() => {
    if (!copied) {
      return undefined;
    }

    const timer = setTimeout(() => setCopied(false), copyFeedbackMs);

    return () => clearTimeout(timer);
  }, [copied]);

  function setVariant(value: string) {
    setLocal(undefined);
    setFile(undefined);
    setPreferred(value);
  }

  async function copy() {
    await copyText(file.source);
    setCopied(true);
  }

  return {
    variant,
    file,
    setVariant,
    setFile,
    expanded,
    setExpanded,
    copy,
    copied,
    lineCount: file.source.trimEnd().split('\n').length,
    anchor: anchorForFile(id, variant.name, file.name),
  };
}
