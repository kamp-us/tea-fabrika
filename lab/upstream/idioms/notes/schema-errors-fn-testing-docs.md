# Effect 4.2.2 idioms: Schema, errors, generators, testing, JSDoc

Read on 2026-12-24 from two sources.

- `effect/src/...` is the installed package at `lab/node_modules/effect/src` (version 4.2.2, the authority).
- `upstream/...` is the clone at `/tmp/effect-upstream` (commit `dae5977`, `packages/effect/package.json` also says
  4.2.2).
- `vitest/...` is `lab/node_modules/@effect/vitest` (4.2.2).

Each finding has a path and line. Things I ran are marked "ran". Guesses sit in their own sections and are marked
"guess".

## Answer first

- Errors: `Schema.TaggedError` is the export in 4.2.2. `Schema.TaggedErrorClass` does not exist. `Data.TaggedError`
  still exists and the library uses it a lot.
- `Schema.Defect` is now a function: write `cause: Schema.Defect()`.
- There is no `effect/src/unstable` folder in 4.2.2. The modules live at `effect/src/http`, `effect/src/schema`,
  `effect/src/sql` and so on, and are imported as `effect/http`, `effect/schema`. Each one carries
  `@stability unstable` in its JSDoc.
- Library code uses `Effect.fnUntraced` almost only (579 calls against 1 `Effect.fn`). The docs tell app code to use
  `Effect.fn("Service.method")` for service methods.
- Tests use `it.effect` plus `assert` from `@effect/vitest`. `TestClock` lives in `effect/testing`.
- JSDoc has a written rule set in `upstream/.agents/skills/jsdocs/`. The form is: one summary paragraph, then
  `**When to use**`, `**Details**`, `**Gotchas**`, `**Example** (Title)`, then tags `@see`, `@stability`, `@category`,
  `@since`.
- Upstream has no written recipe for versioned data as a union of old shapes. The one real example changes a row
  schema in place with a decoding default (`effect/src/eventlog/EventRow.ts:89`).

## 0. Layout facts that change every import

- `upstream/MIGRATION.md:60`: "Imports using `effect/unstable/<module>` must drop the `unstable` segment."
- `upstream/MIGRATION.md:46`: "`@stability unstable` means an API may receive new features in patch releases and
  breaking changes in minor releases."
- Ran: `ls effect/src` shows `ai chat cli cluster ... schema ... sql testing ui workers workflow` and no `unstable`.
- `effect/package.json:45` maps `"./testing": "./dist/testing/index.js"`, line 65 maps `"./schema"`.
- `effect/AGENTS.md` (shipped in the package) is the same text as `upstream/LLMS.md` (ran `diff`, no difference but
  trailing spaces). `vitest/AGENTS.md` is the same file again.
- `upstream/.agents/AGENTS.md:52`: "`LLMS.md` is generated from `ai-docs/src`".

## 1. Schema

### 1.1 Type hierarchy and how to read types

- `effect/src/Schema.ts:314` `export interface Bottom<` has 15 type parameters. It is the base.
- `effect/src/Schema.ts:796` `export interface Top extends Bottom<unknown, unknown, ...>`.
- `effect/src/Schema.ts:995` `export interface Schema<out T> extends Top {`.
- `effect/src/Schema.ts:1102` `export interface Codec<out T, out E = T, out RD = never, out RE = never> extends Schema<T> {`.
- `effect/src/Schema.ts:1125` `Decoder<out T, out RD = never>` and `:1148` `Encoder<out E, out RE = never>`.
- `effect/src/Schema.ts:838` `export interface Constraint {` is the loose bound that the library's own generics use
  (`<S extends Constraint>`), for example `:5703`.
- Members on every schema, `effect/src/Schema.ts:198-201`: `readonly "Type": T`, `readonly "Encoded": E`,
  `readonly "DecodingServices": RD`, `readonly "EncodingServices": RE`.
- Type helpers: `effect/src/Schema.ts:959` `type Type<S> = S extends { readonly "Type": infer T } ? T : never` inside
  `namespace Schema`, and `:1022` `type Encoded<S>` inside `namespace Codec`. So the helper names are
  `Schema.Schema.Type<S>` and `Schema.Codec.Encoded<S>`.
- The docs prefer the member form. `upstream/ai-docs/src/01_effect/02_schema/10_schema-basics.ts:24`:
  `export type UserType = typeof User["Type"]`, and line 27: `export type UserEncoded = typeof User["Encoded"]`.
  `upstream/packages/effect/SCHEMA.md:676`: `type Encoded = typeof schema.Encoded`.
  `upstream/ai-docs/src/40_sql/10_basics.ts:16`: `export type GroupId = typeof GroupId.Type`.
- Rule, `upstream/packages/effect/SCHEMA.md:7089`: "Use `Top`, `Schema`, and `Codec` as _constraints_ only. Do not use
  them as explicit annotations or return types." Line 7099 shows the bad form:
  `declare function bar(): Schema.Codec<number, string>`.
- Ran `tsc` on a probe: `typeof X.Type`, `(typeof X)["Encoded"]`, `Schema.Schema.Type<typeof X>` and
  `Schema.Codec.Encoded<typeof X>` all compile.

### 1.2 Struct, TaggedStruct, Class, TaggedClass, Opaque, brand

- `effect/src/Schema.ts:3608` `export function Struct<const Fields extends Struct.Fields>(fields: Fields): Struct<Fields>`.
- `effect/src/Schema.ts:6353` `export function TaggedStruct<const Tag extends SchemaAST.LiteralValue, const Fields ...`.
  `upstream/packages/effect/SCHEMA.md:1520`: "When using the `make` method, the `_tag` field is optional and will be
  added automatically. However, when decoding or encoding, the `_tag` field must be present in the input." Ran: both
  halves hold.
- `effect/src/Schema.ts:6251` `export function tag<Tag ...>(literal: Tag): tag<Tag>`. `SCHEMA.md:1534` shows the long
  form `_tag: Schema.tag("A")`.
- `effect/src/Schema.ts:17606` `export const Class`. Form, `effect/src/Schema.ts:17570`:
  `class Person extends Schema.Class<Person>("Person")({`. The string is required and is the identifier.
- Identifier naming in the library is a path: `effect/src/cluster/Envelope.ts:194`
  `Schema.Class<AckChunk>("effect/cluster/Envelope/AckChunk")({`. The docs do the same,
  `upstream/ai-docs/src/01_effect/02_schema/10_schema-basics.ts:15`: `Schema.Class<User>("path/to/module/User")({`.
- Subclassing gotcha, `effect/src/Schema.ts:17557`: "To subclass a `Schema.Class`, use `Base.extend<Self>(...)`, even
  when only adding methods or getters."
