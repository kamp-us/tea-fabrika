import { isLoggedStore, logLedger } from "@demlik/tea";
import { type Context, Effect, Equal, Exit, Schema, SchemaAST } from "effect";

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
import { withoutWords } from "./words.ts";

export interface Replacement {
  readonly policy: Policy;
  readonly goesOnWith: (life: Context.Context<never>) => Context.Context<never>;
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
    spentRetry: boolean,
  ) => Effect.Effect<Replacement | undefined, never, unknown>;
}
interface InboxEntry {
  readonly revision: number;
  readonly position: number;
  readonly type: string;
  readonly body: Schema.Json;
}
type Lookup = (key: string) => Schema.Top | undefined;
interface Check {
  readonly waits: readonly number[];
  readonly current: () => boolean;
  readonly pid: Pid;
  readonly open: { readonly count: number; readonly id: string };
  readonly fits: (
    entries: readonly InboxEntry[],
    first: number,
    lookup?: Lookup,
  ) => Effect.Effect<boolean>;
}
export interface Change {
  readonly name: Name;
  readonly id: Id;
  readonly from: string;
  readonly to: string;
  readonly program: object;
  readonly decide: (check: Check) => Effect.Effect<"selected" | "refused" | "park">;
}

// Effect gives built-in filters a stable id and parameters. Their closures are
// fresh on every load. Keep executable identity for opaque filters and codecs.
const checkOf = (check: SchemaAST.Check<unknown>): unknown => {
  if ("checks" in check) return check.checks.map(checkOf);
  const representation = check.annotations?.representation;
  return representation?.id.startsWith("effect/schema/")
    ? { representation, aborted: check.aborted }
    : { ...check, annotations: withoutWords(check.annotations) };
};

const contractOf = (ast: SchemaAST.AST): unknown => {
  const node = {
    ...ast,
    annotations: withoutWords(ast.annotations),
    checks: ast.checks?.map(checkOf),
    encodingChecks: "encodingChecks" in ast ? ast.encodingChecks?.map(checkOf) : undefined,
    encoding: ast.encoding?.map(({ to, transformation }) => ({
      to: contractOf(to),
      transformation,
    })),
  };
  if (SchemaAST.isObjects(ast))
    return {
      ...node,
      propertySignatures: ast.propertySignatures.map(({ name, type }) => ({
        name,
        type: contractOf(type),
      })),
      indexSignatures: ast.indexSignatures.map(({ parameter, type }) => ({
        parameter: contractOf(parameter),
        type: contractOf(type),
      })),
    };
  if (SchemaAST.isArrays(ast))
    return { ...node, elements: ast.elements.map(contractOf), rest: ast.rest.map(contractOf) };
  if (SchemaAST.isUnion(ast)) return { ...node, types: ast.types.map(contractOf) };
  if (SchemaAST.isDeclaration(ast))
    return { ...node, typeParameters: ast.typeParameters.map(contractOf) };
  if (SchemaAST.isTemplateLiteral(ast)) return { ...node, parts: ast.parts.map(contractOf) };
  return node;
};

const eventsOf = (fields: Fields) =>
  Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, contractOf(field.ast)]));

const fits = Effect.fnUntraced(function* (
  a: Parts,
  b: Parts,
  opened: Opened,
  model: Model,
  entries: readonly InboxEntry[],
  first: number,
  id: Id,
  lookup?: Lookup,
) {
  if (
    !a.declaration ||
    !b.declaration ||
    !Equal.equals(eventsOf(a.declaration.events), eventsOf(b.declaration.events))
  )
    return false;
  for (const [key, value] of Object.entries(model.states)) {
    const state = lookup?.(key);
    if (!state) return false;
    const codec = Schema.toCodecJson(state);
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
  waits: readonly number[],
  spentRetry: boolean,
  build: Schema.Json,
  goesOnWith: Replacement["goesOnWith"],
  current: () => boolean,
  pid: Pid,
  parts: Parts,
  opened: Opened,
  model: Model,
) {
  const { parts: next, policy } = runnableOf(change.program);
  const restore = argumentsOf(start, change.program).pipe(Effect.updateContext(goesOnWith));
  const runtime = goesOnWith(yield* Effect.context()) as Context.Context<unknown>;
  let replacement: Replacement | undefined;
  const check = Effect.fnUntraced(function* (
    entries: readonly InboxEntry[],
    first: number,
    lookup?: Lookup,
  ) {
    const checked = yield* Effect.exit(
      Effect.gen(function* () {
        if (!policy || spentRetry) return;
        const args = yield* restore;
        if (!(yield* fits(parts, next, opened, model, entries, first, start.id, lookup))) return;
        return { args, parts: { ...next, init: undefined }, policy, build, restore, goesOnWith };
      }).pipe(
        Effect.scoped,
        // In place of what is around this, which is the version that still runs.
        Effect.updateContext<never, unknown>(() => runtime),
      ),
    );
    if (Exit.isFailure(checked)) return false;
    replacement = checked.value;
    return replacement !== undefined;
  });
  const answer = yield* change
    .decide({ pid, waits, current, open: logOf(opened).open.mine, fits: check })
    .pipe(Effect.provideService(Writer, undefined));
  if (answer === "refused") return;
  if (answer === "park" || !replacement)
    return yield* Effect.die(new Error("uncertain service selection"));
  return replacement;
});
