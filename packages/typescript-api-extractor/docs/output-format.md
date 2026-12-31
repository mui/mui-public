# Output Format

The parser returns a module object with the following structure. The default
`ResolvedModuleNode` and opt-in `SyntaxOnlyModuleNode` types are recursively
mode-aware versions of `ModuleNode`; both remain structurally compatible with
the runtime model.

```typescript
interface ModuleNode {
  name: string;
  exports: ExportNode[];
}

interface ExportNode {
  name: string;
  type: TypeNode;
  documentation?: DocumentationNode;
  isValue: boolean;
  isType: boolean;
  isNamespace: boolean;
}
```

`TypeNode` represents a TypeScript type. There are multiple classes of types. See
the contents of the `src/models/types` directory to discover them.

## Declaration Spaces

`isValue`, `isType`, and `isNamespace` report which of TypeScript's declaration
spaces the export occupies. `type` describes the resolved type shape, which does
not identify the declaration form: `export type X = 'x'` and
`export const x: X = 'x'` both resolve to the same literal type, and only the
declaration spaces tell them apart.

- `isValue`: the export occupies the value space — variables, functions,
  classes, enums. Note that `const enum` members are inlined by default
  (`preserveConstEnums: false`), so a value export does not guarantee a runtime
  binding in the emitted output.
- `isType`: the export names a type — type aliases, interfaces, classes, enums.
- `isNamespace`: the export declares a namespace or module. Expando assignments
  (`fn.extra = ...`) do not count.

Merged declarations occupy every space their declarations occupy: a class is
both a value and a type, `interface X {}` merged with `const X: X` is both, and
a namespace containing only types is neither a value nor a type, only a
namespace. Renamed and re-exported aliases report the spaces of every symbol
along their alias chain, so declarations merged onto an alias in any module of
the chain count. A re-exported namespace import (`import * as N`; `export { N }`)
is a namespace and a value.

An export keeps the value space only when some path to it crosses no type-only
site (`import type`, `export type { X }`, `export type *`, `export type * as N`).
Paths are followed through every alias, import, `export =`, and star export, and
a local value merged with a type-only import keeps its value. Otherwise the value
space is masked, and an export left with nothing but a value, such as a function
or variable with any namespace merged onto it, is omitted. A re-export from an
unresolvable module gets the checker's fallback: a value of type `any`.

## Objects

Object types list their properties and, when they have one, their index
signature:

```typescript
interface ObjectNode {
  kind: 'object';
  typeName?: TypeName;
  properties: PropertyNode[];
  documentation?: DocumentationNode;
  indexSignature?: IndexSignatureNode;
  propertiesOmitted?: true;
}
```

`propertiesOmitted: true` marks an object whose properties the parser
deliberately left out, so an empty `properties` list does not mean the type has
none. That happens when `shouldResolveObject` declines to expand it, when it is
a recursive reference to a type still being resolved, when it is the named
operand of a preserved type operator, and when all its properties come from
external declarations that the parser options exclude. The field is omitted
when `properties` lists every property, so an empty object without it, such as
`{}` or an `Omit` that removes every key, has no properties.

## Documentation Tags

`documentation.tags` lists the JSDoc block tags other than `@default`, `@param`,
and the visibility tags. Each `value` is the tag text as written, with inline
`{@link ...}` tags kept in their source form: `@see https://example.com` yields
`https://example.com`, and `@see {@link https://example.com|Docs}` yields
`{@link https://example.com|Docs}`.

## Type Operators

Authored `keyof` expressions are represented without expanding away their syntax:

```typescript
interface TypeOperatorNode {
  kind: 'typeOperator';
  operator: 'keyof';
  type: TypeNode;
  resolvedType?: TypeNode;
  resolutionKind?: 'exact' | 'baseConstraint' | 'fallback';
}

type ResolvedTypeOperatorNode = Omit<TypeOperatorNode, 'resolvedType' | 'resolutionKind'> & {
  resolvedType: TypeNode;
  resolutionKind: 'exact' | 'baseConstraint' | 'fallback';
};

type SyntaxOnlyTypeOperatorNode = Omit<TypeOperatorNode, 'resolvedType' | 'resolutionKind'> & {
  resolvedType?: never;
  resolutionKind?: never;
};
```

The exported `TypeOperatorNode` class represents both runtime modes, so its
payload fields are optional. Parser entry points correlate them recursively:
default and literal `'resolved'` calls return `ResolvedModuleNode`, literal
`'syntaxOnly'` calls return `SyntaxOnlyModuleNode`, and a dynamic mode returns
their union.