- `effect/src/Schema.ts:17746` `export const TaggedClass`. Form, `:17733`:
  `class Circle extends Schema.TaggedClass<Circle>()("Circle", {`. Note the empty first call. The tag is the
  identifier unless you pass one.
- `effect/src/Schema.ts:6675` `export function Opaque<Self, Brand = {}>() {`. Form, `SCHEMA.md:3779`:
  `class Person extends Schema.Opaque<Person>()(` wrapping a `Schema.Struct`. `SCHEMA.md:3759`: its "**only** purpose
  is to create a distinct TypeScript type." `SCHEMA.md:3763`: "Instance methods and custom constructors **are not
  allowed** in opaque structs (no `new ...`)."
- `effect/src/Schema.ts:5344` `export function brand<B extends string>(identifier: B & EnsureSingleBrandKey<B>) {`.
  Use, `SCHEMA.md:2863`: `const branded = Schema.String.pipe(Schema.brand("UserId"))`. `SCHEMA.md:2847`: branding
  "does not add runtime validation or metadata to the schema AST."
- Stale doc found: `SCHEMA.md:3035` writes `Schema.brand<"a">()`. The source signature at `Schema.ts:5344` takes the
  name as a value. Trust the source.
- Use counts in `effect/src`, comment lines left out (ran `grep`): `Schema.Struct(` 769, `Schema.TaggedStruct(` 112,
  `extends Schema.Class<` 63, `extends Schema.Opaque<` 27, `Schema.brand(` 12, `extends Schema.TaggedClass<` 3.

### 1.3 `.make` against `new`

- `effect/src/Schema.ts:239` `make(input: this["~type.make.in"], options?: MakeOptions): this["Type"]` is on every
  schema. `:263` `makeOption(...)`, `:291` `makeEffect(...): Effect.Effect<this["Type"], SchemaIssue.Issue>`.
- `SCHEMA.md:2991`: "If the value does not satisfy the schema, the constructor throws an error."
- For a class both work, `SCHEMA.md:4316-4318`: `console.log(new A({ a: "a" }))` and `console.log(A.make({ a: "a" }))`
  print the same thing. Ran: `User.make({ id: 1 }) instanceof User` is `true`, and `new User({ id: 1.5 })` throws
  "Schema validation failed".
- For `Struct`, `TaggedStruct`, `Opaque` and branded schemas there is no `new`, only `.make`. Ran:
  `Schema.TaggedStruct("A", {...}).make({ a: "x" })` gives `{"_tag":"A","a":"x"}`.
- Brand gotcha, `SCHEMA.md:3041`: "when a branded schema is part of a composite (such as a struct), you must pass a
  branded value."
- `MakeOptions.disableChecks`, `effect/src/Schema.ts:155`. Class JSDoc at `:17561`: "Passing `disableChecks: true`
  skips filters and checks, not parsing of types and structure."

### 1.4 Transformations

- There is no `Schema.transform` in 4.2.2 (ran: `typeof Schema.transform` is `undefined`).
- `upstream/migration/schema.md:63`: `transform(from, to, { decode, encode })` becomes
  `from.pipe(decodeTo(to, SchemaTransformation.transform({ decode, encode })))`. Line 64: `transformOrFail` becomes
  `decodeTo(to, { decode: SchemaGetter.transformEffect(...), ... })`.
- `effect/src/Schema.ts:5703` `export function decodeTo<To extends Constraint>(to: To): ...` (no transformation means
  plain composition) and `:5704` the form with `transformation: { readonly decode: SchemaGetter.Getter<...>; readonly
encode: ... }`.
- Direction gotcha, `effect/src/Schema.ts:5677`: "`decode` maps `From["Type"]` to `To["Encoded"]` and is used on the
  decoding path".
- `effect/src/Schema.ts:5804` `Schema.decode(transformation)` keeps the same schema, `:5843` `encodeTo`, `:5893`
  `encode`. `SCHEMA.md:3380`: "Use `Schema.decode` when the source and target schemas are the same".
- Builders: `effect/src/SchemaTransformation.ts:499` `transform`, `:449` `transformEffect`, `:553`
  `transformOptional`, `:897` `passthrough`. `effect/src/SchemaGetter.ts:889` `transform`, `:930` `transformEffect`.
- Canonical snippet, `SCHEMA.md:3407-3414`:

  ```ts
  const Kilometers = Schema.Finite.pipe(
    Schema.decode(
      SchemaTransformation.transform({
        decode: (meters) => meters / 1000,
        encode: (kilometers) => kilometers * 1000
      })
    )
  )
  ```

- A failing transformation returns a `SchemaIssue`, `SCHEMA.md:3433`:
  `catch: () => new SchemaIssue.InvalidValue({ message: "Invalid URL string" }, s, options)`.
- `SCHEMA.md:3223`: transformations "are defined as independent values that can be reused across schemas."

### 1.5 JSON: `fromJsonString` and `toCodecJson`

- `effect/src/Schema.ts:9833` `export function fromJsonString<S extends Constraint>(schema: S, options?: {...})`.
  It decodes a JSON string, then the schema. `upstream/migration/schema.md:25`: `parseJson(schema)` became
  `fromJsonString(schema)`.
- `effect/src/Schema.ts:18319` `export const toCodecJson`. `:18295`: "Derives a canonical JSON codec from a schema.
  The encoded form is `Json`, and decoding produces the schema's `Type`."
- `:18307`: "Declarations without a `toCodecJson` or `toCodec` annotation use `Json` as their encoded schema."
- Siblings: `:18365` `toCodecIso`, `:18444` `toCodecStringTree`. There is no export named `toSerializer*` (ran
  `grep`).
- `SCHEMA.md:5003`: "you choose a serialization strategy by adding annotations to your schema (for example
  `toCodecJson`, `toCodecIso`, `toCodecStringTree`, and others)."
- Ran: `Schema.toCodecJson(Schema.Struct({ at: Schema.Date, tags: Schema.ReadonlySet(Schema.String) }))` encodes to
  `{"at":"1970-01-01T00:00:00.000Z","tags":["x"]}` and decodes back to a real `Date`.
- Decode function names changed, `upstream/migration/schema.md:36-38`: `decodeUnknown` is now `decodeUnknownEffect`,
  `decodeUnknownEither` is now `decodeUnknownExit`. Source: `effect/src/Schema.ts:1540`, `:1609`, `:1888`
  (`decodeUnknownSync`).
- `10_schema-basics.ts:29`: "Reuse parsers at the edges of your application instead of rebuilding them for every
  request." Line 32: `export const decodeUser = Schema.decodeUnknownEffect(User)`.

