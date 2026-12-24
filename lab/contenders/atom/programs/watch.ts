import { Context, Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Program from "../kernel.ts";

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String });

/** What Watch needs from its host. A test gives a made-up one. It is never the real Git. */
export class Host extends Context.Service<
  Host,
  { readonly changed: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>> }
>()("lab/atom/watch/Host") {}

export const Scanned = Schema.TaggedStruct("scanned", { changes: Schema.Array(Change) });
export const Changed = Schema.TaggedStruct("changed", { path: Schema.String, change: Schema.String });

// One state per watched path, made on demand. Its identity is the key, so a loop or a branch needs no rule.
export const told = Atom.family((path: string) =>
  Atom.make<string | null>(null).pipe(
    Atom.serializable({ key: `watch/told/${path}`, schema: Schema.NullOr(Schema.String) }),
  ),
);
export const nextAt = Atom.make(0).pipe(Atom.serializable({ key: "watch/nextAt", schema: Schema.Number }));

export const make = (folder: string, everyMillis: number) => {
  const scan = Effect.fnUntraced(function* () {
    const host = yield* Host;
    yield* Program.say(Scanned.make({ changes: yield* host.changed(folder) }));
  });
  const tick = Effect.fnUntraced(function* ({ at }: { readonly at: number }) {
    const host = yield* Host;
    for (const each of yield* host.changed(folder)) {
      if ((yield* Atom.get(told(each.path))) === each.change) continue;
      yield* Atom.set(told(each.path), each.change);
      yield* Program.say(Changed.make(each));
    }
    yield* Atom.set(nextAt, at + everyMillis);
  });
  return Program.make("watch", {
    events: Schema.Union([Scanned, Changed]),
    inputs: {
      scan: Program.input(Schema.Struct({}), scan),
      tick: Program.input(Schema.Struct({ at: Schema.Number }), tick),
    },
  });
};