Type-query operands retain their authored expression without expanding the
queried value shape:

```typescript
interface TypeQueryNode {
  kind: 'typeQuery';
  expressionName: string;
}
```

For example, the `type` of `keyof typeof value` is a `TypeQueryNode` whose
`expressionName` is `value`.

Readonly arrays and tuples expose `isReadonly: true` in their public output,
including when they are nested inside a preserved operator:

```typescript
interface ArrayNode {
  kind: 'array';
  typeName?: TypeName;
  elementType: TypeNode;
  isReadonly?: true;
}

interface TupleNode {
  kind: 'tuple';
  typeName?: TypeName;
  types: TypeNode[];
  isReadonly?: true;
}
```

The optional field is omitted for mutable containers and serialized as `true`
for readonly containers. This keeps rendered operands and their resolved key
sets consistent.

- `type` is the authored operand. Named object operands are intentionally shallow
  references because expanding their properties does not change the operator or
  its key result.
- `resolvedType` is the checker result used to describe the keys available from
  the operator. Set `typeOperatorOutput: 'syntaxOnly'` to omit this potentially
  large payload together with `resolutionKind`; the default is `'resolved'`.
- `resolutionKind: 'exact'` means `resolvedType` is the concrete result.
- `resolutionKind: 'baseConstraint'` means the operand is still generic, so
  `resolvedType` is the best available base constraint rather than its eventual
  instantiated result. For example, `keyof T` commonly resolves to
  `string | number | symbol` at extraction time.
- `resolutionKind: 'fallback'` means the checker exposed neither a usable
  constraint nor a result the model can represent exactly; unsupported concrete
  results are represented by `any` and emit an `unsupported-type-fallback`
  warning.

Preservation follows authored operators through the supported reference,
container, mapped, indexed-access, conditional-branch, and heritage paths. It
does not reconstruct operators after TypeScript selector or inference utilities
have erased their source syntax. For example, `ReturnType`, `Parameters`,
`Awaited`, `ConstructorParameters`, `ThisParameterType`, and user-authored
conditional `infer` selectors can expose only their reduced semantic result.

## Conditional Types

A conditional type that TypeScript cannot decide yet, because it tests a type
parameter, is emitted as the union of its branches.

An exported generic type alias whose condition tests its own type parameters is
resolved further. The condition is checked with each tested type parameter set
to `never`, to each member of its constraint (`unknown` without one), so a
`boolean` or named union of literals is checked member by member, and to the
whole constraint, which is what the export is resolved at. When every check
picks the same branch, the export is that branch with the constraints
substituted. The substituted export keeps its name and type arguments, and
untested type parameters stay generic. A branch that is a primitive or a named
type, such as `string` or `Promise<string>`, is documented as itself. A
condition that tells the whole union apart from its members, such as
`IsUnion<K>` or `boolean extends Multiple`, stays a union. For a condition that only flips one way as the type argument
narrows, such as an `IsAny` guard, the branch holds for every type argument but
`any`. A condition that isn't, such as an equality check against one literal of
a `string` constraint, can pick the same branch for every check and another one
for a type argument in between:

```typescript
type IsAny<T> = 0 extends 1 & T ? true : false;

// Emitted as { row: Row; columnId: string }, not a union with columnId: any.
export type Cell<Row, Columns extends readonly { id: string }[]> =
  IsAny<Columns> extends true
    ? { row: Row; columnId: any }
    : { row: Row; columnId: Columns[number]['id'] };
```

Defaults are not used, since a caller can pass any other type argument. Aliases
that forward their type parameters to such a conditional, also across files, are
resolved the same way. Distributive conditions (a naked tested type parameter
on the left), conditionals with a conditional that doesn't distribute (such as
`[T] extends ['a'] ? A : B`) in a branch, conditions with
a type the extractor can't read every type parameter of (an inline conditional,
a mapped type or a signature), conditionals declared in dependencies, in
`declare global` blocks or in `declare module 'name'` blocks, and exports that
also declare a value are left to the type resolvers. When a type generated for the checks doesn't
type-check, the exports that depend on it are left to the type resolvers too,
with a `conditional-substitution-failed` warning naming the declaration it was
generated for.

## Generic Indexed Access

