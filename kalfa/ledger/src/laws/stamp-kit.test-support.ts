// What the stamp laws share (ticket 2084): the wrapped and bare ledgers of a subject, the twins, and the textures they draw.
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Stream,
} from "effect";

import type { Entry, NewEntry } from "../Entry.ts";
import type * as Errors from "../Errors.ts";
import {
  abandonTexture,
  heldBefore,
  type Log,
  modelAppend,
  stepTexture,
  twinTexture,
  walk,
  asRevision,
  changeTexture,
  settingsWithLimit,
  reachable,
  secretTexture,
  type Service,
  send,
  contextTexture,
  Left,
  played,
  Right,
  type Script,
  scripted,
  stampedTexture,
  traceTexture,
} from "../Ledger.test-support.ts";
import { Ledger, RemoteLedger, type Step } from "../Ledger.ts";
import { appendRaw, type Remote } from "../Wait.test-support.ts";
import { type Subject, ROOMY, clock, everything } from "./common.test-support.ts";

/** The ledger `inner` with each entry it is handed, plain or inside a transaction, replaced by what `each` makes of it. */
const handing = (inner: Service, each: (entry: NewEntry) => NewEntry): Service =>
  Ledger.of({
    append: (stream, id, entry, options) =>
      Effect.suspend(() => inner.append(stream, id, each(entry), options)),
    read: inner.read,
    wait: inner.wait,
    follow: inner.follow,
    streams: inner.streams,
    transaction: <A>(step: Step<A>) =>
      inner.transaction<A>((tx) =>
        step({
          read: tx.read,
          get: tx.get,
          head: tx.head,
          append: (stream, id, entry) => tx.append(stream, id, each(entry)),
        }),
      ),
  });

/** A ledger over the one below that keeps, in order, each entry it is handed: under a wrap, what the stamps made. */
const spying = (handed: Array<NewEntry>): Layer.Layer<Ledger, never, Ledger> =>
  Layer.effect(
    Ledger,
    Effect.map(Effect.service(Ledger), (inner) =>
      handing(inner, (entry) => {
        handed.push(entry);

        return entry;
      }),
    ),
  );

/** A ledger over the one below that sends, in order, the entries a spy kept in place of the ones it is handed: the unwrapped twin, sent what the stamps made. */
const replaying = (handed: ReadonlyArray<NewEntry>): Layer.Layer<Ledger, never, Ledger> =>
  Layer.effect(
    Ledger,
    Effect.map(Effect.service(Ledger), (inner) => {
      const next = { at: 0 };

      return handing(inner, () => {
        next.at += 1;

        return Arr.getUnsafe(handed, next.at - 1);
      });
    }),
  );

/** `Left` and `Right` as two scripts say, each counting what it did. */
export const leftRight = (left: Script, right: Script) => {
  const seen = { left: played(), right: played() };

  return {
    seen,
    layer: Layer.merge(scripted(Left, left, seen.left), scripted(Right, right, seen.right)),
  };
};

/** What one run of a program answered, as text, and the log it left on the streams it names. */
interface Ran {
  readonly answers: ReadonlyArray<unknown>;
  readonly log: ReadonlyArray<Entry>;
}

/** The kinds of answer a run gave that died. */
export const died = (answers: ReadonlyArray<unknown>): ReadonlyArray<number> =>
  answers.flatMap((answer, at) => (answer === "defect" ? [at] : []));

/** The calls of (b) whose secret ends a run of (y): `Left` holds the secret, `Right` has nothing to say. */
export const secretScripts = (secret: string) =>
  leftRight({ kind: "json", value: secret }, { kind: "none" });

/** Every text an answer shows: a failure's causes and its error's own properties, or a success's value. */
export const answerTexts = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> => {
  if (Exit.isFailure(exit)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

    return [
      Cause.pretty(exit.cause),
      ...Cause.prettyErrors(exit.cause).map((each) => `${each.message}\n${each.stack ?? ""}`),
      String(error),
      JSON.stringify(error) ?? "",
      Inspectable.toStringUnknown(error),
      ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
    ];
  }

  return [
    String(exit.value),
    JSON.stringify(exit.value) ?? "",
    Inspectable.toStringUnknown(exit.value),
    ...(Predicate.isObject(exit.value) ? reachable(exit.value) : []),
  ];
};