### 1.6 Annotations

- `effect/src/Schema.ts:210` method `annotate(annotations: Annotations.Bottom<this["Type"], ...>): this["Rebuild"]`,
  `:211` method `annotateKey(annotations: Annotations.Key<this["Type"]>)`. Pipe forms at `:704` and `:772`.
  `upstream/migration/schema.md:20`: `annotations(ann)` became `annotate(ann)`.
- Standard keys, all in `effect/src/Schema.ts`:
  - `Augment` (`:19139`), shared by all nodes: `expected`, `title`, `description`, `documentation`, `readOnly`,
    `writeOnly`, `format`, `contentEncoding`, `contentMediaType`, `contentSchema` (`:19151-19160`).
  - `Documentation<T>` (`:19168`): `default`, `examples`.
  - `Key<T>` (`:19180`): adds `messageMissingKey`.
  - `Bottom<T, ...>` (`:19195`): adds `message`, `messageUnexpectedKey`, `identifier`.
  - `Declaration` (`:19265`): adds `toCodec`, `toCodecJson`, `toCodecStringTree`, `toCodecIso`, `toCodecArbitrary`,
    `toEquivalence`, `toFormatter`.
  - `Filter` (`:19343`): `message`, `identifier`, `toJsonSchema`, `arbitraryConstraint`.
- Any other key is accepted untyped, because `:19129` is
  `interface Annotations { readonly [x: string]: unknown }`.
- Typed custom keys use module augmentation. `SCHEMA.md:7154`: "You can also extend the available annotations by
  adding your own in a module declaration file." `SCHEMA.md:7162-7167`:

  ```ts
  declare module "effect/Schema" {
    namespace Annotations {
      interface Augment {
        readonly version?: readonly [major: number, minor: number, patch: number] | undefined
      }
    }
  }
  ```

- The source JSDoc shows the same thing but augments `interface Annotations` instead of `interface Augment`
  (`effect/src/Schema.ts:19104-19112`). The two docs disagree on the interface name.
- Ran `tsc`: augmenting `Augment` works. `annotate({ kalfaVersion: 1 })` compiles, `annotate({ kalfaVersion: "x" })`
  is a type error, and an undeclared key still compiles. I did not type-check the `interface Annotations` form.
- Reading back: `effect/src/Schema.ts:19034` `resolveAnnotations`, `:19048` `resolveAnnotationsKey`.
  `SCHEMA.md:7128` says it is "resolve" because "if the schema has checks, the annotations are taken from the last
  check".
- Key annotations, `SCHEMA.md:1018`: `username: Schema.String.annotateKey({ description: ..., messageMissingKey:
"Username is required" })`.

### 1.7 Defaults and optional fields

- `effect/src/Schema.ts:2406` `optionalKey` (key may be absent), `:2471` `optional` (absent or `undefined`). Type at
  `:2434`: `interface optional<S> extends optionalKey<UndefinedOr<S>>`.
- Table at `SCHEMA.md:638-643`. In words:
  - `withDecodingDefaultKey` (`Schema.ts:6050`): default when the key is absent. Default is an `Encoded` value.
  - `withDecodingDefault` (`:6159`): default when absent or `undefined`. Default is an `Encoded` value.
  - `withDecodingDefaultTypeKey` (`:6101`) and `withDecodingDefaultType` (`:6211`): same triggers, default is a
    `Type` value.
- The default is an `Effect`, `SCHEMA.md:671`:
  `a: Schema.FiniteFromString.pipe(Schema.withDecodingDefault(Effect.succeed("1")))`.
- `effect/src/Schema.ts:5970` `withConstructorDefault`. `SCHEMA.md:3108`:
  `a: Schema.Number.pipe(Schema.withConstructorDefault(Effect.succeed(-1)))`. `SCHEMA.md:3118`: "The Effect passed to
  `withConstructorDefault` will be executed each time a default value is needed."
- Constructor defaults apply to `.make` and `new`. Decoding defaults apply to decoding. They are separate.
- Ran: with `b: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("bb")))`, decoding `{}` gives
  `b: "bb"` and decoding `{ b: undefined }` fails. Encoding does not strip a value that equals the default.
- `optionalWith` is gone, `upstream/migration/schema.md:73` ("varies by options").

### 1.8 Versioned or evolving data

Findings:

- `SCHEMA.md` has no section on versioning data. The word "version" there is about a sample custom annotation
  (`SCHEMA.md:7156`, "Adding a custom annotation for versioning") and unrelated text. "evolve" there means
  `Struct.evolve`, a field mapper (`SCHEMA.md:1326`).
- The one worked example of changing a stored shape is `effect/src/eventlog/EventRow.ts:89`, "**Example** (Evolving a
  row schema)". It keeps one schema name and makes the new shape read old data, lines 101-111:

  ```ts
  const ItemV2 = EventRow.make("item", {
    key: "id",
    schema: Schema.Struct({
      id: Schema.String,
      quantity: Schema.NumberFromString,
      note: Schema.NullOr(Schema.String).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null))
      )
    })
  })
  ```

  The comment on line 100 reads: "Adds a nullable field and reads the old string quantity as a number."

- The event log does not detect meaning changes. `effect/src/eventlog/EventLog.ts:42`: "Changes to a field's meaning
  between schema versions aren't detected. Strict decoding only catches unknown fields."
- `grep -i version` finds nothing in `effect/src/workflow`, and nothing about payload versions in `effect/src/rpc`
  (only OpenRPC `info.version`) or `effect/src/persistence` (only SQL table migrations). So workflows, activities,
  RPCs and persisted values carry no schema version field.
- Table shape changes for the library's own SQL tables go through `Migrator`:
  `effect/src/persistence/PersistedQueue.ts:2270` `export const migrationsSql`, and
  `effect/src/cluster/SqlMessageStorage.ts:11`: "`layer`, `layerWith`, `make`, and `makeEncoded` run the migrations
  before building the storage."
- Browser storage uses IndexedDB versions by hand, `effect/src/eventlog/EventJournal.ts:824`:
  `if (event.oldVersion < 1) {`.
- Unions take an array now, `upstream/migration/schema.md:48`: `Union(A, B)` became `Union([A, B])`.
- Variants of one model for different boundaries (not versions over time) use `Model`, see 1.9.

Guess (not from upstream docs): a union of old shapes that decodes to the newest one does work in 4.2.2. I ran this
sketch and it decoded `{ v: 1, name: "Ada Lovelace" }` to `{ v: 2, first: "Ada", last: "Lovelace" }` and encoded
back as v2:

```ts
const V1toV2 = V1.pipe(Schema.decodeTo(V2, SchemaTransformation.transform({ decode: ..., encode: ... })))
const Latest = Schema.Union([V2, V1toV2])
```

