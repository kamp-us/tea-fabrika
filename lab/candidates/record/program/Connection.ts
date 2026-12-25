/**
 * A connection hands the events of one process to the inputs of another. The sender's journal is the outbox, and the
 * receiver keeps its place in the same record as the step. So a receiver that is down misses nothing, and nothing is
 * handled twice.
 */
import { Effect, type Schedule, type Schema, type Scope, Stream } from "effect";
import { Journal } from "../state/index.ts";
import { type Any, patience } from "./Process.ts";
import * as Program from "./Program.ts";

type ByTag<P extends Program.Any> = { readonly [E in P["events"][number] as E["Type"]["_tag"]]: E["Encoded"] };
/** For each event of the sender, an input of the receiver whose payload can take it. */
export type Routes<From extends Program.Any, To extends Program.Any> = {
  readonly [Tag in keyof ByTag<From>]?: {
    [K in keyof To["inputs"]]: ByTag<From>[Tag] extends To["inputs"][K]["Encoded"] ? K : never;
  }[keyof To["inputs"]];
};

export interface Connection {
  /** How many of the sender's steps the receiver has yet to hear. */
  readonly behind: Effect.Effect<number, Journal.StepError>;
}

/**
 * Connects two processes for as long as the scope lives: `Connection.make(notes, brief, { found: "heard" })`.
 *
 * An event the receiver refuses, by a typed error or because it does not fit, is kept in the receiver's journal with
 * the reason, and the connection goes on. One whose handler dies is tried again, with an error in the log each time.
 */
export const make = <From extends Any, To extends Any>(
  from: From,
  to: To,
  routes: Routes<From["program"], To["program"]>,
  options: { readonly retry?: Schedule.Schedule<unknown> } = {},
): Effect.Effect<Connection, Journal.StepError, Scope.Scope> =>
  Effect.gen(function* () {
    const wires = Object.entries(routes as { readonly [tag: string]: string });
    const known = new Set((from.program as Program.Any).events.map(Program.tagOf));
    const today = new Map(Object.entries((from.program as Program.Any).renamedEvents));
    const before = (name: string, renamed: { readonly [old: string]: string }) => [name, ...Object.keys(renamed).filter((old) => renamed[old] === name)];
    const names = (tag: string, input: string) =>
      before(tag, from.program.renamedEvents).flatMap((event) => before(input, to.program.renamedInputs).map((each) => [event, each] as const));
    let passed = 0;
    yield* from.journal.refresh;
    const born = from.journal.born();
    if (born !== undefined) {
      // A wire that ran under an event name that is gone would start over, or leave events behind, and nobody would see.
      for (const event of yield* to.heardOf({ process: from.id, born }))
        if (!known.has(event) && !today.has(event) && !from.program.retired.includes(event))
          return yield* new Journal.Refused({ journal: from.id, name: event, reason: "unknown", message: `"${to.id}" has heard the event "${event}" of "${from.id}", and "${from.program.name}" has none of that name today. Was it renamed? Say \`renamedEvents: { "${event}": "<its new name>" }\` on the program. Is it gone on purpose? List it there as \`retired\`.` });
      const places = yield* Effect.forEach(wires, ([tag, input]) => to.heard({ process: from.id, born, wires: names(tag, input) }));
      passed = Math.min(...places.map((place) => (place === undefined ? 0 : place.seq - 1)));
    }
    let kept = passed;
    const what = `the connection from "${from.id}" to "${to.id}"`;
    yield* from.journal.follow(passed).pipe(
      Stream.runForEach((record) =>
        Effect.gen(function* () {
          const events = (record.note as { readonly events?: ReadonlyArray<Schema.Json> } | undefined)?.events ?? [];
          if (from.journal.born() === undefined) yield* from.journal.refresh;
          for (const [index, stored] of events.entries()) {
            const old = (stored as { readonly _tag: string })._tag;
            const tag = today.get(old) ?? old;
            const input = wires.find(([each]) => each === tag)?.[1];
            if (input === undefined) {
              if (!known.has(tag)) yield* Effect.logError(`${what} did not hand over "${tag}": "${from.program.name}" has no such event today. Was it renamed? Say so in \`renamedEvents\``);
              continue;
            }
            const event = { ...(stored as object), _tag: tag } as Schema.Json;
            const origin = { process: from.id, born: from.journal.born()!, wires: names(tag, input), seq: record.seq, index };
            const outcome = yield* to.deliver(input, event, origin).pipe(
              Effect.catchCause((cause) => Effect.fail(cause)),
              Effect.tapError((cause) => Effect.logError(`${what} could not hand over "${tag}". It is tried again`, cause)),
              Effect.retry(options.retry ?? patience),
              Effect.orDie,
            );
            if (outcome === "refused") yield* Effect.logWarning(`"${to.id}" refused "${tag}" of "${from.id}", step ${record.seq}. The reason is in its journal`);
          }
          passed = record.seq;
          // A wire that seldom has news would make each start read the sender from far back. So the place is kept now and then.
          if (passed - kept >= 1000) {
            const origin = { process: from.id, born: from.journal.born()!, seq: passed, index: events.length };
            yield* Effect.retry(to.passed(wires.map(([tag, input]) => ({ ...origin, wires: names(tag, input) }))), options.retry ?? patience).pipe(Effect.orDie);
            kept = passed;
          }
        }),
      ),
      Effect.catchCause((cause) => Effect.fail(cause)),
      Effect.tapError((cause) => Effect.logError(`${what} could not read. It starts again`, cause)),
      Effect.retry(options.retry ?? patience),
      Effect.forkScoped,
    );
    return { behind: Effect.map(from.journal.refresh, () => Math.max(0, from.journal.head() - passed)) };
  });