/** What the twin laws draw once: the appends of (a), the histories, shapes and sizes of (e) and (f), and the steps of (g). */
export const stampTwinTexture = Arbitrary.all({
  stamped: stampedTexture,
  twin: twinTexture,
  step: stepTexture,
  change: changeTexture,
});

/** What the span law draws once: the appends of (a), the spans of (d), the steps of (g), and a secret for (y). */
export const stampSpanTexture = Arbitrary.all({
  stamped: stampedTexture,
  trace: traceTexture,
  step: stepTexture,
  secret: secretTexture,
});

/** What the read-once law draws once: the appends of (a), the steps of (g) and their abandoned ones, and the callers of (c). */
export const readOnceTexture = Arbitrary.all({
  stamped: stampedTexture,
  step: stepTexture,
  abandon: abandonTexture,
  context: contextTexture,
});

/** Three transactions of 2083's steps over a log held before, as T2 runs them, each answering what its walk saw. `afterRound` runs after each one. */
export const walkedSteps = (
  ledger: Service,
  texture: Drawn<typeof stepTexture>,
  afterRound: (round: number) => Effect.Effect<void, Errors.EmptyTypes | Errors.Failure> = () =>
    Effect.void,
) =>
  Effect.gen(function* () {
    const log: Log = [];
    const base = 1_000_000;

    yield* clock(base);

    for (const each of heldBefore(texture, true)) {
      modelAppend(log, base, each.stream, each.id, each);
      yield* send(ledger, each.stream, each.id, { type: each.type, body: each.body });
    }

    const answers: Array<unknown> = [];

    for (const round of [0, 1, 2]) {
      const inStep = new Set<string>();

      answers.push(
        yield* ledger.transaction((tx) =>
          walk(tx, log, base, texture, round, inStep).seen.map((each) => each.got),
        ),
      );
      yield* afterRound(round);
    }

    return answers;
  });

/** The streams a run of (a) wrote to, each once. */
export const stampedStreams = (
  moves: ReadonlyArray<{ readonly stream: string }>,
): ReadonlyArray<string> => [...new Set(moves.map((move) => move.stream))];

