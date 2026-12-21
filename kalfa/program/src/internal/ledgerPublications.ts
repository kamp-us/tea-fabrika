import { eventSourcedStore } from "@demlik/tea/persistence";
import { type Entry, type RemoteLedger, Revision, type Transaction } from "@kalfa/ledger";
import { Effect, Equal, Match, Option, Result, Schema, Stream } from "effect";

import type { Any } from "../Program.ts";
import { DeliveryId, type Metadata } from "../Step.ts";
import { isFinal } from "./declaration.ts";
import * as facts from "./facts.ts";
import { framed } from "./ledger.ts";
import { factsIn, processesOf, unavailable } from "./ledgerFacts.ts";
import { applySuccess, logged, type Model, Success } from "./machine.ts";
import { viewOf } from "./owned.ts";
import { given, runnableOf, type Parts } from "./parts.ts";
import { type Id, type Name } from "./schemas.ts";
import { bufferContext, Event, Names, StepBuffer } from "./step.ts";
import { showCodec } from "./view.ts";
import { walk } from "./walk.ts";

interface Source {
  readonly name: Name;
  readonly id: Id;
  readonly owner?: Id;
  readonly version: string;
  readonly program: Any;
}
interface Occurrence {
  readonly source: Id;
  readonly position: number;
  readonly revision: number;
  readonly index: number;
  readonly turn: DeliveryId;
  readonly metadata: Metadata;
  readonly event: typeof Event.Type;
}
interface View {
  readonly outputs: Schema.Json;
  readonly events: readonly Occurrence[];
}
const rows = (tx: Transaction, stream: string) => [
  ...walk(Revision.make(0), (after) => tx.read(stream, after)),
];

function permanent(entries: readonly Entry[], id: Id): Occurrence | undefined {
  let active = false;
  let life: facts.Started | undefined;
  let down: facts.Exited | undefined;
  for (const row of entries) {
    const fact = Option.getOrThrow(facts.decode(row.body));
    if ("request" in fact && "journal" in fact) active = fact.id === id;
    if (fact._tag === "released") active = false;
    if (!active) continue;
    if ("journal" in fact && "pid" in fact) {
      life = fact;
      down = undefined;
      continue;
    }
    if (!life || !("pid" in fact) || life.pid !== fact.pid) continue;
    if (fact._tag === "taken_over") {
      life = undefined;
      continue;
    }
    if ("reason" in fact && fact.down) {
      down = fact;
      continue;
    }
    const reason = Match.valueTags(fact, {
      exited: (f) => f.reason,
      ended: () => down?.reason,
      owed: () => undefined,
    });
    if (reason)
      return {
        source: id,
        position: row.position,
        revision: row.revision,
        index: 0,
        turn: DeliveryId.make(life.pid),
        metadata: row.metadata,
        event: { _tag: "ended", reason },
      };
  }
  return undefined;
}

// Let tea validate its own sequence, answer ids and saved transitions. Keep the Ledger
// positions alongside tea's sequence numbers, which do not count ownership records.
function journal(stream: string, entries: readonly Entry[]) {
  const read = entries.map((entry, i) => ({ seq: i + 1, record: JSON.stringify(entry.body) }));
  const { entries: lines } = viewOf(stream, { _tag: "read", head: read.length, entries: read });
  const key = JSON.stringify([stream, "log"]);
  return eventSourcedStore(
    {
      read: (target, after) =>
        Promise.resolve({
          _tag: "read",
          head: target === key ? lines.length : 0,
          entries: target === key ? lines.slice(after) : [],
        }),
      append: () => Promise.reject(new Error("read only")),
      close: () => Promise.resolve(),
    },
    { ...logged, key: stream },
  ).readLog();
}

const projection = Effect.fnUntraced(function* (
  parts: Parts,
  start: facts.Starting,
  states: Readonly<Record<string, unknown>>,
) {
  const codec = showCodec(parts);
  if (!parts.output || !codec) return {};
  const args = parts.args
    ? yield* Schema.decodeUnknownEffect(
        Schema.make<Schema.Codec<unknown, Schema.Json>>(Schema.toCodecJson(parts.args).ast),
      )(start.args).pipe(Effect.orDie)
    : undefined;
  const buffer = new StepBuffer(new Names(parts.name), states, "outputs");
  const shown = yield* parts
    .output(given(args, !!parts.args))
    .pipe(Effect.provideContext(bufferContext(buffer)), Effect.orDie);
  return yield* Schema.encodeUnknownEffect(codec, { onExcessProperty: "error" })(shown).pipe(
    Effect.orDie,
  );
});

function valid(parts: Parts, event: typeof Event.Type) {
  if (Event.guards.ended(event)) return parts.committed !== undefined;
  const fields = parts.declaration?.events;
  const field = fields && Object.hasOwn(fields, event.name) ? fields[event.name] : undefined;
  return (
    field &&
    isFinal(field) === Event.guards.ending(event) &&
    Result.isSuccess(
      Schema.decodeUnknownResult(Schema.toCodecJson(field), { onExcessProperty: "error" })(
        event.data,
      ),
    )
  );
}

/** Capture the whole evidence in one transaction. Decode the copied log and run the public projection outside it. */
export function publications(tx: Transaction, source: Source): Effect.Effect<Option.Option<View>> {
  return project(source, (stream) => rows(tx, stream));
}

type HostedSource = Source & { readonly owner: Id; readonly selection?: string };

