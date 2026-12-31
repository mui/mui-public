import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { parseFromProgram } from '@mui/internal-typescript-api-extractor';
import type { ResolvedModuleNode } from '@mui/internal-typescript-api-extractor';
import { ADDITIONAL_PART, referenceKey } from './snapshotKeys.js';
import {
  createSnapshot,
  fail,
  getLinks,
  groupReferences,
  linkModules,
  requireEntry,
} from './linkReferences.js';
import type { Groups, Parts } from './linkReferences.js';
import { createTypeCache, hostQueries } from './typeCache.js';
import type { TypeCache } from './typeCache.js';
import { createPart, getModuleTypes, isPart, makeTypeAliases } from './formatReference.js';
import { CONFIG_FILE } from '../docsConfig.js';
import { getOpenedAt } from './openedPages.js';
import { writeSnapshot } from './readSnapshot.js';

import type {
  AdditionalType,
  ReferenceConfig,
  ReferenceGeneration,
  ReferenceInput,
  ReferencePart,
  ReferenceSupplement,
} from './referenceTypes.js';

const NODE_MODULES = '/node_modules/';

type ModelExport = ResolvedModuleNode['exports'][number];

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

function isDeclaration(root: string, file: string) {
  const isGenerated = /(?:^|\/)\.[^./]/.test(relative(root, file));

  return /\.d\.[cm]?ts$/.test(file) && !isGenerated;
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
    declarations: config.fileNames.filter((file) => isDeclaration(root, file)),
    options: {
      ...config.options,
      rootDir: types.rootDir
        ? resolve(root, types.rootDir)
        : (config.options.rootDir ?? dirname(configFile)),
      noEmit: true,
      incremental: false,
      composite: false,
      // Otherwise the order of shared unions depends on which modules are extracted.
      stableTypeOrdering: true,
    },
  };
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

/** Leaves out files such as next-env.d.ts, which only load other types. */
function declaresTypes(host: ts.CompilerHost, file: string) {
  return host
    .getSourceFile(file, ts.ScriptTarget.Latest)
    ?.statements.some(
      (statement) => !ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement),
    );
}

function isPackageGeneric(program: ts.Program, type: ts.TypeNode) {
  if (!ts.isTypeReferenceNode(type) || !type.typeArguments?.length) {
    return false;
  }

  const checker = program.getTypeChecker();
  const symbol = checker.getSymbolAtLocation(type.typeName);

  // eslint-disable-next-line no-bitwise
  const isAlias = symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0;
  const target = isAlias ? checker.getAliasedSymbol(symbol) : symbol;
  const source = target?.declarations?.[0].getSourceFile();

  return Boolean(
    source?.fileName.includes(NODE_MODULES) && !program.isSourceFileDefaultLibrary(source),
  );
}

function isConstructor(checker: ts.TypeChecker, type: ts.TypeNode) {
  return (
    ts.isTypeQueryNode(type) && checker.getTypeAtLocation(type).getConstructSignatures().length > 0
  );
}

function completeType(program: ts.Program, file: string, entry: AdditionalType): AdditionalType {
  if (entry.reExportOf) {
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
  const name = entry.name.replaceAll('.', '');

  if (declaration && isConstructor(checker, declaration.type)) {
    return { ...entry, code: `type ${name} = ${declaration.type.getText()};` };
  }

  if (entry.code?.startsWith(`type ${name}<`)) {
    return entry;
  }

  if (
    declaration &&
    !declaration.typeParameters?.length &&
    isPackageGeneric(program, declaration.type)
  ) {
    return { ...entry, code: `type ${name} = ${declaration.type.getText()};` };
  }

  // A resolved conditional type can lose the generic that controls its branches.
  if (!declaration || (entry.code && !declaration.typeParameters?.length)) {
    return entry;
  }

  if (!symbol || declaration.typeParameters?.length) {
    const start = declaration.name.getStart() - declaration.getStart();

    return { ...entry, code: `type ${declaration.getText().slice(start)}` };
  }

  const text = checker.typeToString(
    checker.getDeclaredTypeOfSymbol(symbol),
    undefined,
    // eslint-disable-next-line no-bitwise
    ts.TypeFormatFlags.InTypeAlias | ts.TypeFormatFlags.NoTruncation,
  );

  return { ...entry, code: `type ${name} = ${text};` };
}

function getDependencies(program: ts.Program, entries: readonly string[]) {
  if (!hasResolutions(program)) {
    throw new Error('TypeScript does not expose program module resolutions.');
  }

  const visited = new Set<string>();
  const files = [...entries];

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
      if (resolvedModule && !resolvedModule.resolvedFileName.includes(NODE_MODULES)) {
        files.push(resolvedModule.resolvedFileName);
      }
    }, source);
  }

  return visited;
}