It is my own construction. Upstream shows no such pattern, so there is no upstream idiom to copy here.

### 1.9 `Model` and `VariantSchema`

- Import path: `import { Model } from "effect/schema"` (`upstream/ai-docs/src/40_sql/10_basics.ts:10`). Files:
  `effect/src/schema/Model.ts`, `effect/src/schema/VariantSchema.ts`.
- `effect/src/schema/Model.ts:4`: "A model keeps one field declaration as the source of truth and derives variants
  for selecting, inserting, updating, and JSON encoding."
- The six variants, `effect/src/schema/Model.ts:38`:
  `variants: ["select", "insert", "update", "json", "jsonCreate", "jsonUpdate"],` with `defaultVariant: "select"`.
- Exports `Class`, `Field`, `FieldExcept`, `FieldOnly`, `Struct`, `Union`, `extract`, `fieldEvolve`
  (`Model.ts:80-186`), plus field helpers such as `GeneratedByDb` (`:247`), `Sensitive` (`:314`), `DateTimeInsert`
  (`:543`), `DateTimeUpdate` (`:647`), `UuidV4Insert` (`:871`), `UuidV7Insert` (`:939`).
- Use, `10_basics.ts:23-45`: `export class Group extends Model.Class<Group>("Group")({`,
  `id: Model.UuidV4Insert(GroupId),`,
  `slug: Schema.NonEmptyString.pipe(Model.FieldExcept(["update", "jsonUpdate"])),`,
  `memberCount: Model.Field({ select: Schema.Int, json: Schema.Int }),`.
- Each variant is its own schema: `Group.insert`, `Group.update`, `Group.json` (`Model.ts:103-111`).
- `VariantSchema.make` builds your own variant set, `effect/src/schema/VariantSchema.ts:436`. Its module doc, line 4:
  "`make` fixes the variant names and default variant".
- Both modules are `@stability unstable`.

## 2. Errors

### 2.1 Which constructors exist

- `effect/src/Schema.ts:17924` `export const TaggedError: {`. `effect/src/Schema.ts:17837` `export const Error: {`.
- `Schema.TaggedErrorClass` is not exported (ran: `typeof Schema.TaggedErrorClass` is `undefined`; `grep` finds the
  name nowhere in `effect/src`). The v3 type of that name was removed, `upstream/migration/v3-to-v4.md:15048`:
  "`Schema.TaggedErrorClass` -> `Schema.TaggedError`: The exported helper interface was removed".
- So the form in the installed `AGENTS.md` is right, `effect/AGENTS.md:46`:
  `export class FileProcessingError extends Schema.TaggedError<FileProcessingError>()("FileProcessingError", {`.
- Signature, `effect/src/Schema.ts:17955`: `<Self = never, Brand = {}>(identifier?: string): {` then
  `(tag: Tag, fields: Fields, annotations?)`. The first call takes an optional identifier. The tag is the identifier
  when you leave it out (`SCHEMA.md:4658`).
- `Schema.Error` takes no tag: `SCHEMA.md:4649` `class E extends Schema.Error<E>("E")({`.
- `effect/src/Data.ts:919` `export const TaggedError`, `:869` `export const Error`. Form, `Data.ts:892`:
  `class NotFound extends Data.TaggedError("NotFound")<{`.
- What the library itself uses, class counts in `effect/src` without comment lines (ran `grep`):
  `extends Data.TaggedError(` 99, `extends Schema.Error<` 89, `extends Schema.TaggedError<` 50,
  `extends Data.Error<` 4.
- Of the 50 `Schema.TaggedError` classes, 48 pass a path identifier and 2 leave it empty. Example with identifier,
  `effect/src/sql/SqlError.ts:33`:
  `Schema.TaggedError<ConnectionError>("effect/sql/SqlError/ConnectionError")(`. Example without,
  `effect/src/http-api/HttpApiClientError.ts:51`.
- All the docs (`upstream/LLMS.md:46`, `:99`, `:166`, `:192`) use `Schema.TaggedError`.

Guess: the library keeps `Data.TaggedError` for errors that hold values a schema cannot describe, such as a live
request object (`effect/src/http/HttpClientError.ts:207` `readonly request: HttpClientRequest.HttpClientRequest`),
and uses the Schema forms for errors that cross a wire. No doc states this rule.

### 2.2 Yieldable errors

- `effect/src/Cause.ts:1315`:
  `export interface YieldableError extends Error, Pipeable, Inspectable {` with
  `[Symbol.iterator](): Effect.EffectIterator<Effect.Effect<never, this, never>>`.
- `Schema.Error` and `Schema.TaggedError` classes are `Class<Self, ..., Cause_.YieldableError & Brand>`
  (`effect/src/Schema.ts:17961`). `Data.TaggedError` instances are yieldable too (ran).
- So `yield* new MyError({...})` fails the effect. `upstream/LLMS.md:32`: "Always return when raising an error, to
  ensure typescript understands that the function will not continue executing." Line 34:
  `return yield* new FileProcessingError({ message: "Failed to read the file" })`.
- Other values are not yieldable any more, `upstream/migration/yieldable.md:12`: "In v4, several of these types are
  no longer Effect subtypes." Line 104: "`Ref` is a plain value, use `Ref.get`".
- Ran: a `Schema.TaggedError` instance is `instanceof Error`.

### 2.3 Catching

- Renames, `upstream/migration/error-handling.md:11-19`: `Effect.catchAll` is now `Effect.catch`, `catchAllCause` is
  `catchCause`, `catchSome` is `catchFilter`, `catchTag` and `catchTags` are unchanged. Ran: `Effect.catchAll` is
  `undefined`.
- `effect/src/Effect.ts:4726` exports `catch_ as catch`.
- `effect/src/Effect.ts:4783` `export const catchTag`. Array form in the signature, `:4839`:
  `const K extends Tags<E> | Arr.NonEmptyReadonlyArray<Tags<E>>,`. It also takes an optional third `orElse` handler
  for every other error (`:4850`).
- Doc snippet, `upstream/LLMS.md:205`:
  `Effect.catchTag(["ParseError", "ReservedPortError"], (_) => Effect.succeed(3000))`.
- `effect/src/Effect.ts:4998` `catchTags`. Snippet, `upstream/ai-docs/src/01_effect/04_errors/10_catch-tags.ts:20-23`:

  ```ts
  Effect.catchTags({
    ValidationError: (error) => Effect.succeed(`Validation failed: ${error.message}`),
    NetworkError: (error) => Effect.succeed(`Network request failed with status ${error.statusCode}`)
  })
  ```

