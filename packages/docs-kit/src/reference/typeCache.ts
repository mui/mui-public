import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type ts from 'typescript';
import { writeChanged } from '../generation/writeChanged.js';
import type { ReferenceConfig, ReferencePart, ReferenceSupplement } from './referenceTypes.js';

const CACHE_FILE = '.cache/types.json';
const READ_FILE = 'readFile';

export const hostQueries = [
  READ_FILE,
  'fileExists',
  'directoryExists',
  'getDirectories',
  'realpath',
] as const;

type Answer = string | string[] | boolean | null;

type Answers = Record<string, Record<string, Answer>>;

interface Settings {
  root: string;
  options: ts.CompilerOptions;
  declarations: string[];
  types: ReferenceConfig;
}

interface CachedModule {
  file: string;
  dependencies: string[];
  parts: Record<string, ReferencePart>;
  supplement: ReferenceSupplement;
}

interface SavedTypes {
  files: string[];
  modules: Record<string, CachedModule>;
}

interface CacheFile extends SavedTypes {
  key: string;
  answers: Answers;
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('base64url');
}

function hashCode(dir: string) {
  const sources = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.m?[jt]s$/.test(file) && !file.includes('node_modules'))
    .sort()
    .map((file) => readFileSync(join(dir, file), 'utf8'));

  return digest(sources.join('\0'));
}

/** Changes with the settings and the extraction code. */
function getCacheKey(settings: Settings) {
  const extractor = import.meta.resolve('@mui/internal-typescript-api-extractor');
  const code = [import.meta.url, extractor].map((url) => hashCode(dirname(fileURLToPath(url))));

  // JSON omits functions, so a formatter added later would go unnoticed.
  const hasFormatter = Boolean(settings.types.formatExportName);

  return digest(JSON.stringify([code, settings, hasFormatter]));
}

async function readCache(file: string): Promise<CacheFile | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Saves extracted types with every outside answer they depend on, such as file contents. */
export function createTypeCache(outputDir: string, settings: Settings) {
  const file = join(outputDir, CACHE_FILE);
  const key = getCacheKey(settings);
  const queries = new Map<string, (input: string) => Answer>();
  let answers: Answers = {};

  function record<Output extends Answer | undefined>(
    name: string,
    query: (input: string) => Output,
  ) {
    const summarize = (output: Output) =>
      (name === READ_FILE && typeof output === 'string' ? digest(output) : output) ?? null;

    queries.set(name, (input) => summarize(query(input)));

    return (input: string) => {
      const output = query(input);
      answers[name] ??= {};
      answers[name][input] = summarize(output);

      return output;
    };
  }

  function recordNames(types: ReferenceConfig): ReferenceConfig {
    const { formatExportName } = types;

    return formatExportName
      ? { ...types, formatExportName: record('formatExportName', formatExportName) }
      : types;
  }

  /** Files that changed since the last run, or undefined when other answers did. */
  function findChanges(cache: CacheFile) {
    const sources = new Set(Object.values(cache.modules).flatMap((entry) => entry.dependencies));
    const changed: string[] = [];

    for (const [name, inputs] of Object.entries(cache.answers)) {
      for (const [input, previous] of Object.entries(inputs)) {
        const answer = queries.get(name)?.(input);

        if (JSON.stringify(answer) === JSON.stringify(previous)) {
          continue;
        }

        if (name !== READ_FILE || answer === null || !sources.has(input)) {
          return undefined;
        }

        changed.push(input);
      }
    }

    return changed;
  }

  async function restore() {
    const cache = await readCache(file);
    const changed = cache?.key === key ? findChanges(cache) : undefined;

    if (!cache || !changed) {
      return undefined;
    }

    answers = cache.answers;

    return { ...cache, changed };
  }

  function save(cache: SavedTypes) {
    return writeChanged(file, JSON.stringify({ key, answers, ...cache } satisfies CacheFile));
  }

  return { record, recordNames, restore, save };
}

export type TypeCache = ReturnType<typeof createTypeCache>;
