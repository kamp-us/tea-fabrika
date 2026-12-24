// Undo: takes back everything the last tracked step changed, in every keyed atom the step touched, whoever owns it.
// It imports nothing from Kalfa. It reads the step's registry with upstream calls only:
//   - `registry.preloadedSerializable`: the saved values of atoms the step has not read yet,
//   - `Hydration.dehydrate(registry)`: the values of the atoms the step did read or write,
//   - `registry.set` / `registry.setSerializable`: put a value back.
// Its own stack is one more keyed atom, so undo and redo survive a restart and each is one atomic step.
import { Effect, Schema } from "effect";
import { Atom, AtomRegistry, Hydration } from "effect/reactivity";

const Change = Schema.Struct({ key: Schema.String, before: Schema.Json, after: Schema.Json });
const Stack = Schema.Struct({ past: Schema.Array(Schema.Array(Change)), future: Schema.Array(Schema.Array(Change)) });

export const Undone = Schema.TaggedStruct("undone", { keys: Schema.Array(Schema.String) });
export const Redone = Schema.TaggedStruct("redone", { keys: Schema.Array(Schema.String) });
export const NothingToUndo = Schema.TaggedStruct("nothing-to-undo", {});

type Keyed = Atom.Atom<any> & Atom.Serializable<any>;
type Registry = AtomRegistry.AtomRegistry;

const snapshot = (registry: Registry): Map<string, unknown> => {
  const all = new Map<string, unknown>(registry.preloadedSerializable);
  for (const each of Hydration.toValues(Hydration.dehydrate(registry))) all.set(each.key, each.value);
  return all;
};

// The encoded value an atom has when nothing was ever saved for it.
const untouched = (atom: Keyed): unknown => {
  const fresh = AtomRegistry.make();
  try {
    return atom[Atom.SerializableTypeId].encode(fresh.get(atom));
  } finally {
    fresh.dispose();
  }
};

const put = (registry: Registry, key: string, value: unknown): void => {
  const node = registry.getNodes().get(key);
  if (node !== undefined && Atom.isSerializable(node.atom) && Atom.isWritable(node.atom)) {
    registry.set(node.atom, node.atom[Atom.SerializableTypeId].decode(value as Schema.Json));
  } else {
    registry.setSerializable(key, value);
  }
};

export const make = (
  name: string,
  options?: { readonly except?: ReadonlyArray<Atom.Atom<any> & Atom.Serializable<any>> | undefined },
) => {
  const stack = Atom.make<typeof Stack.Type>({ past: [], future: [] }).pipe(
    Atom.serializable({ key: name, schema: Stack }),
  );
  const skip = new Set<string>([name, ...(options?.except ?? []).map((atom) => atom[Atom.SerializableTypeId].key)]);
  const say = (event: { readonly _tag: string }, emit: (event: { readonly _tag: string }) => Effect.Effect<void, never, Registry>) =>
    emit(event);

  /** Wrap a step's effect. What it changed becomes one entry that `undo` can take back. */
  const track = <E, R>(effect: Effect.Effect<void, E, R>): Effect.Effect<void, E, R | Registry> =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const before = snapshot(registry);
      yield* effect;
      const changes: Array<typeof Change.Type> = [];
      for (const [key, after] of snapshot(registry)) {
        if (skip.has(key) || key.startsWith("~")) continue;
        const was = before.has(key) ? before.get(key) : untouched(registry.getNodes().get(key)!.atom as Keyed);
        if (JSON.stringify(was) !== JSON.stringify(after)) {
          changes.push({ key, before: was as Schema.Json, after: after as Schema.Json });
        }
      }
      if (changes.length > 0) yield* Atom.update(stack, (held) => ({ past: [...held.past, changes], future: [] }));
    });

  const move = (direction: "undo" | "redo", emit: (event: { readonly _tag: string }) => Effect.Effect<void, never, Registry>) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const held = yield* Atom.get(stack);
      const entry = direction === "undo" ? held.past.at(-1) : held.future.at(-1);
      if (entry === undefined) return yield* say(NothingToUndo.make({}), emit);
      for (const change of entry) put(registry, change.key, direction === "undo" ? change.before : change.after);
      yield* Atom.set(
        stack,
        direction === "undo"
          ? { past: held.past.slice(0, -1), future: [...held.future, entry] }
          : { past: [...held.past, entry], future: held.future.slice(0, -1) },
      );
      const keys = entry.map((change) => change.key);
      yield* say(direction === "undo" ? Undone.make({ keys }) : Redone.make({ keys }), emit);
    });

  return {
    state: stack,
    track,
    /** `emit` is the model's way to say an event. Undo takes it as an argument, so it needs no Kalfa import. */
    undo: (emit: (event: { readonly _tag: string }) => Effect.Effect<void, never, Registry>) => move("undo", emit),
    redo: (emit: (event: { readonly _tag: string }) => Effect.Effect<void, never, Registry>) => move("redo", emit),
  };
};