An indexed access that TypeScript can't resolve yet, because its object or index
is still generic, is output as the union of the members its constraint selects.
`Config[S]` with `S extends 'band' | 'linear'` becomes
`Config['band'] | Config['linear']`, and each member keeps its own properties,
including those the other members don't have. This also covers a lookup through
a utility type (`Required<Config>[S]`), a nested lookup (`Config[S]['nested']`),
and an intersection (`(Config & Extra)[S | 'extra']`). A type alias of such an
access keeps its name and type parameters.

The checker's reading, one object with the properties every member shares, is
kept when a member is not an object, or is a function, such as a store's
selectors, or has properties declared in dependencies, such as React's
`JSX.IntrinsicElements[T]`, and for the operand of `keyof`, which is replayed
from the declaration's syntax.

## Template Literals

Template literal types keep their literal text and resolve each placeholder like
any other type:

```typescript
interface TemplateLiteralNode {
  kind: 'templateLiteral';
  typeName?: TypeName;
  texts: string[];
  types: TypeNode[];
}
```

`texts` holds the text before, between, and after the placeholders, so it has
one more entry than `types`. For example, `` `${number}px` `` has
`texts: ['', 'px']` and a single `number` intrinsic in `types`.

The node describes the type as TypeScript normalizes it. Finite placeholders
are distributed, so `` `${'top' | 'bottom'}-${number}` `` becomes a union of two
template literals, and nested template literals are flattened into one. A
template literal without open-ended placeholders, such as `` `on${'click'}` ``,
is a plain string literal.

## React Components

Exports recognized as React components become component nodes. The props
parameter of every call signature is merged into one `props` list:

```typescript
interface ComponentNode {
  kind: 'component';
  typeName?: TypeName;
  props: PropertyNode[];
  typeParameters?: TypeParameterNode[];
}

interface TypeParameterNode {
  kind: 'typeParameter';
  name: string;
  constraint?: TypeNode;
  defaultValue?: TypeNode;
}
```

`typeParameters` lists the component's generics, which props refer to by name
through `typeParameter` nodes. It is omitted unless every call signature declares
the same names, constraints, and defaults. Components wrapped in `forwardRef` or
`memo` usually have none, since TypeScript erases them from the wrapper's type.

## External Types

Unless `includeExternalTypes` is set, types declared outside the parsed project,
such as DOM types or types from npm packages, are kept as named references
instead of being expanded:

```typescript
interface ExternalTypeNode {
  kind: 'external';
  typeName: TypeName;
  source?: ExternalTypeSource;
}

type ExternalTypeSource =
  { kind: 'lib'; files: readonly string[] } | { kind: 'package'; name: string };
```

`source` tells where the referenced type is declared, so types that share a name
can be told apart. A type from TypeScript's default library has kind `lib`, with
the library files that declare it. Global types are often declared across
several files, so `Intl.NumberFormat` lists `lib.es5.d.ts` along with the
`lib.es20xx.*.d.ts` files that extend it. Any other type has kind `package`,
named after the package directory under `node_modules` that declares it, such as
`@types/react`. The source follows the declaration that supplies the name, so a
package alias of a built-in type, such as `type Locale = Intl.LocalesArgument`,
has kind `package`.

A nested external type without a name, such as `(details: { x: number }) => void`,
uses its full text as the name.

External types with the same name but a different `source` are distinct, so the
DOM `Range` and a package's own `Range` stay separate members of a union.

## Example Output

For a React component like this:

```typescript
interface Props {
  /** The title to display */
  title: string;
  /** Whether the component is disabled */
  disabled?: boolean;
}

export function MyComponent(props: Props) {
  return <div>{props.title}</div>;
}
```

`ModuleNode.name` is the parsed file path relative to `compilerOptions.rootDir`,
including the file extension. For a file at `src/MyComponent.ts`, the extractor
would produce:

```json
{
  "name": "src/MyComponent.ts",
  "exports": [
    {
      "name": "MyComponent",
      "type": {
        "kind": "component",
        "typeName": {
          "name": "MyComponent"
        },
        "props": [
          {
            "name": "title",
            "type": {
              "kind": "intrinsic",
              "intrinsic": "string"
            },
            "optional": false,
            "documentation": {
              "description": "The title to display"
            }
          },
          {
            "name": "disabled",
            "type": {
              "kind": "intrinsic",
              "intrinsic": "boolean"
            },
            "optional": true,
            "documentation": {
              "description": "Whether the component is disabled"
            }
          }
        ]
      }
    }
  ]
}
```
