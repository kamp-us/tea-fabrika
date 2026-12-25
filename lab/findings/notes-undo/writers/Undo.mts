import { Context, Effect, Equal, Record, Schema, TxRef } from "effect";

// Only immutable snapshots go into the edit history. Bind fresh handles on each open.
const Change = Schema.Struct({ name: Schema.String, before: Schema.Json, after: Schema.Json });
const Edit = Schema.Struct({ owner: Schema.String, changes: Schema.NonEmptyArray(Change) });
type Edit = typeof Edit.Type;
export const History = Schema.Struct({ past: Schema.Array(Edit), future: Schema.Array(Edit) });
export const empty: typeof History.Type = { past: [], future: [] };

export function target<S, A, I>(
  services: Context.Context<S>,
  schema: Schema.Codec<A, I>,
  read: Effect.Effect<A>,
  restore: (a: A) => Effect.Effect<void>,
) {
  const codec = Schema.toCodecJson(schema);
  const decode = Schema.decodeUnknownSync(codec, { onExcessProperty: "error" });
  return {
    services,
    read: Effect.map(read, Schema.encodeSync(codec)),
    restore: (value: Schema.Json) => restore(decode(value)),
    check: (value: Schema.Json) => {
      decode(value);
    },
  };
}

type Target<S> = ReturnType<typeof target<S, unknown, unknown>>;
type Recorder<S> = <Args extends unknown[], A, E, R>(
  run: (...args: Args) => Effect.Effect<A, E, R>,
) => (...args: Args) => Effect.Effect<A, E, Exclude<Exclude<R, S>, Effect.Transaction>>;

const bound = Symbol("bound");
interface Scope<S> {
  readonly [bound]: {
    readonly name: string;
    readonly services: Context.Context<S>;
    readonly history: TxRef.TxRef<typeof History.Type>;
  };
  readonly record: Recorder<S>;
  with<J>(other: Scope<J>): { readonly record: Recorder<S | J> };
  readonly undo: Effect.Effect<Result>;
  readonly redo: Effect.Effect<Result>;
}
type Scopes<M> = { readonly [K in keyof M]: M[K] extends Target<infer S> ? Scope<S> : never };

type Result =
  | "empty"
  | "ok"
  | { readonly use: string }
  | { readonly blockedBy: string }
  | { readonly changed: string };
const touches = (edit: Edit, name: string) => edit.changes.some((c) => c.name === name);

// Read in replay order. If a shared redo is abandoned, so is work based on it.
function remaining(future: ReadonlyArray<Edit>, changed: string[]) {
  const invalid = new Set(changed);
  const keep: Edit[] = [];
  for (const edit of future.toReversed()) {
    if (edit.changes.some((c) => invalid.has(c.name))) {
      for (const c of edit.changes) invalid.add(c.name);
    } else keep.push(edit);
  }
  return keep.reverse();
}

export function make<const M extends Record.ReadonlyRecord<string, Target<never>>>(
  targets: M,
  history: TxRef.TxRef<typeof History.Type>,
) {
  const all = new Map<string, Target<never>>(Object.entries(targets));
  const keys = new Set<string>();
  for (const t of all.values())
    for (const key of t.services.mapUnsafe.keys()) {
      if (keys.has(key)) throw new Error("Two targets provide the same write service");
      keys.add(key);
    }
  function get(name: string) {
    const t = all.get(name);
    if (!t) throw new Error("Missing history target " + name);
    return t;
  }
  const validate = Effect.gen(function* () {
    const { past, future } = yield* TxRef.get(history);
    for (const edit of [...past, ...future]) {
      if (!touches(edit, edit.owner)) throw new Error("An edit must touch its owner");
      for (const c of edit.changes) {
        const t = get(c.name);
        t.check(c.before);
        t.check(c.after);
      }
    }
  });
  function scope<I>(t: Target<I>, owner: string): Scope<I> {
    // Wrap only the operations that the program exports.
    function recorder<S>(services: Context.Context<S>, names: string[]): Recorder<S> {
      return <Args extends unknown[], A, E, R>(run: (...args: Args) => Effect.Effect<A, E, R>) =>
        (...args: Args) =>
          Effect.tx(
            Effect.gen(function* () {
              const before = new Map<string, Schema.Json>();
              for (const name of names) before.set(name, yield* get(name).read);
              const answer = yield* Effect.provideContext(run(...args), services);
              const changes: Array<typeof Change.Type> = [];
              for (const name of names) {
                const prior = before.get(name)!;
                const after = yield* get(name).read;
                if (!Equal.equals(prior, after)) changes.push({ name, before: prior, after });
              }
              const [first, ...rest] = changes;
              if (first) {
                const edit: Edit = { owner, changes: [first, ...rest] };
                if (!touches(edit, owner))
                  return yield* Effect.die(new Error("Choose an owner changed by this edit"));
                yield* TxRef.update(history, (h) => ({
                  past: [...h.past, edit],
                  future: remaining(
                    h.future,
                    changes.map((c) => c.name),
                  ),
                }));
              }
              return answer;
            }),
          );
    }
    const move = (side: "past" | "future"): Effect.Effect<Result> =>
      Effect.tx(
        Effect.gen(function* () {
          const h = yield* TxRef.get(history);
          const source = h[side];
          const index = source.findLastIndex((edit) => touches(edit, owner));
          if (index < 0) return "empty" as const;
          const edit = source[index]!;
          if (edit.owner !== owner) return { use: edit.owner };
          for (const c of edit.changes) {
            if (source.slice(index + 1).some((e) => touches(e, c.name)))
              return { blockedBy: c.name };
            const expected = side === "past" ? c.after : c.before;
            if (!Equal.equals(yield* get(c.name).read, expected)) return { changed: c.name };
          }
          for (const c of edit.changes)
            yield* get(c.name).restore(side === "past" ? c.before : c.after);
          const rest = source.toSpliced(index, 1);
          yield* TxRef.set(
            history,
            side === "past"
              ? { past: rest, future: [...h.future, edit] }
              : { past: [...h.past, edit], future: rest },
          );
          return "ok" as const;
        }),
      );
    return {
      [bound]: { name: owner, services: t.services, history },
      record: recorder(t.services, [owner]),
      with<J>(other: Scope<J>) {
        const partner = other[bound];
        if (partner.history !== history || partner.name === owner)
          throw new Error("Expected a different target in this history");
        return {
          record: recorder(Context.merge(t.services, partner.services), [owner, partner.name]),
        };
      },
      undo: move("past"),
      redo: move("future"),
    };
  }
  // Record.map erases the connection between each property and its service type.
  const scopes = Record.map(targets, (t, name) => scope(t, name)) as Scopes<M>;
  return Effect.as(validate, scopes);
}
