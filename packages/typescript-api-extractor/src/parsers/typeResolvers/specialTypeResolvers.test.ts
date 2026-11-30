import path from 'node:path';
import type ts from 'typescript';
import { expect, it } from 'vitest';
import { parseFromProgram } from '../../index';
import type { ParserWarning } from '../../index';
import { createInMemoryProgram } from '../../../test/support/inMemoryProgram';

// Open string unions such as `'small' | (string & {})` suggest known values while still
// accepting any string. `keyof` cannot resolve their `string & {}` key, so a constraint
// over their keys warns.
const openUnionKeys = "keyof Record<'small' | 'large' | (string & {}), number>";
const substitutionTypeSource = 'export type X<T> = T extends string ? T : never;';
const substitutionTypeWithUnsupportedConstraintSource = `export type X<T extends ${openUnionKeys}> = T extends string ? T : never;`;
const substitutionObjectTypeWithUnsupportedConstraintSource = `export type X<T extends ${openUnionKeys}> = T extends string ? { v: T } : never;`;
const extractUtilitySource = 'export type StringKeys<T> = Extract<keyof T, string>;';
const constrainedExtractUtilitySource =
  'export type KeepStrings<T extends string> = Extract<T, string>;';
const shadowedExtractSource = `type Extract<T, U> = T extends U ? T : number;
export type ShadowedExtract<T> = Extract<T, string>;`;

it('resolves the built-in Extract utility from its base constraint', () => {
  const filePath = '/virtual/extract-utility.ts';

  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, extractUtilitySource),
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'intrinsic',
    intrinsic: 'string',
  });
});

it('keeps the type parameter when Extract narrows a constrained type parameter', () => {
  const filePath = '/virtual/constrained-extract-utility.ts';

  // `Extract<T, string>` with `T extends string` is exactly `T`, so it must
  // resolve like the equivalent `T extends string ? T : never` conditional
  // instead of collapsing to the `string` base constraint.
  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, constrainedExtractUtilitySource),
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'union',
    types: [
      {
        kind: 'typeParameter',
        name: 'T',
        constraint: {
          kind: 'intrinsic',
          intrinsic: 'string',
        },
      },
    ],
  });
});

it('does not treat a local Extract alias as the built-in utility', () => {
  const filePath = '/virtual/shadowed-extract.ts';

  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, shadowedExtractSource),
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'union',
    types: [
      {
        kind: 'typeParameter',
        name: 'T',
      },
      {
        kind: 'intrinsic',
        intrinsic: 'number',
      },
    ],
  });
});

it('resolves substitution types from representable base types', () => {
  const filePath = '/virtual/substitution-fallback.ts';

  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, substitutionTypeSource),
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'union',
    types: [
      {
        kind: 'typeParameter',
        name: 'T',
      },
    ],
  });
});

it('does not report unsupported warnings when a substitution fallback succeeds', () => {
  const filePath = '/virtual/substitution-fallback-warning.ts';
  const warnings: ParserWarning[] = [];

  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, substitutionTypeWithUnsupportedConstraintSource),
    {
      onWarning: (warning) => {
        warnings.push(warning);
      },
    },
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'union',
    types: [
      {
        kind: 'intrinsic',
        intrinsic: 'string',
      },
    ],
  });
  expect(warnings).toEqual([]);
});

it('reports conditional name warnings when the resolved type keeps the conditional alias name', () => {
  const filePath = '/virtual/substitution-fallback-object-warning.ts';
  const warnings: ParserWarning[] = [];

  const moduleDefinition = parseFromProgram(
    filePath,
    createInMemoryProgram(filePath, substitutionObjectTypeWithUnsupportedConstraintSource),
    {
      onWarning: (warning) => {
        warnings.push(warning);
      },
    },
  );

  expect(moduleDefinition.exports[0]?.type).toMatchObject({
    kind: 'object',
    typeName: {
      name: 'X',
      typeArguments: [
        {
          type: {
            kind: 'typeParameter',
            name: 'T',
            constraint: {
              kind: 'typeOperator',
              operator: 'keyof',
              resolutionKind: 'fallback',
            },
          },
        },
      ],
    },
    properties: [
      {
        name: 'v',
      },
    ],
  });
  expect(warnings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'unsupported-type-fallback',
        typeFlags: ['Intersection'],
        typeText: 'string & {}',
        sourceText: 'T extends string ? { v: T } : never',
      }),
    ]),
  );
});

