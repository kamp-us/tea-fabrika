import { createHash } from "node:crypto";

import { BadRow, type Ledger, StorageFailed } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";

type Store = Ledger["Service"];
/** A project service saves its restart waits. A flow keeps a plain policy. */
export type Kind = "service" | "flow";
export interface Crash {
  readonly kind: Kind;
  readonly waits: readonly number[];
  /** How many runs of the step die. `seen.die` makes one more die. */
  readonly dies: number;
}

/** A real supervised job whose step really dies, and a healthy job beside it. */
export function crashing({ kind, waits, dies }: Crash, decided: Effect.Effect<boolean>) {
  const seen = { runs: 0, die: false, after: 0, at: [] as number[], crashed: Effect.void };
  const worker = Program.supervise(
    Program.make("svc").pipe(
      Program.inputs(Schema.String, function* () {
        seen.runs++;
        seen.at.push(yield* Effect.clockWith((clock) => clock.currentTimeMillis));
        if (yield* decided) seen.after++;
        if (seen.runs > dies && !seen.die) return;
        seen.die = false;
        yield* seen.crashed;
        return yield* Effect.die(new Error("boom"));
      }),
    ),
    { restart: ProcessLedger.restartAfter(waits) },
  );
  const other = Program.make("other").pipe(Program.inputs(Schema.String, () => Effect.void));
  const v = version(1);
  return {
    seen,
    other,
    worker,
    versions: new Map<Program.Any, string>([[worker, v]]),
    child: {
      name: Process.Name.make("svc"),
      program: worker,
      version: v,
      role: kind === "service" ? ("root" as const) : ("flow" as const),
    },
  };
}

type Around = <A, E>(
  work: Effect.Effect<A, E>,
  stream?: string,
  type?: string,
) => Effect.Effect<A, E>;
/** Every Ledger call of the runner passes `around`. `lost` drops the consumer's wake. `spoil` breaks a
 * transaction at one read or append: by a wrong body, a row that is no JSON, or an outage. */
export const watched = (
  ledger: Store,
  around: Around,
  lost = false,
  spoil: (stream: string, type?: string) => "body" | "row" | "outage" | undefined = () => undefined,
): Store => ({
  ...ledger,
  append: (stream, id, entry, options) =>
    around(ledger.append(stream, id, entry, options), stream, entry.type),
  transaction: (step) =>
    around(
      Effect.suspend(() => {
        let bad: ReturnType<typeof spoil>;
        return ledger
          .transaction((tx) =>
            step({
              ...tx,
              append: (stream, id, entry) => {
                bad ??= spoil(stream, entry.type);
                if (bad) throw new Error("broken record");
                return tx.append(stream, id, entry);
              },
              read: (stream, ...rest) => {
                bad ??= spoil(stream);
                if (bad) throw new Error("broken record");
                return tx.read(stream, ...rest);
              },
            }),
          )
          .pipe(
            Effect.catchDefect((cause): Effect.Effect<never, BadRow | StorageFailed> =>
              bad === "row"
                ? Effect.fail(new BadRow({ cause: Redacted.make(cause) }))
                : bad === "outage"
                  ? Effect.fail(new StorageFailed({ cause: Redacted.make(cause) }))
                  : Effect.die(cause),
            ),
          );
      }),
    ),
  read: (stream, after, options) =>
    Stream.unwrap(
      Effect.map(around(Stream.runCollect(ledger.read(stream, after, options)), stream), (rows) =>
        Stream.fromIterable(rows),
      ),
    ),
  wait: (stream, after) =>
    lost && stream === "os/endings" ? Effect.never : ledger.wait(stream, after),
});

// A send hashes its content on Node's thread pool, and no number of yields waits for a thread. The
// same hash made in place leaves all work of these laws to the yields, on a busy machine too.
// The product keeps the pool, and so do the SQLite laws, which wait for each result itself.
export const hashInPlace = () =>
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    const name = typeof algorithm === "string" ? algorithm : algorithm.name;
    return new Uint8Array(createHash(name.replace("-", "")).update(bytes).digest()).buffer;
  });
// With `hashInPlace` a send runs its step within 2 yields, so 100 are enough to see that nothing more happens.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });
/** Let the runner work and the clock pass, with no reopen, until the name is free. */
export const ends = Effect.fnUntraced(function* (ledger: Store, name: string) {
  for (let i = 0; i < 30; i++) {
    yield* settle;
    const rows = yield* read(ledger, "processes/" + name);
    if (rows.at(-1)?.type === "released") return rows;
    yield* TestClock.adjust("2 seconds");
  }
  return yield* read(ledger, "processes/" + name);
});
/** The lives of one job that the Ledger admitted before its final decision. */
export const admitted = Effect.fnUntraced(function* (ledger: Store, job: string) {
  const decision = (yield* read(ledger, "os/endings")).find((row) => row.id === job)!;
  return (yield* read(ledger, "os/lives")).filter(
    (row) =>
      row.position < decision.position &&
      Schema.is(Schema.Struct({ job: Schema.Struct({ id: Schema.Literal(job) }) }))(row.body),
  );
});
