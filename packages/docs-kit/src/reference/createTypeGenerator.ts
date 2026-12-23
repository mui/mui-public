import { dirname, join, resolve, sep } from 'node:path';
import ts from 'typescript';
import { parseFromProgram } from '@mui/internal-typescript-api-extractor';
import type { ResolvedModuleNode } from '@mui/internal-typescript-api-extractor';
import {
  ADDITIONAL_PART,
  getTypesPath,
  isSingleExport,
  referenceKey,
  TYPES_VERSION,
  validateModuleName,
} from './snapshotKeys.js';
import { createTypeCache, hostQueries } from './typeCache.js';
import type { TypeCache } from './typeCache.js';
import { createPart, getModuleTypes, makeTypeAliases } from './formatReference.js';
import { CONFIG_FILE } from '../docsConfig.js';
import { writeChanged } from '../generation/writeChanged.js';

import type {
  AdditionalType,
  ReferenceConfig,
  ReferenceGeneration,
  ReferenceInput,
  ReferencePart,
  ReferenceSnapshot,
  ReferenceSupplement,
} from './referenceTypes.js';

type ModelExport = ResolvedModuleNode['exports'][number];

type Groups = ReadonlyMap<string, readonly ReferenceInput[]>;

type Parts = ReadonlyMap<string, ReferencePart>;

type Links = Record<string, string>;

type Aliases = ReadonlyMap<string, string>;

interface GeneratorOptions {
  root: string;
  outputDir?: string;
  types: ReferenceConfig;
  references?: readonly ReferenceInput[];
}

interface ProgramResolutions extends ts.Program {
  forEachResolvedModule(
    visit: (resolution: ts.ResolvedModuleWithFailedLookupLocations) => void,
    file: ts.SourceFile,
  ): void;
}

function hasResolutions(program: ts.Program): program is ProgramResolutions {
  return 'forEachResolvedModule' in program && typeof program.forEachResolvedModule === 'function';
}

function requireEntry<T>(map: ReadonlyMap<string, T>, key: string): T {
  const value = map.get(key);

  if (value === undefined) {
    throw new Error(`Missing type data for "${key}".`);
  }

  return value;
}

function readConfig(root: string, types: ReferenceConfig) {
  const configFile = resolve(root, types.tsconfig ?? 'tsconfig.json');

  const config = ts.getParsedCommandLineOfConfigFile(
    configFile,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );

  if (!config) {
    throw new Error(`Could not read "${configFile}".`);
  }

  const errors = config.errors.filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );

  if (errors.length) {
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext(errors, {
        getCanonicalFileName: (name) => name,
        getCurrentDirectory: () => root,
        getNewLine: () => '\n',
      }),
    );
  }

  return {
    configFile,
    options: {
      ...config.options,
      rootDir: types.rootDir
        ? resolve(root, types.rootDir)
        : (config.options.rootDir ?? dirname(configFile)),
      noEmit: true,
      incremental: false,
      composite: false,
    },
  };
}

function fail(reference: ReferenceInput, message: string) {
  const source = reference.file ?? reference.path;
  const location = source ? `${source}${reference.line ? `:${reference.line}` : ''}: ` : '';

  return new Error(`${location}${message}`);
}

function resolveModules(
  root: string,
  refs: Groups,
  options: ts.CompilerOptions,
  host: ts.CompilerHost,
) {
  return new Map(
    Array.from(refs, ([of, references]) => {
      const module = ts.resolveModuleName(
        of,
        join(root, CONFIG_FILE),
        options,
        host,
      ).resolvedModule;

      if (!module) {
        throw fail(
          references[0],
          `Could not resolve reference module "${of}" using the configured tsconfig.`,
        );
      }

      return [of, module.resolvedFileName];
    }),
  );
}

function groupReferences(refs: readonly ReferenceInput[]) {
  const groups = new Map<string, ReferenceInput[]>();

  for (const reference of refs) {
    validateModuleName(reference.of);
    const group = groups.get(reference.of) ?? [];
    group.push(reference);
    groups.set(reference.of, group);
  }

  return groups;
}

