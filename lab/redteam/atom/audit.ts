// A stranger's library: an audit trail. Who sent a step, when, and which states it changed. It keeps the last `keep` lines.
// Like the prototype's own Undo it imports nothing from Kalfa, because Kalfa has nothing to offer it: there is no way to
// ask "what did this step change?", so it takes a copy of every state before and after, as Undo does.
import { Clock, Effect, Schema } from "effect";
import { Atom, AtomRegistry, Hydration } from "effect/reactivity";

const Line = Schema.Struct({ at: Schema.Number, who: Schema.String, what: Schema.String, keys: Schema.Array(Schema.String) });

const snapshot = (registry: AtomRegistry.AtomRegistry): Map<string, string> => {
  const all = new Map<string, string>();
  for (const [key, value] of registry.preloadedSerializable) all.set(key, JSON.stringify(value));
  for (const each of Hydration.toValues(Hydration.dehydrate(registry))) all.set(each.key, JSON.stringify(each.value));
  return all;
};

export const make = (name: string, options: { readonly keep: number }) => {
  const lines = Atom.make<ReadonlyArray<typeof Line.Type>>([]).pipe(Atom.serializable({ key: name, schema: Schema.Array(Line) }));
  const record = <E, R>(who: string, what: string, effect: Effect.Effect<void, E, R>) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const before = snapshot(registry);
      yield* effect;
      // A state touched for the first time counts as changed: a library cannot tell a first read from a first write.
      const keys = [...snapshot(registry)].filter(([key, value]) => key !== name && before.get(key) !== value).map(([key]) => key);
      const at = yield* Clock.currentTimeMillis;
      yield* Atom.update(lines, (all) => [...all, { at, who, what, keys }].slice(-options.keep));
    });
  return { lines, record };
};
