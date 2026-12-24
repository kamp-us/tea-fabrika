// Throwaway: probe A of ticket 4078. Every form ends in today's real `Program.implement`, so the real `Program.bind` judges it.
import { Effect, Result, type Types } from "effect";

import { Program } from "../../src/index.ts";
import { invalid, type Needs } from "../../src/internal/declaration.ts";
import { SelfKey } from "../../src/internal/self.ts";

type Declaration = Program.Declaration;
type Setup<D extends Declaration> = Program.Setup<D>;
type Fn = (...args: ReadonlyArray<any>) => any;
type Raw = { readonly [name: string]: any };

/** What a mismatch found after setup dies with. The words are `InvalidProgram`'s own. */
const die = (failure: Program.InvalidProgram) => Effect.die(failure);

/** Runs `setup` once for each life. A life hands one `given` object to its init, its steps and its outputs, and a restart makes a new one. */
const oncePerLife = <P>(setup: Effect.Effect<P, never, any>) => {
  const lives = new WeakMap<object, P>();
  return (given: object): Effect.Effect<P, never, any> =>
    Effect.suspend(() =>
      lives.has(given)
        ? Effect.succeed(lives.get(given)!)
        : Effect.tap(setup, (made) => Effect.sync(() => lives.set(given, made))),
    );
};

const own = (value: unknown, key: PropertyKey): unknown =>
  typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

/** Rebuilds a setup record with each function wrapped. Anything else stays as it is, so today's bind refuses it in its own words. */
const wrapped = (
  handlers: unknown,
  wrap: (handler: Fn, path: ReadonlyArray<string>) => Fn,
): any => {
  const each = (record: unknown, path: ReadonlyArray<string>) =>
    typeof record === "object" && record !== null
      ? Object.fromEntries(
          Reflect.ownKeys(record).map((key) => {
            const value = own(record, key);
            return [
              key,
              typeof value === "function" ? wrap(value as Fn, [...path, String(key)]) : value,
            ];
          }),
        )
      : record;
  const outer = each(handlers, []) as Raw;
  const inputs = own(handlers, "inputs");
  return inputs === undefined ? outer : { ...outer, inputs: each(inputs, ["inputs"]) };
};

// ---- `.of`: the handlers of one declaration, with its mark in the type and at runtime

declare const TableTypeId: unique symbol;
export interface Table<D, S> {
  readonly [TableTypeId]: { readonly declaration: Types.Invariant<D>; readonly setup: S };
}
const tables = new WeakMap<object, { readonly declaration: unknown; readonly setup: unknown }>();

/** Refuses a name the declaration has not. Today's `implement` lacks this check in its types. */
type Exact<D extends Declaration, S> = {
  readonly inputs: {
    readonly [
      K in keyof (S extends { readonly inputs: infer I } ? I : never)
    ]: K extends keyof D["inputs"] ? unknown : never;
  };
};

/** The declaration with its `.of`, the nearest thing to `declaration.of` without a change to `Program.make`. */
export const decl = <const D extends Declaration>(declaration: D) => ({
  declaration,
  of: <const S extends Setup<D>>(setup: S & Exact<D, S>): Table<D, S> => {
    const table = Object.freeze({});
    tables.set(table, { declaration, setup });
    return table as Table<D, S>;
  },
});
export interface Decl<D extends Declaration> {
  readonly declaration: D;
  readonly of: unknown;
}

/** Today's own check of a finished table, for the forms that see it only after setup ran. */
const checkLate = (
  declaration: Declaration,
  table: unknown,
): Result.Result<Raw, Program.InvalidProgram> => {
  const found = typeof table === "object" && table !== null ? tables.get(table) : undefined;
  if (found === undefined || found.declaration !== declaration)
    return Result.fail(invalid("implementation", "implementation"));
  const setup = found.setup;
  return Result.map(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, setup as never),
    }) as Result.Result<unknown, Program.InvalidProgram>,
    () => setup as Raw,
  );
};

const late = (declaration: Declaration, made: Effect.Effect<unknown, never, any>) =>
  oncePerLife(
    Effect.flatMap(made, (table) => {
      const checked = checkLate(declaration, table);
      return Result.isFailure(checked) ? die(checked.failure) : Effect.succeed(checked.success);
    }),
  );

