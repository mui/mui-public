'use client';

import * as React from 'react';
import copyText from 'clipboard-copy';
import { CodeBlock } from '../code/CodeBlock.js';
import type { CodeBlockProps } from '../code/CodeBlock.js';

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
  classNames: string[];
  transforms?: Record<string, DemoFile[]>;
}

export interface DemoProps {
  variants: DemoVariant[];
  id: string;
  src: string;
  name?: string;
  className?: string;
}

const preferenceKey = '_docs_variant_pref:CssModules:Tailwind';
const defaultVariant = 'CssModules';
const changeEvent = 'docs-kit:preference';
const copyFeedbackMs = 2000;
let fallback = defaultVariant;

function preference() {
  try {
    return localStorage.getItem(preferenceKey) || fallback;
  } catch {
    return fallback;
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

function savePreference(value: string) {
  fallback = value;

  try {
    localStorage.setItem(preferenceKey, value);
  } catch {
    // Storage can be blocked in embedded previews.
  }

  window.dispatchEvent(new Event(changeEvent));
}

export function usePreference(): [string, (value: string) => void] {
  return [React.useSyncExternalStore(subscribe, preference, () => defaultVariant), savePreference];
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

export function useDemo({ variants, id }: DemoProps) {
  const [preferred, setPreferred] = usePreference();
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

export function Demo(props: DemoProps) {
  const { file, variant, setVariant, setFile, copy, copied } = useDemo(props);

  return (
    <section className={props.className}>
      {variant.live}
      {props.variants.map((item) => (
        <button type="button" key={item.name} onClick={() => setVariant(item.name)}>
          {item.label}
        </button>
      ))}
      {variant.files.map((item) => (
        <button type="button" key={item.name} onClick={() => setFile(item.name)}>
          {item.name}
        </button>
      ))}
      <button type="button" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      <CodeBlock {...file} />
    </section>
  );
}
