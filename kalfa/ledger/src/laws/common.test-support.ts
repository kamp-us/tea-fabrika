// What every group of laws shares: the subjects a runner gives, the options, and the small helpers more than one group uses.
import type { Runs } from "@kalfa/quality/vitest";
import type { Layer } from "effect";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import type { Entry } from "../Entry.ts";
import {
  asRevision,
  inStream,
  settingsWithLimit,
  type Setting,
  type Sample,
  take,
  unclocked,
  type Json,
  type Held,
} from "../Ledger.test-support.ts";
import type { Ledger, RemoteLedger } from "../Ledger.ts";

/** A kind of Ledger, as the laws reach it: a provider that gives the Ledger gives the RemoteLedger too, as the same ledger. */
export interface Subject<E> {
  /** A new, empty ledger with these settings, under both keys: one for each run of each law. */
  readonly ledger: (settings: Setting) => Layer.Layer<Ledger | RemoteLedger, E>;
}

/** A kind of Ledger as a client over a connection reaches it: the RemoteLedger alone. Every `Subject` is one. */
export interface RemoteSubject<E> {
  /** A new, empty ledger with these settings: one for each run of each law. */
  readonly ledger: (settings: Setting) => Layer.Layer<RemoteLedger, E>;
}

export interface SuiteOptions {
  /** How many drawn textures each law checks: `fast` on a pull request and the merge queue, `full` on main's scheduled run. */
  readonly runs: Runs;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

/** The limit a law that is not about the limit runs under: the default of the settings. */
export const ROOMY = 2_000_000;

/** The entry a law that is not about the entry sends. */
export const PLAIN = { type: "T", body: {} } as const;

/** The first entry the first stream holds when a law needs the stream to hold something. */
export const OTHER = "ci/results";

export const REQUESTS = "ci/requests";

/** A moved clock, as `play` takes it. */
export const clock = (at: number) => TestClock.setTime(at);

/** The revisions of a read, as a list of numbers a failure prints. */
export const revisionList = (
  entries: ReadonlyArray<{ readonly revision: number }>,
): ReadonlyArray<number> => entries.map((entry) => entry.revision);

/** What a stream holds after `after`, among the types given (every type when none is). */
export const wanted = (
  held: ReadonlyArray<Held>,
  stream: string,
  after: number,
  types: ReadonlyArray<string> | undefined,
): ReadonlyArray<Held> =>
  inStream(held, stream).filter(
    (entry) => entry.revision > after && (types === undefined || types.includes(entry.type)),
  );

/**
 * The classes whose entry a read gave other than it must be, by the JSON text of each. Only the class is printed: a body 2,000 levels deep is
 * more than the assertion's own printer can hold.
 */
export const differing = (
  entries: ReadonlyArray<Entry>,
  expected: ReadonlyArray<Held>,
  classes: ReadonlyArray<Sample<Json>>,
): ReadonlyArray<string> =>
  expected.flatMap((held, at) => {
    const entry = entries[at];

    return entry !== undefined && JSON.stringify(unclocked(entry)) === JSON.stringify(held)
      ? []
      : [classes[at]?.id ?? `entry ${at}`];
  });

/** The ledger a law runs on: new, with these settings, for the law's whole body. */
export const onFresh =
  <E>(subject: Subject<E>) =>
  <A, E2>(body: Effect.Effect<A, E2, Ledger | RemoteLedger>, bytes: number = ROOMY) =>
    Effect.provide(body, subject.ledger(settingsWithLimit(bytes)));

/** The same for a law that needs the RemoteLedger alone. */
export const onFreshRemote =
  <E>(subject: RemoteSubject<E>) =>
  <A, E2>(body: Effect.Effect<A, E2, RemoteLedger>, bytes: number = ROOMY) =>
    Effect.provide(body, subject.ledger(settingsWithLimit(bytes)));

/** The revisions 1 to `count`, oldest first: what a stream of `count` entries reads after 0. */
export const upTo = (count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, at) => at + 1);

/** The two handles of one build, by the index the handle law draws. */
export const HANDLE_NAMES = ["Ledger", "RemoteLedger"] as const;

/** Every entry a ledger holds, by the streams a run wrote to, as reads give them. */
export const everything = (ledger: RemoteLedger["Service"], streams: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const entries = yield* Effect.forEach(
      streams,
      (stream) => take(ledger, stream, asRevision(0)),
      { concurrency: 1 },
    );

    return entries.flat();
  });