function createHost(options: ts.CompilerOptions, cache?: TypeCache) {
  const host = ts.createCompilerHost(options);

  for (const name of hostQueries) {
    const query = host[name]?.bind(host);

    if (cache && query) {
      Object.assign(host, { [name]: cache.record<ReturnType<typeof query>>(name, query) });
    }
  }

  const originalGetSource = host.getSourceFile.bind(host);
  const sources = new Map<string, ts.SourceFile>();

  host.getSourceFile = (file, language, onError, forceNew) => {
    if (sources.has(file) && !forceNew) {
      return sources.get(file);
    }

    const source = originalGetSource(file, language, onError, forceNew);

    if (source) {
      sources.set(file, source);
    }

    return source;
  };

  return { host, sources };
}

function completeType(program: ts.Program, file: string, entry: AdditionalType): AdditionalType {
  if (entry.reExportOf || entry.code?.startsWith(`type ${entry.name.replaceAll('.', '')}<`)) {
    return entry;
  }

  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  let symbol = source && checker.getSymbolAtLocation(source);

  for (const part of entry.name.split('.')) {
    if (!symbol) {
      return entry;
    }

    symbol = checker.getExportsOfModule(symbol).find((entry) => entry.name === part);

    // eslint-disable-next-line no-bitwise
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
      symbol = checker.getAliasedSymbol(symbol);
    }
  }

  const declaration = symbol?.declarations?.find(ts.isTypeAliasDeclaration);

  // A resolved conditional type can lose the generic that controls its branches.
  if (!declaration || (entry.code && !declaration.typeParameters?.length)) {
    return entry;
  }

  return { ...entry, code: declaration.getText() };
}

function getDependencies(program: ts.Program, file: string) {
  if (!hasResolutions(program)) {
    throw new Error('TypeScript does not expose program module resolutions.');
  }

  const visited = new Set<string>();
  const files = [file];

  while (files.length > 0) {
    const next = files.pop();

    if (next === undefined || visited.has(next)) {
      continue;
    }

    visited.add(next);

    const source = program.getSourceFile(next);

    if (!source) {
      continue;
    }

    program.forEachResolvedModule(({ resolvedModule }) => {
      if (resolvedModule && !resolvedModule.isExternalLibraryImport) {
        files.push(resolvedModule.resolvedFileName);
      }
    }, source);
  }

  return visited;
}

function writeSnapshot(file: string, snapshot: ReferenceSnapshot) {
  return writeChanged(file, `${JSON.stringify(snapshot)}\n`);
}

function referenceable(exports: readonly ModelExport[]) {
  return exports.filter(
    (entry) =>
      entry.isValue &&
      entry.isPublic() &&
      ['component', 'function', 'class'].includes(entry.type.kind),
  );
}

function findExport(
  exports: readonly ModelExport[],
  reference: ReferenceInput,
  formatExportName?: ReferenceConfig['formatExportName'],
) {
  const { of, name, part } = reference;
  const values = referenceable(exports);
  const key = referenceKey(name, part);

  const match = values.find(
    (entry) => entry.name === key || formatExportName?.(entry.name) === key,
  );

  if (match) {
    return match;
  }

  if (key === 'default') {
    const topLevel = values.filter((entry) => !entry.name.includes('.'));

    if (topLevel.length === 1) {
      return topLevel[0];
    }
  } else if (!name) {
    const parts = values.filter((entry) => entry.name.split('.').slice(1).join('.') === part);

    if (parts.length === 1) {
      return parts[0];
    }
  }

  throw fail(
    reference,
    `Reference "${of}" has no documented export for "${key}". Available exports: ${values.map((entry) => entry.name).join(', ')}.`,
  );
}