it('preserves expanded external keyof aliases in type parameter constraints and defaults', () => {
  const filePath = '/virtual/external-keyof-type-parameter-consumer.ts';
  const moduleDefinition = JSON.parse(
    JSON.stringify(
      parseFromProgram(
        filePath,
        createInMemoryProgram({
          [filePath]: `import type { Keys } from 'external-keyof-type-parameter-package';

export type Generic<T extends Keys = Keys> = T;`,
          '/virtual/node_modules/external-keyof-type-parameter-package/index.d.ts': `export interface Params {
  a: string;
  b: number;
}

export type Keys = keyof Params;`,
        }),
        { includeExternalTypes: true },
      ),
    ),
  );
  const typeParameter = moduleDefinition.exports[0]?.type;
  const expectedOperator = { kind: 'typeOperator', operator: 'keyof' };

  expect(typeParameter).toMatchObject({
    kind: 'typeParameter',
    name: 'T',
    constraint: expectedOperator,
    defaultValue: expectedOperator,
  });
});

it('preserves expanded external keyof aliases in conditional branches', () => {
  const filePath = '/virtual/external-keyof-conditional-consumer.ts';
  const moduleDefinition = JSON.parse(
    JSON.stringify(
      parseFromProgram(
        filePath,
        createInMemoryProgram(
          {
            [filePath]: `import type { Keys } from 'external-keyof-conditional-package';

export type Maybe<T> = T extends unknown ? Keys<T> : never;`,
            '/virtual/node_modules/external-keyof-conditional-package/index.d.ts':
              'export type Keys<T> = keyof T;',
          },
          { noLib: true },
        ),
        { includeExternalTypes: true },
      ),
    ),
  );

  expect(moduleDefinition.exports[0]?.type.types[0]).toMatchObject({
    kind: 'typeOperator',
    operator: 'keyof',
  });
});

const gaugeSource = `type GaugeKind = 'arc' | 'bar';

interface GaugeConfigs {
  arc: { kind: 'arc'; startAngle?: number; nested: { label: string; arcOnly?: boolean } };
  bar: { kind: 'bar'; thickness?: number; nested: { label: string; barOnly?: boolean } };
}
`;
const arcAndBar = [
  ['kind', 'startAngle', 'nested'],
  ['kind', 'thickness', 'nested'],
];

function parseGauge(
  source: string,
  compilerOptions?: ts.CompilerOptions,
  includeExternalTypes = false,
) {
  const filePath = '/virtual/generic-indexed-access.ts';
  const program = createInMemoryProgram(filePath, gaugeSource + source, compilerOptions);
  return JSON.parse(
    JSON.stringify(
      parseFromProgram(filePath, program, { includeExternalTypes, onWarning: () => {} }),
    ),
  ).exports;
}

// The property names of each member of a union, or of the one object.
function getMemberProperties(type: any): string[][] {
  const members = type.kind === 'union' ? type.types : [type];
  return members.map((member: any) =>
    (member.properties ?? []).map((property: any) => property.name),
  );
}

function getProperty(type: any, name: string): any {
  return type.properties.find((property: any) => property.name === name).type;
}

it('documents a generic lookup as the members its constraint selects', () => {
  const [alias, props] = parseGauge(`
export type GaugeConfig<K extends GaugeKind = GaugeKind> = GaugeConfigs[K];

export interface GaugeProps<K extends GaugeKind = GaugeKind> {
  config: GaugeConfigs[K];
  named: GaugeConfig<K>;
  required: Required<GaugeConfigs>[K];
  nested: GaugeConfigs[K]['nested'];
  withExtra: (GaugeConfigs & { extra: { kind: 'extra'; extraOnly?: string } })[K | 'extra'];
}`);

  // The alias keeps its name and type parameters.
  expect(alias.type.typeName).toMatchObject({ name: 'GaugeConfig', typeArguments: [{}] });
  expect(getMemberProperties(alias.type)).toEqual(arcAndBar);
  expect(getMemberProperties(getProperty(props.type, 'config'))).toEqual(arcAndBar);
  expect(getProperty(props.type, 'named').typeName.name).toBe('GaugeConfig');
  // A lib utility around a project lookup map, a nested lookup and an intersection expand too.
  expect(getMemberProperties(getProperty(props.type, 'required'))).toEqual(arcAndBar);
  expect(getMemberProperties(getProperty(props.type, 'nested'))).toEqual([
    ['label', 'arcOnly'],
    ['label', 'barOnly'],
  ]);
  expect(getMemberProperties(getProperty(props.type, 'withExtra'))).toEqual([
    ...arcAndBar,
    ['kind', 'extraOnly'],
  ]);
});

