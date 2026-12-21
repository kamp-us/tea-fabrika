import { isLoggedStore, logLedger } from "@demlik/tea";
import { type Context, Effect, Equal, Exit, Schema } from "effect";

import type { Opened } from "../Journal.ts";
import { addressed, forReader } from "./addressed.ts";
import { argumentsOf } from "./arguments.ts";
import type { Fields } from "./declaration.ts";
import { definitionsOf, replyOf } from "./deferred.ts";
import type { Starting } from "./facts.ts";
import { logOf, storeFor } from "./journal.ts";
import { cursorOf, type Model } from "./machine.ts";
import { messagesOf, type Parts, runnableOf } from "./parts.ts";
import type { Id, Name, Pid } from "./schemas.ts";
import { Writer } from "./self.ts";
import type { Policy } from "./supervise.ts";
import { timeoutOf } from "./timers.ts";

export interface Replacement {
  readonly policy: Policy;
  readonly providers: Context.Context<never>;
  readonly parts: Parts;
  readonly args: unknown;
  readonly build: Schema.Json;
  readonly restore: Effect.Effect<unknown, never, unknown>;
}
export interface Turn {
  readonly _tag: "change";
  readonly run: (
    pid: Pid,
    parts: Parts,
    opened: Opened,
    model: Model,
    requiredPolicy: Policy | undefined,
  ) => Effect.Effect<Replacement | undefined, never, unknown>;
}
interface InboxEntry {
  readonly revision: number;
  readonly position: number;
  readonly type: string;
  readonly body: Schema.Json;
}
interface Check {
  readonly current: () => boolean;
  readonly pid: Pid;
  readonly open: { readonly count: number; readonly id: string };
  readonly fits: (entries: readonly InboxEntry[], first: number) => Effect.Effect<boolean>;
}
export interface Change {
  readonly name: Name;
  readonly id: Id;
  readonly from: string;
  readonly to: string;
  readonly program: object;
  readonly decide: (check: Check) => Effect.Effect<"selected" | "refused" | "park">;
}

// Rebuilt schema wrappers differ. Their trees retain the final marker, executable
// filters and transformations that a wire or value description alone can lose.
const eventsOf = (fields: Fields) =>
  Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.ast]));

const fits = Effect.fnUntraced(function* (
  a: Parts,
  b: Parts,
  opened: Opened,
  model: Model,
  entries: readonly InboxEntry[],
  first: number,
  id: Id,
) {
  if (
    !b.states ||
    !a.declaration ||
    !b.declaration ||
    !Equal.equals(eventsOf(a.declaration.events), eventsOf(b.declaration.events))
  )
    return false;
  for (const [key, value] of Object.entries(model.states)) {
    const state = b.states.get(key);
    if (!state) return false;
    const codec = Schema.toCodecJson(state.schema);
    const decoded = yield* Schema.decodeUnknownEffect(codec)(structuredClone(value));
    if (!Equal.equals(yield* Schema.encodeUnknownEffect(codec)(decoded), value)) return false;
  }
  const messages = messagesOf(b);
  for (const timer of model.timers ?? []) {
    if (!b.input) return false;
    const timeout = timeoutOf(timer);
    if (!Equal.equals(yield* messages.read(yield* messages.save(timeout)), timeout)) return false;
  }
  const before = definitionsOf(a);
  const after = definitionsOf(b);
  for (const entry of entries) {
    if (entry.revision <= cursorOf(model) || entry.position <= first || !forReader(entry, id))
      continue;
    if (!b.input) return false;
    const wire = entry.type === "addressed" ? addressed(entry.body).message : entry.body;
    if (replyOf(before, wire)?.tool.name !== replyOf(after, wire)?.tool.name) return false;
    const decoded = yield* messages.read(structuredClone(wire));
    if (!Equal.equals(yield* messages.save(decoded), wire)) return false;
  }
  const store = storeFor(opened);
  return (
    isLoggedStore(store) &&
    (yield* Effect.promise(
      async () => Array.from(logLedger(await store.readLog()).surviving()).length === 0,
    ))
  );
});

/** Decode against the idle model on this driver. The host owns the final transaction. */
export const turn = Effect.fnUntraced(function* (
  change: Change,
  start: Starting,
  requiredPolicy: Policy | undefined,
  build: Schema.Json,
  providers: Context.Context<never>,
  current: () => boolean,
  pid: Pid,
  parts: Parts,
  opened: Opened,
  model: Model,
) {
  const { parts: next, policy } = runnableOf(change.program);
  const restore = argumentsOf(start, change.program).pipe(Effect.provideContext(providers));
  const runtime = yield* Effect.context<unknown>();
  let replacement: Replacement | undefined;
  const check = Effect.fnUntraced(function* (entries: readonly InboxEntry[], first: number) {
    const checked = yield* Effect.exit(
      Effect.gen(function* () {
        if (!policy || (requiredPolicy && requiredPolicy !== policy)) return;
        const args = yield* restore;
        if (!(yield* fits(parts, next, opened, model, entries, first, start.id))) return;
        return { args, parts: { ...next, init: undefined }, policy, build, restore, providers };
      }).pipe(Effect.provideContext(runtime)),
    );
    if (Exit.isFailure(checked)) return false;
    replacement = checked.value;
    return replacement !== undefined;
  });
  const answer = yield* change
    .decide({ pid, current, open: logOf(opened).open, fits: check })
    .pipe(Effect.provideService(Writer, undefined));
  if (answer === "refused") return;
  if (answer === "park" || !replacement)
    return yield* Effect.die(new Error("uncertain service selection"));
  return replacement;
});