/** Fill each earlier stream through the last position already seen. A later write
 * cannot move that boundary, even when a sibling keeps publishing. */
export const hostedPublications = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  sources: readonly HostedSource[],
) {
  const streams = new Map<string, readonly Entry[]>();
  for (const source of sources) {
    for (const stream of [processesOf(source.name), "journal/" + source.name + "#" + source.id]) {
      streams.set(
        stream,
        yield* unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0)))),
      );
    }
  }
  const through = Math.max(
    0,
    ...Array.from(streams.values(), (entries) => entries.at(-1)?.position ?? 0),
  );
  for (const [stream, entries] of streams) {
    const last = entries.at(-1);
    if ((last?.position ?? 0) >= through) continue;
    const rest = yield* unavailable(
      Stream.runCollect(
        ledger
          .read(stream, last?.revision ?? Revision.make(0))
          .pipe(Stream.takeWhile((e) => e.position <= through)),
      ),
    );
    streams.set(stream, [...entries, ...rest]);
  }
  const events: Occurrence[] = [];
  for (const source of sources) {
    const snapshot = yield* project(
      source,
      (stream) => streams.get(stream) ?? [],
      source.selection,
    );
    if (Option.isNone(snapshot)) return Option.none();
    events.push(...snapshot.value.events);
  }
  return Option.some(events.sort((a, b) => a.position - b.position || a.index - b.index));
});

function project(
  source: Source,
  copy: (key: string) => readonly Entry[],
  selection?: string,
): Effect.Effect<Option.Option<View>> {
  const { name, id, owner, program, version } = source;
  const { parts } = runnableOf(program);
  const stream = processesOf(name);
  const entries = copy(stream);
  const history = factsIn(entries, name, stream, id);
  if (Result.isFailure(history)) return Effect.succeedNone;
  const start = history.success.original;
  if (
    !start ||
    start.version !== version ||
    start.program !== (selection ?? parts.name) ||
    start.parent?.id !== owner
  )
    return Effect.succeedNone;
  const ready = entries.find((e) =>
    Option.exists(
      facts.decode(e.body),
      (f) => "journal" in f && "pid" in f && f.id === id && f.journal === start.journal,
    ),
  );
  if (!ready) return Effect.succeedNone;
  const exit = permanent(entries, id);
  const key = "journal/" + start.journal;
  const all = copy(key);
  if (all[0]?.type !== "opened" || !all.every(framed)) return Effect.succeedNone;
  const records = all.filter((row) => row.type !== "opened");
  return Effect.gen(function* () {
    const log = yield* Effect.promise(() => journal(key, all));
    const events: Occurrence[] = [];
    // A transition validates the answer. Its later position cannot reorder that answer.
    type Saved = { answer: typeof Success.Type; position: number; revision: number };
    const pending = new Map<string, Saved>();
    const owed = new Map<number, unknown>();
    let terminal = false;
    let model: Model | undefined;
    const collect = (saved: Saved, next: Model) => {
      const {
        answer: { value, cmd },
        position,
        revision,
      } = saved;
      if (value.finish && next.finished !== cmd.id) return false;
      if (!Equal.equals(next.states, { ...cmd.states, ...value.writes })) return false;
      for (const [index, publication] of (value.events ?? []).entries()) {
        if ("event" in publication && !parts.committed) return false;
        const { event, metadata } =
          "event" in publication ? publication : { event: publication, metadata: cmd.metadata };
        if (terminal || !valid(parts, event)) return false;
        terminal = !Event.guards.event(event);
        if (terminal && !value.finish) return false;
        events.push({
          source: id,
          position,
          revision,
          index,
          turn: cmd.id,
          metadata,
          event,
        });
      }

      return true;
    };
    for (const { seq, record } of log.records) {
      const row = records[seq - 1]!;
      if (row.type !== record._tag) return Option.none();
      if ("owed" in record) for (const command of record.owed) owed.set(command.id, command.effect);
      if ("msg" in record && Schema.is(Success)(record.msg)) {
        const cmd = record.msg.cmd;
        if (
          record.answerTo === undefined
            ? ![...owed.values()].some((effect) => Equal.equals(effect, cmd))
            : !Equal.equals(owed.get(record.answerTo), cmd)
        )
          return Option.none();
        pending.set(record.id, {
          answer: record.msg,
          position: row.position,
          revision: row.revision,
        });
      }
      if (!("sourceId" in record) || terminal) continue;
      const saved = pending.get(record.sourceId);
      pending.delete(record.sourceId);
      if (!("state" in record) || (exit && (saved?.position ?? row.position) >= exit.position))
        continue;
      model = record.state;
      if (saved && !collect(saved, record.state)) return Option.none();
    }
    // A live process will apply its pending answer. Once the registration is permanently
    // gone it cannot recover. Validate the answered command and fold its writes here.
    for (const saved of pending.values()) {
      if (terminal || (exit && saved.position >= exit.position)) continue;
      if (!exit) {
        if (saved.answer.value.events?.length) return Option.none();
        continue;
      }
      if (!model || !Equal.equals(model.states, saved.answer.cmd.states)) return Option.none();
      model = applySuccess(model, saved.answer);
      if (!collect(saved, model)) return Option.none();
    }
    if (exit && !terminal) events.push(exit);
    const outputs = yield* projection(parts, start, model?.states ?? {});
    return Option.some({ events, outputs });
  });
}
