# What a newcomer sees

Made by `make.mjs`, unedited.

## An output writes a state

```ts
Program.implement(declaration, { inputs: { add: () => Effect.void }, outputs: () => Effect.as(total.set(1), { total: 1 }) });
```

```text
case0.ts(12,85): error TS2375: Type 'Effect<{ total: number; }, never, State<"total", number> | Write>' is not assignable to type 'Effect<Values<{ readonly total: Int; }>, never, Any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
  Type 'State<"total", number> | Write' is not assignable to type 'Any'.
    Type 'Write' is missing the following properties from type 'State<any, any>': name, schema, defaultValue, set, and 7 more.
```

## A handler uses a service that `needs` does not list

```ts
Program.implement(declaration, { outputs, inputs: { add: () => Program.gen(function* () { yield* (yield* Ask).call({}); }) } });
```

```text
case1.ts(12,64): error TS2375: Type 'Effect<void, never, Ask>' is not assignable to type 'Work<NoInfer<Declaration<"counter", { readonly args: {}; readonly events: { readonly did: Struct<{ readonly n: Int; }>; }; readonly outputs: { readonly total: Int; }; readonly startup: { readonly actions: readonly []; }; readonly inputs: ...; readonly needs: ...; }>>, ... | Step>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
  Type 'Ask' is not assignable to type 'Listed<{ readonly _tag: "timeout"; readonly ref: string & Brand<"@kalfa/program/Ref">; readonly at: Utc; }> | Step | ForWork<NoInfer<Declaration<"counter", { readonly args: {}; ... 4 more ...; readonly needs: ...; }>>>'.
    Type 'Ask' is not assignable to type 'Step'.
      Types of property 'Service' are incompatible.
        Type 'Provider<{ readonly role: "x"; readonly operation: "ask"; readonly path: readonly []; readonly version: "1"; readonly input: Struct<{}>; readonly answer: Int; readonly events: {}; }>' is missing the following properties from type '{ readonly id: string & Brand<"@kalfa/program/DeliveryId">; readonly metadata: { readonly [x: string]: Json; }; }': id, metadata
```

## An input has no handler

```ts
Program.implement(declaration, { outputs, inputs: {} });
```

```text
case2.ts(12,43): error TS2322: Type '{}' is not assignable to type '{ readonly add: (data: { readonly n: number; }, given: Record<never, never>) => Work<NoInfer<Declaration<"counter", { readonly args: {}; readonly events: { readonly did: Struct<{ readonly n: Int; }>; }; readonly outputs: ...; readonly startup: ...; readonly inputs: ...; readonly needs: ...; }>>, Step>; } | ...'.
```

## An event is said with the wrong data

```ts
export const said = Program.emit(declaration, "did", { n: "one" });
```

```text
case3.ts(12,56): error TS2322: Type 'string' is not assignable to type 'number'.
```

## A timer in a program with no `timeout` handler

```ts
Program.implement(declaration, { outputs, inputs: { add: () => Effect.asVoid(Process.startTimer("1 second")) } });
```

```text
case4.ts(12,32): error TS2345: Argument of type '{ outputs: () => Program.Effect<{ total: number; }, never, State.State<"total", number>>; inputs: { add: () => Program.Effect<void, never, Program.Listed<{ readonly _tag: "timeout"; readonly ref: string & Brand<"@kalfa/program/Ref">; readonly at: Program.DateTime.Utc; }>>; }; }' is not assignable to parameter of type 'Setup<NoInfer<Declaration<"counter", { readonly args: {}; readonly events: { readonly did: Struct<{ readonly n: Int; }>; }; readonly outputs: { readonly total: Int; }; readonly startup: { readonly actions: readonly []; }; readonly inputs: ...; readonly needs: ...; }>>>'.
  Type '{ outputs: () => Program.Effect<{ total: number; }, never, State.State<"total", number>>; inputs: { add: () => Program.Effect<void, never, Program.Listed<{ readonly _tag: "timeout"; readonly ref: string & Brand<"@kalfa/program/Ref">; readonly at: Program.DateTime.Utc; }>>; }; }' is not assignable to type 'Handlers<NoInfer<Declaration<"counter", { readonly args: {}; readonly events: { readonly did: Struct<{ readonly n: Int; }>; }; readonly outputs: { readonly total: Int; }; readonly startup: { readonly actions: readonly []; }; readonly inputs: ...; readonly needs: ...; }>>, ...> & ... & ...'.
    Property 'timeout' is missing in type '{ outputs: () => Program.Effect<{ total: number; }, never, State.State<"total", number>>; inputs: { add: () => Program.Effect<void, never, Program.Listed<{ readonly _tag: "timeout"; readonly ref: string & Brand<"@kalfa/program/Ref">; readonly at: Program.DateTime.Utc; }>>; }; }' but required in type '{ readonly timeout: (timeout: { readonly _tag: "timeout"; readonly ref: string & Brand<"@kalfa/program/Ref">; readonly at: Utc; }, given: Record<never, never>) => Work<NoInfer<Declaration<...>>, Listed<...> | Step>; }'.
```

## A state for each key

```ts
export const told = (path: string) => State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" });
```

```text
case5.ts(12,50): error TS2345: Argument of type 'string' is not assignable to parameter of type 'never'.
```

## Two states of one name and two types

```ts
const other = State.make("total", { schema: Schema.String, defaultValue: () => "" });
const bound = Program.bind({ declaration, implementation: Program.implement(declaration, { outputs, inputs: { add: () => other.set("x") } }) });
if (bound._tag === "Success") bound.success();
```

```text
case6.ts(14,37): error TS2349: This expression is not callable.
  Type 'StateClash<"total">' has no call signatures.
```