function referenceable(exports: readonly ModelExport[]) {
  return exports.filter(isPart);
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
  const outdated = new Set<string>();
  let sourceFiles: string[] = [];
  let declarations: string[] = [];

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
      parts.set(key, { ...part, additionalTypes: part.additionalTypes.map(complete) });
    }

    return parts;
  }

  function extract(program: ts.Program, of: string, file: string) {
    const model = parseFromProgram(file, program, {
      includeExternalTypes: false,
      // Nested named objects render by name. Anonymous shapes still need their fields.
      shouldResolveObject: ({ name, propertyDepth }) =>
        name && propertyDepth > 0 ? false : undefined,
      shouldIncludeExternalProperty: ({ name, typeName = '', packageName }) => {
        const inherited = types.inheritedExternalProps?.[typeName];

        return (
          inherited !== undefined &&
          inherited.from === packageName &&
          inherited.props.includes(name)
        );
      },
    });

    const exports = model.exports.filter((entry) => !entry.documentation?.hasTag('ignore'));
    parsedModules.set(of, { exports, aliases: makeTypeAliases(exports, types.formatExportName) });
    dependencies.set(file, getDependencies(program, [file, ...declarations]));
  }

  function getSupplement(
    program: ts.Program,
    of: string,
    file: string,
    parts: Parts,
  ): ReferenceSupplement {
    const { exports, aliases } = requireEntry(parsedModules, of);

    const complete = completeType.bind(null, program, file);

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
        .map((entry) => {
          const part = createPart(entry, exports, aliases, types);

          return [entry.name, { ...part, additionalTypes: part.additionalTypes.map(complete) }];
        }),
    );

    return {
      extras,
      additionalTypes: getModuleTypes(exports, aliases, types, parts).map(complete),
    };
  }

  function sortByOpened(names: ReadonlySet<string>) {
    if (!outputDir) {
      return [...names];
    }

    return Array.from(names, (of) => ({ of, openedAt: getOpenedAt(outputDir, of) }))
      .sort((a, b) => b.openedAt - a.openedAt)
      .map(({ of }) => of);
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
        ? createTypeCache(outputDir, {
            root,
            options: config.options,
            declarations: config.declarations,
            types: settings,
          })
        : undefined;
      types = cache?.recordNames(settings) ?? settings;
      compiler = createHost(config.options, cache);

      const { host } = compiler;
      declarations = config.declarations.filter((file) => declaresTypes(host, file));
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

    if (isMissing || modulesChanged || outdated.size > 0 || (changes?.length ?? 0) > 0) {
      for (const file of changes ?? []) {
        compiler.sources.delete(file);
      }

      const unknownChange = changes?.some(
        (file) =>
          /\.[cm]?tsx?$/.test(file) &&
          !program?.getSourceFile(file) &&
          !Array.from(dependencies.values()).some((files) => files.has(file)),
      );

      program = ts.createProgram({
        rootNames: [...new Set([...nextModules.values(), ...declarations])],
        options: config.options,
        host: compiler.host,
        oldProgram: modulesChanged || unknownChange ? undefined : program,
      });

      lastProgram = program;

      for (const [of, file] of nextModules) {
        const previous = dependencies.get(file);

        if (
          (parsedModules.has(of) || hasParts(of, requireEntry(groups, of))) &&
          modules.get(of) === file &&
          !unknownChange &&
          !changes?.some((path) => previous?.has(path))
        ) {
          continue;
        }

        outdated.add(of);
      }

      for (const of of modules.keys()) {
        if (!nextModules.has(of)) {
          parsedModules.delete(of);
          partCache.delete(of);
          supplements.delete(of);
          outdated.delete(of);
        }
      }

      modules = nextModules;

      sourceFiles = program
        .getSourceFiles()
        .map((source) => source.fileName)
        .filter((file) => !file.includes(NODE_MODULES));

      // Links need the types of every module.
      const canLink = Array.from(groups.keys()).every((of) => partCache.has(of));
      const names = sortByOpened(outdated);

      for (const of of names) {
        const file = requireEntry(modules, of);
        extract(program, of, file);
        const parts = getParts(program, requireEntry(groups, of), file);
        const supplement = getSupplement(program, of, file, parts);
        partCache.set(of, parts);
        supplements.set(of, supplement);
        outdated.delete(of);

        // Each write can refresh every open page, so the other modules are written together below.
        if (outputDir && canLink && of === names[0]) {
          const links = getLinks(groups, partCache, supplements);
          // eslint-disable-next-line no-await-in-loop -- Extraction blocks, so finish this write first.
          await writeSnapshot(outputDir, of, createSnapshot(parts, of, links, supplement));
        }
      }
    }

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

    const { modules: snapshots, links } = linkModules(groups, partCache, supplements);

    if (outputDir) {
      await Promise.all(
        Object.entries(snapshots).map(([of, snapshot]) => writeSnapshot(outputDir, of, snapshot)),
      );
    }

    await save();

    return {
      modules: snapshots,
      links,
      files: sourceFiles,
    };
  }

  return { generate };
}
