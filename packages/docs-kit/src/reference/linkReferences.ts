import { isSingleExport, referenceKey, TYPES_VERSION, validateModuleName } from './snapshotKeys.js';
import type {
  AdditionalType,
  ReferenceInput,
  ReferencePart,
  ReferenceSnapshot,
  ReferenceSupplement,
} from './referenceTypes.js';

export type Groups = ReadonlyMap<string, readonly ReferenceInput[]>;

export type Parts = ReadonlyMap<string, ReferencePart>;

type Links = Record<string, string>;

export function requireEntry<T>(map: ReadonlyMap<string, T>, key: string): T {
  const value = map.get(key);

  if (value === undefined) {
    throw new Error(`Missing type data for "${key}".`);
  }

  return value;
}

export function fail(reference: ReferenceInput, message: string) {
  const source = reference.file ?? reference.path;
  const location = source ? `${source}${reference.line ? `:${reference.line}` : ''}: ` : '';

  return new Error(`${location}${message}`);
}

export function groupReferences(refs: readonly ReferenceInput[]) {
  const groups = new Map<string, ReferenceInput[]>();

  for (const reference of refs) {
    validateModuleName(reference.of);
    const group = groups.get(reference.of) ?? [];
    group.push(reference);
    groups.set(reference.of, group);
  }

  return groups;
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

export function getLinks(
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

export function createSnapshot(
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

/** Adds the links between modules and pages. They depend on page URLs and headings, not on types. */
export function linkModules(
  groups: Groups,
  partsByModule: ReadonlyMap<string, Parts>,
  supplements: ReadonlyMap<string, ReferenceSupplement>,
) {
  const index = getLinks(groups, partsByModule, supplements);
  const modules: Record<string, ReferenceSnapshot> = {};
  Object.setPrototypeOf(modules, null);

  for (const [of, parts] of partsByModule) {
    modules[of] = createSnapshot(parts, of, index, requireEntry(supplements, of));
  }

  const links = index.canonical;

  for (const aliases of index.local.values()) {
    for (const [name, href] of Object.entries(aliases)) {
      links[name] ??= href;
    }
  }

  return { modules, links };
}