/** One stub for each name. A stub asks the finished table when it runs. */
const stubs = (
  names: { readonly inputs: ReadonlyArray<string>; readonly rest: ReadonlyArray<string> },
  table: (given: object) => Effect.Effect<Raw, never, any>,
) => ({
  inputs: Object.fromEntries(
    names.inputs.map((name) => [
      name,
      (data: unknown, given: object) =>
        Effect.flatMap(table(given), (made) => made["inputs"][name](data, given)),
    ]),
  ),
  ...Object.fromEntries(
    names.rest.map((name) => [
      name,
      name === "timeout"
        ? (data: unknown, given: object) =>
            Effect.flatMap(table(given), (made) => made[name](data, given))
        : (given: object) => Effect.flatMap(table(given), (made) => made[name](given)),
    ]),
  ),
});

const spelled = (declaration: Declaration) => ({
  inputs: Object.keys(declaration.inputs ?? {}),
  rest: Object.keys(declaration.outputs ?? {}).length > 0 ? ["outputs"] : [],
});

// ---- A1: strict TypeScript alone. The library holds an Effect it cannot look into, so it answers for each declared name with a stub.

/** `init` and `timeout` are not in a declaration, so only the finished table could name them, and that is too late: it dies there. */
export const implementOf = <
  const D extends Declaration,
  S extends Setup<NoInfer<D>>,
  R extends Needs<NoInfer<D>> = never,
>(
  self: Decl<D>,
  setup: Effect.Effect<Table<NoInfer<D>, S>, never, R>,
): Program.Implementation<D, S> => {
  const table = late(self.declaration, setup);
  const checked = (given: object) =>
    Effect.flatMap(table(given), (made) =>
      made["init"] !== undefined || made["timeout"] !== undefined
        ? die(invalid("handler", made["init"] !== undefined ? "init" : "timeout"))
        : Effect.succeed(made),
    );
  return Program.implement(
    self.declaration,
    stubs(spelled(self.declaration), checked) as never,
  ) as never;
};

// ---- A2 names: the author lists the names first, and setup returns the table as before.

export interface Names<D extends Declaration> {
  readonly inputs: ReadonlyArray<keyof D["inputs"] & string>;
  readonly rest?: ReadonlyArray<"init" | "outputs" | "timeout">;
}
export const implementNames = <
  const D extends Declaration,
  S extends Setup<NoInfer<D>>,
  R extends Needs<NoInfer<D>> = never,
>(
  self: Decl<D>,
  names: Names<NoInfer<D>>,
  setup: Effect.Effect<Table<NoInfer<D>, S>, never, R>,
): Program.Implementation<D, S> => {
  const table = late(self.declaration, setup);
  return Program.implement(
    self.declaration,
    stubs({ inputs: names.inputs, rest: names.rest ?? [] }, table) as never,
  ) as never;
};

// ---- the types of a handler that is handed what setup made

type Last<F, P> = F extends (...args: infer A) => infer Out ? (...args: [...A, use: P]) => Out : F;
type First<F, P> = F extends (...args: infer _A) => infer _Out ? (use: P) => F : F;
type Given<T, P> = T extends unknown
  ? {
      readonly [K in keyof T]: K extends "inputs"
        ? { readonly [N in keyof T[K]]: Last<T[K][N], P> }
        : Last<T[K], P>;
    }
  : never;
type Each<T, P> = T extends unknown
  ? {
      readonly [K in keyof T]: K extends "inputs"
        ? { readonly [N in keyof T[K]]: First<T[K][N], P> }
        : First<T[K], P>;
    }
  : never;
/** Back to today's shape, so `Program.bind` reads the errors of each step as it does now. */
type Ungiven<S, D extends Declaration> = {
  readonly [K in keyof S]: K extends "inputs"
    ? { readonly [N in keyof D["inputs"]]: N extends keyof S[K] ? Bare<S[K][N], 2> : never }
    : Bare<S[K], K extends "timeout" ? 2 : 1>;
};
type Bare<F, N extends 1 | 2> = F extends (...args: ReadonlyArray<never>) => infer Out
  ? N extends 1
    ? (given: any) => Out
    : (data: any, given: any) => Out
  : F;
type Uneach<S, D extends Declaration> = {
  readonly [K in keyof S]: K extends "inputs"
    ? { readonly [N in keyof D["inputs"]]: N extends keyof S[K] ? Made<S[K][N]> : never }
    : Made<S[K]>;
};
type Made<F> = F extends (use: never) => infer Out ? Out : F;