- Gotcha, `effect/src/Effect.ts:4745`: "If the cause contains a defect, the handler is skipped and every typed error
  is converted to a defect".
- Also present: `catchCause` (`:5973`), `catchDefect` (`:6132`), `catchIf` (`:6288`), `catchFilter` (`:6552`),
  `tapErrorTag` (`:7367`), `catchEager` (`:28874`).

### 2.4 The reason pattern

- New in v4, `upstream/migration/error-handling.md:166`: "`Effect.catchReason(errorTag, reasonTag, handler)` catches
  a specific `reason` within a tagged error without removing the parent error from the error channel."
- Source: `effect/src/Effect.ts:5226` `catchReason`, `:5460` `catchReasons`, `:5838` `unwrapReason` ("Promotes nested
  reason errors into the Effect error channel, replacing the parent error.", `:5804`).
- Doc shape, `upstream/ai-docs/src/01_effect/04_errors/20_reason-errors.ts:23-25`:

  ```ts
  export class AiError extends Schema.TaggedError<AiError>()("AiError", {
    reason: Schema.Union([RateLimitError, QuotaExceededError, SafetyBlockedError])
  }) {}
  ```

- Handling, same file lines 31-38: `Effect.catchReason("AiError", "RateLimitError", (reason) => ..., (reason) => ...)`
  where the fourth argument is an optional catch-all for other reasons. Lines 58-59:
  `Effect.unwrapReason("AiError"),` then `Effect.catchTags({`.
- Ran all three on a probe. They work with `Schema.TaggedError` parents and reasons.

Real shapes in the library:

- SQL, `effect/src/sql/SqlError.ts`. Shared reason fields, lines 20-24:

  ```ts
  const ReasonFields = {
    cause: Schema.Defect(),
    message: Schema.optional(Schema.String),
    operation: Schema.optional(Schema.String)
  }
  ```

  Eleven reason classes (`ConnectionError` `:33` to `UnknownError` `:339`), each with `get isRetryable()`. The union,
  `:402` `= Schema.Union([`. The parent, `:424-426`:
  `export class SqlError extends Schema.TaggedError<SqlError>("effect/sql/SqlError")("SqlError", { reason: SqlErrorReason })`.
  The parent forwards: `:441` `override readonly cause = this.reason`, `:450`
  `return this.reason.message || this.reason._tag`, `:460` `return this.reason.isRetryable`.

- AI, `effect/src/ai/AiError.ts`. Reasons are `Schema.Error` classes with a hand-written tag (`:98`
  `export class NetworkError extends Schema.Error<NetworkError>(`). Parent, `:1739-1746`:

  ```ts
  export class AiError extends Schema.Error<AiError>(
    "effect/ai/AiError/AiError"
  )({
    _tag: Schema.tag("AiError"),
    module: Schema.String,
    method: Schema.String,
    reason: AiErrorReason
  }) {
  ```

  Line 1748 `override readonly cause = this.reason`, line 1771
  `` return `${this.module}.${this.method}: ${this.reason.message}` ``.

- HTTP client, `effect/src/http/HttpClientError.ts:40-42`:
  `export class HttpClientError extends Data.TaggedError("HttpClientError")<{ readonly reason: HttpClientErrorReason }>`.
  Reasons are `Data.TaggedError` classes made by a local helper (`:169` `const ReasonError`), for example `:206`
  `export class TransportError extends ReasonError("TransportError")<{`. `:455`
  `export type HttpClientErrorReason = RequestError | ResponseError`. A separate schema class exists for the wire,
  `:465` `export class HttpClientErrorSchema extends Schema.Error<HttpClientErrorSchema>(TypeId)({` with
  `kind: Schema.Literals([...])` and `cause: Schema.optional(Schema.Defect())`.

- Platform, `effect/src/PlatformError.ts:164-166`:
  `export class PlatformError extends Data.TaggedError("PlatformError")<{ reason: BadArgument | SystemError }>`.
  `SystemError` is a `Data.Error` with its own `_tag` field (`:115-116`).

Common traits across the four: one parent error per module with a `reason` field, reasons are tagged classes, the
parent copies `message` (and often `cause`, `isRetryable`) from the reason.

### 2.5 `Schema.Defect()`

- `effect/src/Schema.ts:9376` `export function Defect(options?: ErrorOptions): Defect {`. It is a call now.
- Doc use, `upstream/LLMS.md:167`: `cause: Schema.Defect()`.
- `effect/src/Schema.ts:9335`: "Schema for unexpected defect values represented as `unknown` with a JSON encoded
  form." `:9359`: "This schema is for carrying defects across JSON boundaries, not for preserving every JavaScript
  value exactly."
- Counts in `effect/src` (ran): `cause: Schema.optional(Schema.Defect())` 16 times, `cause: Schema.Defect()` 12
  times.
- Ran: an error with `cause: Schema.Defect()` holding `new Error("boom")` encodes through `Schema.toCodecJson` to
  `{"_tag":"Other","cause":{"name":"Error","message":"boom"}}` and decodes back to the class with an `Error` cause.
- `Schema.Defect` is also used as a type, `effect/src/workflow/Activity.ts:63`:
  `readonly exitSchema: Schema.Exit<Success, Error, Schema.Defect>`.

## 3. Generators and functions

### 3.1 The written rule

- `upstream/LLMS.md:14-18`: "Prefer `Effect.gen` for inline Effect code. For reusable functions, prefer
  `Effect.fn("name")` when tracing is useful and `Effect.fnUntraced` when it is not, particularly in library
  implementations and hot paths. Avoid functions that only wrap and return `Effect.gen`."
- `upstream/LLMS.md:60`: "**Avoid creating functions that only wrap and return an `Effect.gen`**."
- `upstream/LLMS.md:68`: "The name string should match the function name."
- `upstream/LLMS.md:71-73`: "You can use `Effect.fn.Return` to specify the return type of the function. It accepts
  the same type parameters as `Effect.Effect`." Form: `function*(n: number): Effect.fn.Return<string, SomeError> {`.
- `upstream/LLMS.md:80-81`: "Add additional functionality by passing in additional arguments. **Do not** use .pipe
  with Effect.fn".
- `upstream/LLMS.md:88-90`: "`Effect.fnUntraced` avoids tracing and stack-frame capture while still reusing the
  generator body. This is preferred for library functions that do not represent a useful tracing boundary."
- With `Effect.gen` you add behavior with `.pipe(...)` (`upstream/LLMS.md:35-36`).
- `this` binding changed, `upstream/migration/generators.md:5`: "In v4, `self` must be wrapped in an options
  object", so `Effect.gen({ self: this }, function*() {`.

### 3.2 Source facts

- `effect/src/Effect.ts:2268` `export const gen`, `:25045` `export const fnUntraced: fn.Untraced`, `:25174`
  `export const fn: fn.Traced & {`, `:2414`
  `export type Return<A, E = never, R = never> = Generator<Effect<any, E, R>, A, any>`.
- Why `fn` over a wrapper, `effect/src/Effect.ts:25058`: "`Effect.fn` reuses the generator body instead of allocating
  a fresh generator closure around the arguments on every call."
- Cost, `:25066`: "Each call captures its call-site stack, which is costly on hot paths. Pass
  `captureStackTrace: false` in the named form's options".
- `Effect.fn(body)` with no name makes a stack frame but no span (`:25060`). The default span name inside is
  `"Effect.fn"` (`effect/src/internal/effect.ts:1461`).
- Extra arguments after the body get the effect and the original arguments, `:25101`:
  `(effect, value) => effect.pipe(Effect.map((length) => `${value}: ${length}`))`.

### 3.3 Counts in `effect/src` (ran `grep`, comment lines left out)

- `Effect.fnUntraced(`: 579 in all. `Effect.fn(`: 1 in all, and it has no name
  (`effect/src/ai/internal/mcpProtocol.ts:404` `export const makeNotificationProjector = Effect.fn(function*(`).
  `Effect.fn("`: 0.
- `Effect.gen(`: 429. `Effect.fn.Return<`: 56.
- By folder (fnUntraced, gen): ai 149, 26. eventlog 82, 40. cluster 71, 49. cli 57, 7. persistence 33, 21. rpc 25,
  15. workflow 25, 4. ui 9, 41. http-api 7, 4. sql 6, 4. http 5, 9. schema 1, 1. Top-level files 48, 100.
- There is no `effect/src/unstable` folder, so these folders stand in for it.
- Where the library wants a span it adds one by hand: 71 uses of `Effect.withSpan(`, `useSpan(` or `makeSpan*(`.

### 3.4 Span names

- Library spans are `Module.method`: `effect/src` has `Effect.withSpan("EmbeddingModel.embed")`,
  `Effect.withSpan("Chat.export")`, `Effect.withSpan("Migrator.run", {...})`,
  `Effect.makeSpanScoped("LanguageModel.streamText", { kind: "client" })`, and a prefix form
  `` Effect.withSpan(`${options.spanPrefix}.findById`, { attributes: { id } }, { captureStackTrace: false }) ``.
- Docs use `Service.method` for service methods, `upstream/LLMS.md:152`:
  `const query = Effect.fn("Database.query")(function*(sql: string) {`. Other names in `ai-docs/src`:
  `"Users.getById"`, `"TodoRepo.create"`, `"Smtp.send"`, `"Checkout.processCheckout"`.
- Docs use the bare function name for free functions, `upstream/LLMS.md:70`:
  `export const effectFunction = Effect.fn("effectFunction")(`.
- In JSDoc examples inside `effect/src` the most common name is `Effect.fn("Database.query"` (53 times).

Guess: for app services, `Effect.fn("Service.method")` is the default and `Effect.fnUntraced` is for small helpers
and hot paths. This follows the LLMS.md text. The library's own 579 to 1 ratio is the "library implementations" case
that the text names, not advice for app code.

## 4. Testing

### 4.1 `@effect/vitest` surface

- `vitest/src/index.ts:22` `export * from "vitest"`. So `assert`, `describe`, `expect`, `vi` come from the same
  import.
- `vitest/src/index.ts:259` `effect`, `:268` `live`, `:363` `layer`, `:384` `flakyTest`, `:396` `prop`, `:405` `it`.
- `it.effect` members, `vitest/src/index.ts:80-131`: `skip`, `skipIf`, `runIf`, `only`, `each`, `fails`, `prop`.
- `vitest/README.md:71-73`: `it.effect` "Runs a scoped test with test services such as `TestClock` and
  `TestConsole`." `it.live` "Runs a scoped test with the live Effect environment." `it.layer` "Shares a `Layer`
  between multiple tests, or builds it for each test with `buildPerTest: true`."
- Scope, `vitest/README.md:313`: "Do not wrap the test body in `Effect.scoped`, because the test runner already
  manages its scope." There is no `it.scoped` (0 uses in `upstream/packages/effect/test`).
- Upstream's own test rules, `upstream/.agents/skills/test-development/runtime.md:3-9`: "Use `it.effect` for
  Effect-returning tests and regular `it` for pure synchronous tests." "Use `assert` from `@effect/vitest`, not
  Vitest's `expect`." "Use `TestClock` for time-dependent behavior." "Keep `Effect.runSync` out of unit tests".
- Counts in `upstream/packages/effect/test` (ran `grep`): `it.effect(` 7460, `assert.` 27424, `expect(` 2685,
  `TestClock.adjust(` 1443, `it.live(` 79, `it.layer(` 76, `it.effect.each(` 72, `it.effect.prop(` 7,
  `Layer.mock(` 4. The top import line, 467 files: `import { assert, describe, it } from "@effect/vitest"`.
- `vitest/src/utils.ts` has extra helpers (`assertTrue` `:134`, `assertSome` `:283`, `assertFailure` `:317`,
  `assertExitSuccess` `:351`), imported from `@effect/vitest/utils`. Only 75 upstream test files use it.

### 4.2 Canonical snippets

Basic test, `each`, and `TestClock`, `upstream/ai-docs/src/09_testing/10_effect-tests.ts:6-8` and `:28-39`:

```ts
import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"

  it.effect("controls time with TestClock", () =>
    Effect.gen(function*() {
      const fiber = yield* Effect.forkChild(
        Effect.sleep(60_000).pipe(Effect.as("done" as const))
      )

      // Move virtual time forward to complete sleeping fibers immediately.
      yield* TestClock.adjust(60_000)

      const value = yield* Fiber.join(fiber)
      assert.strictEqual(value, "done")
    }))
```

Table-driven, same file `:19-26`:

```ts
it.effect.each([
  { input: " Ada ", expected: "ada" },
  { input: " Lin ", expected: "lin" },
  { input: " Nia ", expected: "nia" }
])("parameterized normalization %#", ({ input, expected }) =>
  Effect.gen(function*() {
    assert.strictEqual(input.trim().toLowerCase(), expected)
  }))
```

Property test, same file `:50-54`:

```ts
it.effect.prop("reversing twice is identity", [Schema.String], ([value]) =>
  Effect.gen(function*() {
    const reversedTwice = value.split("").reverse().reverse().join("")
    assert.strictEqual(reversedTwice, value)
  }))
```

- Property inputs are schemas or `effect/Arbitrary` values, not raw fast-check. `upstream/migration/schema.md:1512`:
  "Raw or mixed fast-check inputs are no longer accepted". Options go under `arbitrary`, line 1508:
  `{ arbitrary: { runs: 200, seed: 42 } }`. Line 1534: "`it.prop`, `it.effect.prop`, and `it.live.prop` all accept
  native check options under `arbitrary`."
- Sync `it.prop` must return a boolean or nothing (`vitest/README.md:81`).

Shared layer, `upstream/ai-docs/src/09_testing/20_layer-tests.ts:94-105`:

```ts
layer(TodoRepo.layerTest)("TodoRepo", (it) => {
  it.effect("tests repository behavior", () =>
    Effect.gen(function*() {
      const repo = yield* TodoRepo
      const before = (yield* repo.list).length
      assert.strictEqual(before, 0)

      yield* repo.create("Write docs")

      const after = (yield* repo.list).length
      assert.strictEqual(after, 1)
    }))
```

- Line 92: "`layer(...)` creates one shared layer for the block and tears it down in `afterAll`". Line 115 warns that
  state carries over between tests in the block.
- Fresh layer per test: `it.layer(Cache.layer, { buildPerTest: true })((it) => {` (`vitest/src/index.ts:342`).
- Options, `vitest/src/index.ts:365-371`: `concurrent`, `memoMap`, `timeout`, `excludeTestServices`, `buildPerTest`.
- One-off provide also appears, `20_layer-tests.ts:137`: `}).pipe(Effect.provide(TodoService.layerTest)))`.

### 4.3 `TestClock` and other test services

- `effect/src/testing/index.ts` exports `Assert`, `Spy`, `TestClock`, `TestConsole`, `TestSchema`, `TestTerminal`.
- `effect/src/testing/TestClock.ts:665` `export const adjust = (duration: Duration.Input): Effect.Effect<void>`,
  `:703` `setTime`, `:740` `withLive`, `:589` `layer`.
- `vitest/README.md:203`: `yield* TestClock.adjust("1000 millis")`. The clock starts at 0 in `it.effect`.
- Fork with `Effect.forkChild` in v4 (see the snippet above). `upstream/migration/forking.md:10` maps `Effect.fork`
  to `Effect.forkChild`.

### 4.4 Test layers that modules ship

Naming found in `effect/src` (ran `grep` on `export const layer*`):

- `layerMemory`: `persistence/KeyValueStore.ts:406`, `persistence/Persistence.ts:1188`,
  `eventlog/EventJournal.ts:794`, `workflow/WorkflowEngine.ts:742`, `cluster/RunnerStorage.ts:255`,
  `cluster/MessageStorage.ts:1401`.
- `layerNoop`: `FileSystem.ts:864` (takes a partial implementation), `cluster/MessageStorage.ts:1392`,
  `cluster/RunnerHealth.ts:54`, `cluster/Runners.ts:563`.
- `layerTest`: `Stdio.ts:166`, `graphql/GraphQLClient.ts:892`.
- `layerTestClient` and `makeTestClient`: `http/HttpServer.ts:456`, `:431`. `cluster/Entity.ts:704` `makeTestClient`.
- Whole test modules: `http-api/HttpApiTest.ts`, `rpc/RpcTest.ts` (`:28` `makeClient`), `ai/McpTest.ts`,
  `chat/ChatTest.ts`.
- The docs give services a `static readonly layerTest` (`20_layer-tests.ts:24`) and a `layerNoDeps` (`:55`), and
  the HTTP example uses `Users.layerMemory` (`upstream/ai-docs/src/51_http-server/20_testing.ts:23`).

`HttpApiTest`:

- `effect/src/http-api/HttpApiTest.ts:57` `export const groups = Effect.fnUntraced(function*<`. Line 2: "Tests
  `HttpApi` implementations through an in-memory generated client." Line 5: "they do not start an HTTP server."
- Use, `20_testing.ts:44`: `const makeClient = HttpApiTest.groups(Api, ["users"])`, then line 48:
  `layer(Layer.mergeAll(HandlersLayer, HttpServer.layerServices))("UsersApi", (it) => {` and inside the test
  `const client = yield* makeClient`.

`Layer.mock`:

- `effect/src/Layer.ts:4143` `export const mock`. Line 4086: "You can provide a partial implementation of the
  service. Any missing members that are `Effect`s, `Stream`s, `Channel`s, or functions returning them will fail with
  an unimplemented defect when used."
- Snippet, `effect/src/Layer.ts:4116-4119`:

  ```ts
  const testUserLayer = Layer.mock(UserService, {
    config: { apiUrl: "https://test-api.com" }, // Required - non-Effect property
    getUser: (id: string) => Effect.succeed({ id, name: "Test User" }) // Mock implementation
  ```

- `effect/src/testing/Spy.ts` has call recorders: `make` (`:170`), `effect` (`:281`), `calls` (`:369`),
  `awaitCalls` (`:449`).

## 5. JSDoc

### 5.1 The written guideline

It exists. `grep "When to use"` over non-source docs in the clone finds only these:
`upstream/.agents/skills/jsdocs/SKILL.md` and `upstream/.agents/skills/jsdocs/declarations.md` (plus `categories.md`
and `examples.md` beside them).

- Template, `upstream/.agents/skills/jsdocs/declarations.md:8-31`:

  ````ts
  /**
   * Short description as one paragraph.
   *
   * **When to use**
   *
   * Optional practical usage guidance.
   *
   * **Details**
   *
   * Optional details for complex behavior.
   *
   * **Gotchas**
   *
   * Optional concrete caveats.
   *
   * **Example** (Parsing JSON)
   *
   * ```ts import.meta.vitest
   * operation() // => expected
   * ```
   *
   * @category constructors
   * @since 1.0.0
   */
  ````

- Summary line, `declarations.md:34-37`: "Start functions and methods with a present-tense action such as `Creates`,
  `Returns`, or `Converts`; match nearby noun families for values, such as `Schema for`, `Layer that`, or
  `Service that`."
- Sections, `declarations.md:39-42`: "Optional non-empty sections appear once in this order: `**When to use**`,
  `**Details**`, `**Gotchas**`. ... Do not add other headings."
- `declarations.md:44-47`: "`**When to use**` states a positive use case distinct from the description and begins
  with `Use to`, `Use when`, `Use as`, or `Use with`. Put sibling comparisons in `@see`. Reserve `**Gotchas**` for
  concrete preconditions, edge cases, surprising behavior, and important failure modes."
- Tag order, `declarations.md:51-58`: `@deprecated`, `@default`, `@see`, `@stability`, `@category`, `@since`.
- `declarations.md:79-82`: every root export needs "`@stability stable`, `@stability unstable`, or
  `@stability experimental`."
- `declarations.md:69-74`: a new API gets the version it first ships in, "a new API targeting a patch after `4.1.4`
  uses `@since 4.1.5`, while existing APIs keep their introduction versions."
- `declarations.md:91`: "Use canonical `**Example**` sections rather than `@example` tags or loose code fences."
- `declarations.md:107`: "Use `@see` only for a verified related public API: a close alternative, inverse,
  complement, level variant".
- Module block, `declarations.md:96-100`: the first top-level JSDoc is the module doc, with `@stability` then
  `@since` and free prose.
- Examples, `upstream/.agents/skills/jsdocs/examples.md:3`: "Examples are optional. Keep or add one only for behavior
  not evident from the signature". Line 8: "Use `**Example** (Unique use-case title)`, optional prose, and exactly
  one non-empty `ts` fence." Line 16: "Prefer awaited `Effect.runPromise`".
- Categories, `upstream/.agents/skills/jsdocs/categories.md:3`: "Root declarations require one non-empty `@category`.
  Reuse nearby categories; prefer lowercase plurals and gerunds". Line 20: "services are contracts, tags identify
  services, and layers provide them ... guards narrow while predicates return booleans."
- Check command, `upstream/.agents/AGENTS.md:23`: `pnpm jsdocs --check`. Example fences marked
  `ts import.meta.vitest` run as doctests (`AGENTS.md:24`, `pnpm doctest --run <files>`).
- Option types go inline with `readonly` and `| undefined`,
  `upstream/.agents/skills/effect-development/SKILL.md:20`.

### 5.2 Five real blocks

1. `effect/src/Ref.ts:1097-1132`, `Ref.update`. Summary, one `**When to use**`, one example, two `@see`, three tags:

   ```ts
   /**
    * Updates the value of the Ref atomically using the given function.
    *
    * **When to use**
    *
    * Use to apply a `Ref` state transition without returning a value.
    *
    * **Example** (Updating a value)
    * ...
    * @see {@link updateAndGet} for returning the new value
    * @see {@link getAndUpdate} for returning the previous value
    *
    * @stability stable
    * @category mutations
    * @since 2.0.0
    */
   ```

2. `effect/src/Effect.ts:4729-4782`, `Effect.catchTag`. All four sections. Gotcha text at `:4745`: "If the cause
   contains a defect, the handler is skipped". Ends with `@see {@link catchTags} for handling multiple tagged errors
in one call`, `@stability stable`, `@category error handling`, `@since 2.0.0`.

3. `effect/src/Schema.ts:17894-17923`, `Schema.TaggedError`. "Defines a schema-backed yieldable error class with an
   automatically populated `_tag` field." then `**When to use**` ("Use to define typed errors that are schema
   validated, yielded in `Effect.gen`, and matched as tagged union members."), `**Example** (Defining a tagged error
class)`, `@stability stable`, `@category constructors`, `@since 3.10.0`.

4. `effect/src/http-api/HttpApiTest.ts:35-56`, `HttpApiTest.groups`, an unstable module. Summary plus `**Details**`
   only, no example: "Creates an in-memory client for testing selected groups of an `HttpApi`." Tags:
   `@stability unstable`, `@category testing`, `@since 4.0.0`.

5. `effect/src/Ref.ts:1-13`, a module block: "Stores fiber-safe mutable state inside Effect programs." then one
   paragraph, then `@stability stable` and `@since 2.0.0`. No `@category`. Same form in an unstable module,
   `effect/src/schema/Model.ts:1-14`, ending `@stability unstable`, `@since 4.0.0`.

Also worth seeing: `effect/src/Schema.ts:17606` and on. For an overloaded `const`, the whole block is repeated on the
`export const` and again on each call signature inside the type (`:17561-17605` and `:17607` onward).

### 5.3 Counts over `effect/src` (916 files, ran `grep`)

Section headings:

- `**Details**` 6863, `**Example**` 6675, `**When to use**` 4234, `**Gotchas**` 1518.
- `**Behavior**` 0.
- Other headings are rare and mostly in `effect/src/ui/kit`: `**Anatomy**` 42, `**Data attributes**` 42,
  `**Keyboard**` 41, `**Limits**` 13, `**Usage**` 9.
- `**When to use**` first words: "Use when" 2159, "Use to" 1992, "Use as" 62, "Use with" 21.
- Example fences: 6510 are `ts import.meta.vitest`, 165 are plain `ts`.

Tags:

- `@since` 17100, `@stability` 16642, `@category` 15315, `@see` 6055, `@internal` 1170, `@default` 38,
  `@deprecated` 4.
- `@example` 0 and `@experimental` 0 as tags.
- `@stability`: `unstable` 7056, `stable` 6796, `experimental` 2790.
- `@since` values: `4.0.0` 8819, `2.0.0` 3614, `4.2.0` 2046, `4.1.5` 542, `4.0.6` 308, `4.1.0` 250, `3.10.0` 222,
  `3.6.0` 171, `4.2.2` 162. Old 2.x and 3.x versions are kept for APIs that came from v3.
- Odd one: 17 tags say `@since 4.3.0` inside the 4.2.2 package (for example `effect/src/ai/LanguageModel.ts:894`).

`@category` names, 209 distinct. The top ones:

- `models` 2778, `constructors` 1568, `combinators` 1125, `schemas` 812, `utility types` 643, `getters` 390,
  `guards` 388, `predicates` 373, `filtering` 346, `mutations` 335, `services` 316, `transforming` 300,
  `mapping` 286, `layers` 278, `error handling` 278, `errors` 269, `sequencing` 248, `math` 238, `converting` 214,
  `combining` 146, `type IDs` 139, `decoding` 131, `encoding` 124, `validation` 119, `destructors` 104,
  `accessors` 100, `testing` 57.
- Spelling is lowercase with spaces. The one cased name in the top list is `type IDs`.

## What this cannot tell us

- Counts come from `grep` over text. A call split across lines or an odd comment style can shift a number by a few.
  The big ratios are safe.
- I ran two small node probes and one `tsc` probe against the built package. I ran no upstream test suite.
- I did not type-check the `interface Annotations` augmentation form, only `interface Augment`.
- Why the library picks `Data.TaggedError` in some modules and `Schema.TaggedError` or `Schema.Error` in others is
  not written down anywhere I found. The reason given above is a guess.
- Upstream gives no idiom for schema versions over time beyond the one `EventRow` example. The union sketch in 1.8
  runs, but it is not an upstream pattern.
- The clone and the installed package both say 4.2.2, yet 17 tags say `@since 4.3.0`. I did not find out why.
- I did not read `effect/src/ui`, the AI provider packages, or the SQL driver packages in any depth.