it('keeps the shared reading of a lookup map of functions', () => {
  // Like a store's selectors indexed by a key: expanding it gains nothing.
  const [store] = parseGauge(`
interface Selectors {
  disabled: (state: string) => boolean;
  label: (state: string) => string;
}

export interface Store<Key extends keyof Selectors> {
  select: Selectors[Key];
}`);

  expect(getProperty(store.type, 'select').kind).not.toBe('union');
});

it('keeps the shared reading of a keyof operand replayed from an alias body', () => {
  const [arcProps] = parseGauge(`
type KeyedGauge<K extends GaugeKind> = { keys: keyof GaugeConfigs[K]; config: GaugeConfigs[K] };

export interface ArcGaugeProps {
  arc: KeyedGauge<'arc'>;
}`);
  const arc = getProperty(arcProps.type, 'arc');

  // The replayed operand doesn't see `K = 'arc'`, so expanding it would list the bar member.
  expect(getMemberProperties(getProperty(arc, 'keys').type)).toEqual([['kind', 'nested']]);
  expect(getMemberProperties(getProperty(arc, 'config'))).toEqual([arcAndBar[0]]);
});

it('keeps the shared reading of a lookup map whose members come from dependencies', () => {
  // Expanded, a dependency's members are whole objects, such as every property of
  // `HTMLAnchorElement`, so a lookup over many of them becomes a huge union.
  const [tagProps] = parseGauge(
    `
export interface TagProps<K extends 'a' | 'button'> {
  element: HTMLElementTagNameMap[K];
}`,
    { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] },
    true,
  );

  expect(getProperty(tagProps.type, 'element').kind).not.toBe('union');
});

it('documents the props a component takes through a generic lookup', () => {
  // Under the repository, so TypeScript resolves the installed React declarations.
  const filePath = path.resolve(__dirname, 'generic-indexed-access-component.tsx');
  const program = createInMemoryProgram(
    filePath,
    `import type * as React from 'react';
${gaugeSource}
export function Gauge<K extends GaugeKind>(
  props: { id: string } & GaugeConfigs[K],
): React.ReactElement | null {
  return null;
}`,
    { jsx: 4 },
  );
  const [gauge] = JSON.parse(
    JSON.stringify(parseFromProgram(filePath, program, { onWarning: () => {} })),
  ).exports;

  // Every member's props are documented. The component parser reads each intersection
  // member as its own signature, so even `id` is optional, as it was before.
  expect(
    gauge.type.props.map((property: any) => `${property.name}${property.optional ? '?' : ''}`),
  ).toEqual(['id?', 'kind?', 'startAngle?', 'nested?', 'thickness?']);
});

it('keeps the shared reading of a lookup map whose members are dependency intersections', () => {
  // React's HTML entries are `DetailedHTMLProps<…>`, an intersection rather than an object.
  const filePath = path.resolve(__dirname, 'generic-indexed-access-react.ts');
  const program = createInMemoryProgram(
    filePath,
    `import type * as React from 'react';

export interface TagProps<K extends 'a' | 'button'> {
  element: React.JSX.IntrinsicElements[K];
}`,
  );
  const [tagProps] = JSON.parse(
    JSON.stringify(
      parseFromProgram(filePath, program, { includeExternalTypes: true, onWarning: () => {} }),
    ),
  ).exports;

  expect(getProperty(tagProps.type, 'element').kind).not.toBe('union');
});