function partLinks(
  part: ReferencePart,
  moduleTypes: readonly AdditionalType[],
  links: Links,
  aliases: Links,
): Links {
  const names = new Set([part.name]);

  for (const entry of part.additionalTypes) {
    if (entry.reExportOf) {
      names.add(entry.reExportOf);
    }
  }

  const tokens = JSON.stringify([part, moduleTypes]).matchAll(/[\w$]+(?:\.[\w$]+)*/g);

  for (const [token] of tokens) {
    names.add(token);
  }

  return Object.fromEntries(
    Array.from(names)
      .filter((name) => Object.hasOwn(links, name) || Object.hasOwn(aliases, name))
      .sort()
      .map((name) => [name, aliases[name] ?? links[name]]),
  );
}

function linkPart(links: Links, aliases: Links, part: ReferencePart, reference: ReferenceInput) {
  if (!reference.url) {
    return;
  }

  const href = reference.anchor ? `${reference.url}#${reference.anchor}` : reference.url;

  if (part.kind !== 'additional') {
    links[part.name] ??= href;

    for (const name of part.aliases) {
      aliases[name] ??= href;
    }

    if (part.kind === 'component') {
      links[`${part.name}.Props`] ??= href;
    }
  }

  for (const entry of part.additionalTypes) {
    const typeHref = entry.reExportOf ? href : `${reference.url}#${entry.id}`;

    links[entry.name] ??= typeHref;

    for (const name of entry.aliases) {
      aliases[name] ??= typeHref;
    }
  }
}

function linkModuleTypes(
  aliases: Links,
  types: readonly AdditionalType[],
  { url }: ReferenceInput,
) {
  if (!url) {
    return;
  }

  for (const { id, name, aliases: names } of types) {
    for (const label of [name, ...names]) {
      aliases[label] ??= `${url}#${id}`;
    }
  }
}

function getLinks(
  groups: Groups,
  partsByModule: ReadonlyMap<string, Parts>,
  supplements: ReadonlyMap<string, ReferenceSupplement>,
) {
  const links: Links = {};
  Object.setPrototypeOf(links, null);
  const local = new Map<string, Links>();

  for (const [of, group] of groups) {
    const parts = partsByModule.get(of);
    const aliases: Links = {};
    Object.setPrototypeOf(aliases, null);
    local.set(of, aliases);

    for (const reference of group) {
      const part = parts?.get(referenceKey(reference.name, reference.part));

      if (part) {
        linkPart(links, aliases, part, reference);
      }
    }

    if (parts && isSingleExport(parts.keys())) {
      linkModuleTypes(aliases, supplements.get(of)?.additionalTypes ?? [], group[0]);
    }
  }

  return { canonical: links, local };
}

function createSnapshot(
  parts: Parts,
  of: string,
  index: ReturnType<typeof getLinks>,
  supplement: ReferenceSupplement,
): ReferenceSnapshot {
  const aliases = requireEntry(index.local, of);
  const moduleTypes = isSingleExport(parts.keys()) ? supplement.additionalTypes : [];

  return {
    version: TYPES_VERSION,
    ...supplement,
    parts: Object.fromEntries(
      Array.from(parts, ([key, part]) => [
        key,
        { ...part, links: partLinks(part, moduleTypes, index.canonical, aliases) },
      ]),
    ),
  };
}