/** What one value of `Arbitrary.all` draws. */
export type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** The ways the stamp laws reach a subject's ledger, wrapped and bare. */
export const stampKit = <E>(subject: Subject<E>) => {
  /** The subject's ledger under `outer`, with the stamps' layers, and a spy under the wrap that keeps what the stamps made. */
  const wrapped = <X>(
    outer: Layer.Layer<Ledger, never, Ledger | X>,
    stampsLayer: Layer.Layer<X>,
    bytes: number = ROOMY,
    handed: Array<NewEntry> = [],
  ): Layer.Layer<Ledger, E> =>
    outer.pipe(
      Layer.provide(
        Layer.merge(
          spying(handed).pipe(Layer.provide(subject.ledger(settingsWithLimit(bytes)))),
          stampsLayer,
        ),
      ),
    );

  /** The subject's own ledger, unwrapped. */
  const bare = (bytes: number = ROOMY): Layer.Layer<Ledger, E> =>
    subject.ledger(settingsWithLimit(bytes));

  /** The subject's ledger as a stub over a connection gives it: the RemoteLedger alone. */
  const remoteOnly = (bytes: number = ROOMY): Layer.Layer<RemoteLedger, E> =>
    Layer.effect(RemoteLedger, Effect.service(RemoteLedger)).pipe(
      Layer.provide(subject.ledger(settingsWithLimit(bytes))),
    );

  /**
   * The three ways a writer reaches a stamped ledger: the Ledger and the RemoteLedger of `wrap` over the subject, and `wrapRemote` over the RemoteLedger alone.
   * Each runs `program` on a new ledger with the stamps' layer `stampsLayer()` makes for it.
   */
  const throughEach = <X, A, E2>(
    program: (ledger: Remote, way: string) => Effect.Effect<A, E2, never>,
    tags: () => {
      readonly wrap: Layer.Layer<Ledger | RemoteLedger, never, Ledger | X>;
      readonly wrapRemote: Layer.Layer<RemoteLedger, never, RemoteLedger | X>;
    },
    stampsLayer: () => Layer.Layer<X>,
  ) =>
    Effect.gen(function* () {
      const viaLedger = Effect.flatMap(Effect.service(Ledger), (ledger) =>
        program(ledger, "wrap, through the Ledger"),
      );
      const viaRemote = (way: string) =>
        Effect.flatMap(Effect.service(RemoteLedger), (ledger) => program(ledger, way));

      yield* viaLedger.pipe(
        Effect.provide(tags().wrap.pipe(Layer.provide(Layer.merge(bare(), stampsLayer())))),
      );
      yield* viaRemote("wrap, through the RemoteLedger").pipe(
        Effect.provide(tags().wrap.pipe(Layer.provide(Layer.merge(bare(), stampsLayer())))),
      );
      yield* viaRemote("wrapRemote over the RemoteLedger alone").pipe(
        Effect.provide(
          tags().wrapRemote.pipe(Layer.provide(Layer.merge(remoteOnly(), stampsLayer()))),
        ),
      );
    });

  /**
   * One move of a run sent to a stamped ledger: every other one with `expectedRevision` the head of its stream, as `heads` counts it, so the stamps meet an
   * append with options as well as one without.
   */
  const sendMove = (
    ledger: Remote,
    move: { readonly stream: string; readonly id: string; readonly entry: unknown },
    at: number,
    heads: Map<string, number>,
  ) =>
    Effect.gen(function* () {
      const head = heads.get(move.stream) ?? 0;
      const options = at % 2 === 1 ? { expectedRevision: head } : undefined;

      yield* appendRaw(ledger, { stream: move.stream, id: move.id, entry: move.entry, options });
      heads.set(move.stream, head + 1);
    });

  /** Every entry a ledger holds, by the streams a run wrote to, as reads of the RemoteLedger give them. */
  const everythingOf = (ledger: Remote, streams: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(streams, (stream) => Stream.runCollect(ledger.read(stream, asRevision(0))), {
        concurrency: 1,
      }),
      (lists) => lists.flat(),
    );

  /** The unwrapped twin: the subject's ledger sent the entries a spy kept, in order. */
  const twin = (handed: ReadonlyArray<NewEntry>, bytes: number = ROOMY): Layer.Layer<Ledger, E> =>
    replaying(handed).pipe(Layer.provide(bare(bytes)));

  /** One program run on the wrapped ledger and on its twin: what each answered and the log each left. */
  const twins = <X>(
    program: (ledger: Service) => Effect.Effect<ReadonlyArray<unknown>, never>,
    streams: ReadonlyArray<string>,
    outer: Layer.Layer<Ledger, never, Ledger | X>,
    stampsLayer: Layer.Layer<X>,
    bytes: number = ROOMY,
  ) =>
    Effect.gen(function* () {
      const handed: Array<NewEntry> = [];

      const runOn = (layer: Layer.Layer<Ledger, E>) =>
        Effect.gen(function* () {
          const ledger = yield* Ledger;
          const answers = yield* program(ledger);

          return { answers, log: yield* everything(ledger, streams) };
        }).pipe(Effect.provide(layer));

      const stamped: Ran = yield* runOn(wrapped(outer, stampsLayer, bytes, handed));
      const unwrapped: Ran = yield* runOn(twin(handed, bytes));

      return { stamped, unwrapped };
    });

  return { wrapped, bare, remoteOnly, throughEach, sendMove, everythingOf, twin, twins };
};