// ---- A2 given: each handler is handed what setup made, as its last argument.

export const implementGiven = <
  const D extends Declaration,
  P,
  const S extends Given<Setup<NoInfer<D>>, NoInfer<P>>,
  R extends Needs<NoInfer<D>> = never,
>(
  declaration: D,
  setup: Effect.Effect<P, never, R>,
  handlers: S,
): Program.Implementation<D, Ungiven<S, D>> => {
  const use = oncePerLife(setup);
  return Program.implement(
    declaration,
    wrapped(
      handlers,
      (handler, path) =>
        (...args) =>
          Effect.flatMap(use(args.at(-1)), (made) =>
            handler(
              ...(path[0] === "inputs" || path[0] === "timeout" ? [args[0], args[1]] : [args[0]]),
              made,
            ),
          ),
    ),
  ) as never;
};

// ---- A2 each: each entry makes its own handler from what setup made.

export const implementEach = <
  const D extends Declaration,
  P,
  const S extends Each<Setup<NoInfer<D>>, NoInfer<P>>,
  R extends Needs<NoInfer<D>> = never,
>(
  declaration: D,
  setup: Effect.Effect<P, never, R>,
  handlers: S,
): Program.Implementation<D, Uneach<S, D>> => {
  const use = oncePerLife(setup);
  return Program.implement(
    declaration,
    wrapped(handlers, (make, path) => {
      const made = new WeakMap<object, Fn>();
      return (...args) =>
        Effect.flatMap(use(args.at(-1)), (given) => {
          const key = args.at(-1);
          const handler = made.get(key) ?? make(given);
          if (typeof handler !== "function") return die(invalid("handler", ...path));
          made.set(key, handler);
          return handler(...args);
        });
    }),
  ) as never;
};

// ---- A2 table: `.of` in a plain function of what setup made. It is called once with a stand-in, to read the names before setup.

const standIn = (path: string): any =>
  new Proxy(() => undefined, {
    get: (_target, key) =>
      typeof key === "symbol" ? undefined : standIn(path === "" ? key : path + "." + key),
    apply: () => {
      throw new Error("`" + path + "` was called while the table was read");
    },
  });

export const implementTable = <
  const D extends Declaration,
  P,
  S extends Setup<NoInfer<D>>,
  R extends Needs<NoInfer<D>> = never,
>(
  self: Decl<D>,
  setup: Effect.Effect<P, never, R>,
  table: (use: NoInfer<P>) => Table<NoInfer<D>, S>,
): Program.Implementation<D, S> => {
  const { declaration } = self;
  let seen: unknown;
  try {
    seen = tables.get(table(standIn("") as P));
  } catch {
    seen = undefined;
  }
  // A table that could not be read, or that belongs to another declaration, has no handlers here, so today's bind refuses it.
  if (seen === undefined || (seen as Raw)["declaration"] !== declaration)
    return Program.implement(declaration, undefined as never) as never;
  const read = (seen as Raw)["setup"];
  const made = late(
    declaration,
    Effect.map(setup, (use) => table(use)),
  );
  const names = stubs(
    {
      inputs: Object.keys(read["inputs"] ?? {}),
      rest: ["init", "outputs", "timeout"].filter((key) => read[key] !== undefined),
    },
    made,
  );
  return Program.implement(
    declaration,
    wrapped(read, (_handler, path) =>
      path[0] === "inputs" ? names.inputs[path[1]!]! : ((names as Raw)[path[0]!] as Fn),
    ),
  ) as never;
};

// ---- A2 yield: today's `implement` as it is, and a private Effect that the handlers yield.

/** What setup made, for the life a step runs in. Only `Program.Step` marks it as step work: an init, a timer or an output has no way in. */
export const privately = <P, R>(
  setup: Effect.Effect<P, never, R>,
): Effect.Effect<P, never, R | Program.Step> => {
  const lives = new Map<string, P>();
  return Effect.gen(function* () {
    const self = yield* Effect.serviceOption(SelfKey);
    if (self._tag === "None")
      return yield* Effect.die(new Error("a private value was read outside a step"));
    const { pid } = self.value;
    if (lives.has(pid)) return lives.get(pid)!;
    const made = yield* setup;
    lives.set(pid, made);
    return made;
  });
};