export function createTypeGenerator({
  root,
  outputDir,
  types: settings,
  references = [],
}: GeneratorOptions) {
  let types = settings;
  let cache: TypeCache | undefined;
  let config: ReturnType<typeof readConfig> | undefined;
  let compiler: ReturnType<typeof createHost> | undefined;
  let lastProgram: ts.Program | undefined;
  let modules = new Map<string, string>();
  const partCache = new Map<string, Parts>();
  const supplements = new Map<string, ReferenceSupplement>();
  const parsedModules = new Map<string, { exports: ModelExport[]; aliases: Aliases }>();
  const dependencies = new Map<string, ReadonlySet<string>>();
  let sourceFiles: string[] = [];

  function hasParts(of: string, group: readonly ReferenceInput[]) {
    const keys = new Set(group.map(({ name, part }) => referenceKey(name, part)));

    return Array.from(partCache.get(of)?.keys() ?? []).join() === [...keys].join();
  }

  async function restore() {
    const saved = await cache?.restore();

    if (!saved) {
      return undefined;
    }

    for (const [of, entry] of Object.entries(saved.modules)) {
      modules.set(of, entry.file);
      dependencies.set(entry.file, new Set(entry.dependencies));
      partCache.set(of, new Map(Object.entries(entry.parts)));
      supplements.set(of, entry.supplement);
    }

    sourceFiles = saved.files;

    return saved.changed;
  }

  async function save() {
    await cache?.save({
      files: sourceFiles,
      modules: Object.fromEntries(
        Array.from(modules, ([of, file]) => [
          of,
          {
            file,
            dependencies: [...requireEntry(dependencies, file)],
            parts: Object.fromEntries(requireEntry(partCache, of)),
            supplement: requireEntry(supplements, of),
          },
        ]),
      ),
    });
  }

  function getParts(
    program: ts.Program,
    group: readonly ReferenceInput[],
    file: string,
    previous?: Parts,
  ): Parts {
    const { exports, aliases } = requireEntry(parsedModules, group[0].of);
    const complete = completeType.bind(null, program, file);
    const parts = new Map<string, ReferencePart>();

    for (const reference of group) {
      const key = referenceKey(reference.name, reference.part);

      if (parts.has(key)) {
        continue;
      }

      const cached = previous?.get(key);

      if (cached) {
        parts.set(key, cached);
        continue;
      }

      const entry =
        reference.part === ADDITIONAL_PART
          ? undefined
          : findExport(exports, reference, types.formatExportName);

      const part = createPart(entry, exports, aliases, types);
      part.additionalTypes = part.additionalTypes.map(complete);
      parts.set(key, part);
    }

    return parts;
  }

  function extract(program: ts.Program, of: string, file: string) {
    const model = parseFromProgram(file, program, {
      includeExternalTypes: false,
      // Nested named objects render by name. Anonymous shapes still need their fields.
      shouldResolveObject: ({ name, propertyDepth }) =>
        name && propertyDepth > 0 ? false : undefined,
    });

    const exports = model.exports.filter((entry) => !entry.documentation?.hasTag('ignore'));
    parsedModules.set(of, { exports, aliases: makeTypeAliases(exports, types.formatExportName) });
    dependencies.set(file, getDependencies(program, file));
    partCache.delete(of);
  }

  function getSupplement(
    program: ts.Program,
    of: string,
    file: string,
    parts: Parts,
  ): ReferenceSupplement {
    const { exports, aliases } = requireEntry(parsedModules, of);

    const documented = new Set(
      Array.from(parts.values()).flatMap((part) => [part.name, ...part.aliases]),
    );

    const extras = Object.fromEntries(
      referenceable(exports)
        .filter((entry) => {
          if (documented.has(entry.name)) {
            return false;
          }

          return !exports.some(
            (other) => other.reexportedFrom === entry.name && other.name.includes('.'),
          );
        })
        .map((entry) => [entry.name, createPart(entry, exports, aliases, types)]),
    );

    return {
      extras,
      additionalTypes: getModuleTypes(exports, aliases, types, parts).map((entry) =>
        completeType(program, file, entry),
      ),
    };
  }

  async function generate(
    changedFiles?: readonly string[],
    refs = references,
  ): Promise<ReferenceGeneration> {
    if (!refs.length) {
      return { links: {}, modules: {}, files: [] };
    }

    const groups = groupReferences(refs);
    let changes = changedFiles;
    const previousConfigFile = config?.configFile;

    if (
      !config ||
      !compiler ||
      !changedFiles ||
      changedFiles.some(
        (file) =>
          file === previousConfigFile || /(?:^|\/)(?:package|tsconfig[^/]*)\.json$/.test(file),
      )
    ) {
      const isFirstRun = !config;
      config = readConfig(root, settings);
      cache = outputDir
        ? createTypeCache(outputDir, { root, options: config.options, types: settings })
        : undefined;
      types = cache?.recordNames(settings) ?? settings;
      compiler = createHost(config.options, cache);
      lastProgram = undefined;
      parsedModules.clear();
      dependencies.clear();
      partCache.clear();

      if (isFirstRun) {
        changes = await restore();
      }
    }

    const nextModules = resolveModules(root, groups, config.options, compiler.host);

    const modulesChanged =
      nextModules.size !== modules.size ||
      Array.from(nextModules, ([of, file]) => modules.get(of) !== file).some(Boolean);

    let program = lastProgram;

    const isMissing = Array.from(groups).some(
      ([of, group]) => !parsedModules.has(of) && !hasParts(of, group),
    );

    if (isMissing || modulesChanged || (changes?.length ?? 0) > 0) {
      for (const file of changes ?? []) {
        compiler.sources.delete(file);
      }

      const unknownChange = changes?.some(
        (file) =>
          /\.[cm]?tsx?$/.test(file) &&
          !program?.getSourceFile(file) &&
          !Array.from(dependencies.values()).some((files) => files.has(file)),
      );

      const editedFile = changes?.length === 1 && changes[0];
      program = ts.createProgram({
        rootNames: [...new Set(nextModules.values())],
        options: config.options,
        host: compiler.host,
        oldProgram: modulesChanged || unknownChange ? undefined : program,
      });

      lastProgram = program;

      // TypeScript reuses the first resolved order of shared unions. Resolve the
      // most documented modules before smaller consumers of the same types.
      const entries = [...nextModules].sort(
        ([left], [right]) =>
          requireEntry(groups, right).length - requireEntry(groups, left).length ||
          left.localeCompare(right, 'en'),
      );

      const owner =
        editedFile &&
        entries.find(
          ([of, file]) => partCache.has(of) && editedFile.startsWith(dirname(file) + sep),
        );

      if (owner && outputDir) {
        const [of, file] = owner;
        extract(program, of, file);
        const parts = getParts(program, requireEntry(groups, of), file);
        const supplement = getSupplement(program, of, file, parts);
        partCache.set(of, parts);
        supplements.set(of, supplement);
        await writeSnapshot(
          getTypesPath(outputDir, of),
          createSnapshot(parts, of, getLinks(groups, partCache, supplements), supplement),
        );
        entries.splice(entries.indexOf(owner), 1);
      }

      for (const [of, file] of entries) {
        const previous = dependencies.get(file);

        if (
          (parsedModules.has(of) || hasParts(of, requireEntry(groups, of))) &&
          modules.get(of) === file &&
          !unknownChange &&
          !changes?.some((path) => previous?.has(path))
        ) {
          continue;
        }

        extract(program, of, file);
      }

      for (const of of modules.keys()) {
        if (!nextModules.has(of)) {
          parsedModules.delete(of);
          partCache.delete(of);
          supplements.delete(of);
        }
      }

      modules = nextModules;

      sourceFiles = program
        .getSourceFiles()
        .map((source) => source.fileName)
        .filter((file) => !file.includes('/node_modules/'));
    }

    const snapshots: Record<string, ReferenceSnapshot> = {};
    Object.setPrototypeOf(snapshots, null);

    for (const [of, group] of groups) {
      if (hasParts(of, group)) {
        continue;
      }

      if (!program) {
        throw new Error(`Missing TypeScript program for "${of}".`);
      }

      const file = requireEntry(modules, of);
      const parts = getParts(program, group, file, partCache.get(of));
      partCache.set(of, parts);
      supplements.set(of, getSupplement(program, of, file, parts));
    }

    const index = getLinks(groups, partCache, supplements);

    for (const [of, parts] of partCache) {
      snapshots[of] = createSnapshot(parts, of, index, requireEntry(supplements, of));
    }

    if (outputDir) {
      await Promise.all(
        Object.entries(snapshots).map(([of, snapshot]) =>
          writeSnapshot(getTypesPath(outputDir, of), snapshot),
        ),
      );
    }

    await save();

    const links = index.canonical;

    for (const aliases of index.local.values()) {
      for (const [name, href] of Object.entries(aliases)) {
        links[name] ??= href;
      }
    }

    return {
      modules: snapshots,
      links,
      files: sourceFiles,
    };
  }

  return { generate };
}
