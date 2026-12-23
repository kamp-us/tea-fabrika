import { deliveryIdOf, owed, StoreRefusedError } from "@demlik/tea";
import { Cmd, run, type StoreFailed } from "@demlik/tea/effect";
import {
  Cause,
  Clock,
  Effect,
  ErrorReporter,
  Exit,
  FiberHandle,
  Option,
  Schema,
  Stream,
  type Tracer,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Journal, type Opened } from "../Journal.ts";
import type { HasInit } from "../Program.ts";
import { DeliveryId, type Metadata, Step } from "../Step.ts";
import { answersOnce } from "./declaration.ts";
import { prepare, definitionsOf, failureOf, replyOf } from "./deferred.ts";
import { type Encoded, isDelivery, isEncoded, mint } from "./delivery.ts";
import { type Feed, feedOf } from "./feed.ts";
import { Guard, isDenied, refusable } from "./guard.ts";
import { lifeOn, storeFor, timerOrigin } from "./journal.ts";
import {
  type Part,
  type Model,
  type Input,
  Handoff,
  Ignored,
  arrival,
  cursorOf,
  dropped,
  type Ended,
  Fired,
  logged,
  machine,
  type Requested,
} from "./machine.ts";
import { type Args, given, messagesOf, type Parts } from "./parts.ts";
import { refusalIn } from "./refused.ts";
import { Pid, refusedEnd } from "./schemas.ts";
import { type Hooks, rawHooks, type Self, SelfKey } from "./self.ts";
import type { Replacement } from "./serviceChange.ts";
import {
  bufferContext,
  isTyped,
  type Message,
  Names,
  runStep,
  StepBuffer,
  type StepDelivery,
  StepFailed,
} from "./step.ts";
import { due, earliest, type Link, type Timer, timeoutOf } from "./timers.ts";
import { Uses } from "./tool.ts";

/**
 * Inside the package only: an output, and the delivery id of the step it follows. The public stream gives the value alone; the code that writes
 * what a process showed reads the id, to say which message it answers.
 */
interface Shown<A = unknown> {
  readonly _tag: "shown";
  readonly answers: DeliveryId;
  readonly value: A;
}

/**
 * Inside the package only: a step that failed typed, its delivery id and its whole `Cause`. It sits on the same stream as `Shown`, in order, so
 * one writer can record both; Effect's `ErrorReporter.make` hears one error object once, so a reporter cannot be that writer.
 */
interface Refused {
  readonly _tag: "refused";
  readonly answers: DeliveryId;
  readonly cause: Cause.Cause<unknown>;
}

/** What the package's own run gives for each step that did not die. */
export type Labelled<A = unknown> = Shown<A> | Refused;

/** The errors a program's init can fail with: none when it has no init. */
export type InitError<I> = I extends HasInit<infer E> ? E : never;

/** A value of the input stream as it arrives: its body, and the id and metadata it came with, not yet checked. */
interface Arrived {
  readonly message: Message;
  readonly id: unknown;
  readonly metadata: unknown;
}

/**
 * A new pid, for one life: a random UUID, so no two lives share one. It reads the platform's crypto, not the `WebCrypto` reference, so a life's
 * pid never takes the random bytes a delivery id is made from, and a law that swaps those bytes in sees each one become a delivery id.
 */
export const mintPid: Effect.Effect<Pid> = Effect.sync(() => Pid.make(SecureRandom.uuidV4Unsafe()));

/** What one life is told: the process it is, what to do once it is ready for its first message, and the span its run span links to. */
interface LifeOf {
  readonly checkOwner?: boolean;
  readonly replace?: (next: Replacement) => void;
  readonly spentRetry?: () => boolean;
  readonly self: Self;
  readonly ready: Effect.Effect<void>;
  readonly entered?: Hooks["entered"];
  /** Only a hosted replacement needs to reconstruct this step's output after confirmation. */
  readonly replay?: {
    readonly id: DeliveryId;
    readonly tag: (cause: Cause.Cause<unknown>) => string;
  };
  readonly refusal?: (cause: Cause.Cause<unknown>) => string;
  readonly died?: (delivery: DeliveryId, cause: Cause.Cause<unknown>) => void;
  readonly broke?: Hooks["broke"] | undefined;
  readonly resume?: ((revision: number) => void) | undefined;
  readonly link: Tracer.AnySpan | undefined;
}

/**
 * What a value of the input stream is when it arrives: a delivery's message, id and metadata, or a plain message with a new id and no metadata.
 * A delivery with no id gets a new one too. The machine's `arrival` checks what came.
 */
const arrive = (value: unknown): Effect.Effect<Arrived> => {
  if (!isDelivery(value)) {
    return Effect.map(mint, (id) => ({ message: value, id, metadata: {} }));
  }

  const { message, id, metadata } = value;

  return id === undefined
    ? Effect.map(mint, (made) => ({ message, id: made, metadata }))
    : Effect.succeed({ message, id, metadata });
};

/**
 * What a step that died does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a defect
 * too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so the stream's error stays the input's
 * alone; else the step interrupted itself, which no type expects, so it is a defect too. A typed error alone never reaches here: its step
 * reports it and goes on.
 */
const classify = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<never> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  return Effect.die(new Error(`program ${program}: a step interrupted itself`, { cause }));
};

/**
 * What a failed init does to its process: the start stops, and the stream ends, with nothing reported, since nothing goes on to hear it. A
 * defect anywhere ends it as a defect, each typed error beside it turned into one too (`Effect.orDie`), as for a step; else its typed
 * errors fail the stream, in order, and an interrupt beside them is dropped, as a step's is; else init interrupted itself, which no type
 * expects, so it is a defect.
 */
const stopStart = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<never, unknown> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  if (Cause.hasFails(cause)) {
    return Effect.failCause(Cause.fromReasons(cause.reasons.filter(Cause.isFailReason)));
  }

  return Effect.die(new Error(`program ${program}: init interrupted itself`, { cause }));
};

/**
 * What a failed store call ends the life with: what the journal threw, not the engine's wrapper around it. A load that threw is under the refusal
 * that says the state could not be restored; a refusal with nothing under it, saved bytes the log could not read, is itself the defect.
 */
const storeDefect = (failure: StoreFailed): Effect.Effect<never> => {
  const cause = failure.cause;

  return Effect.die(
    cause instanceof StoreRefusedError && cause.cause !== undefined ? cause.cause : cause,
  );
};

export interface Start {
  readonly args: Args;
  readonly hasArgs: boolean;
  /** For a callable start, the actual arity, including an explicitly passed undefined. */
  readonly argumentCount?: number;
}

/**
 * One process of a program, as a stream: it opens its own place in the journal under its process name, pumps its input into its feed, mints
 * its one life's pid, and lives that life on the place (`runLife`). A raw run call's name is its program's.
 */
export const runProcess = (
  parts: Parts,
  options: Start,
  input: Stream.Stream<unknown, unknown, unknown>,
  hooks: Hooks = rawHooks(parts.name),
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* parts.prepare?.(options) ?? Effect.void;
      const opened = yield* Effect.flatMap(Journal, (journal) => journal.open(hooks.journal));
      hooks.opened?.(opened);
      const feed = yield* feedOf(input);
      const pid = yield* Effect.tap(mintPid, hooks.begin);

      const prepared = parts.prepare === undefined ? parts : { ...parts, prepare: undefined };
      return runLife(prepared, options, opened, feed, {
        self: { name: hooks.name, pid },
        ready: hooks.ready(pid),
        entered: hooks.entered,
        resume: hooks.resume,
        broke: hooks.broke,
        link: hooks.link,
      });
    }),
  );

/**
 * One booted life, as its driver uses it: what a step run again at boot shows, one message as one step, every due timer as one step each, and
 * what the Model says of its timers and its inbox. A driver calls one at a time.
 */
export interface Life {
  readonly idle: Effect.Effect<Model>;
  /** What a step run again at boot shows, the first time it is read: none when no step ran again. */
  readonly recovered: Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown>;
  readonly replayed: Model["replayed"];
  /** One message of the input, plain, a delivery or an encoded delivery, as one step, and what its end shows. */
  readonly handle: (value: unknown) => Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown>;
  /** Pull after recovery or an input. Each pull settles one local answer or due timer before starting another. */
  readonly waiting: () => boolean;
  readonly pending: Stream.Stream<ReadonlyArray<Labelled>, unknown, unknown>;
  /** The final delivery id from the committed answer, even after a replay. */
  readonly finished: () => DeliveryId | undefined;
  /** What the `refused` entry of that final step names, when the step was refused. */
  readonly refused: () => string | undefined;
  /** The earliest timer's point, in epoch millis, if any. */
  readonly earliest: () => Option.Option<number>;
  /** The last inbox revision the Model took: 0 when it took none. */
  readonly cursor: () => number;
  /** What the program shows of its Model as it stands, not encoded: none for a program with no outputs. */
  readonly present: Effect.Effect<Option.Option<unknown>, unknown, unknown>;
}

/**
 * Boots one life of a process on a place it opened: one machine on the place's log, which runs the init once, at the log's birth, when the
 * program has one; a failed init stops the start before the input is read, and stays unconfirmed, so the next life runs it again, and this
 * fails as `stopStart` says. A save the run failed at boot, a takeover among them, dies before the life is ready. Then it tells the life is
 * ready, and gives the `Life` its driver takes events with: each message arrives with its delivery (`arrive`), is saved in its JSON form, then
 * is one step; each due timer is one step on its `Timeout`. When a step ends well, the outputs read the new Model and emit, each with the step's
 * delivery id; a step that fails typed is reported and refused with it. A failed step folds nothing, so the next message starts from the values
 * before it, and `classify` says whether a step that died ends the process.
 *
 * A second life on the same place goes on from what the first one kept: a step confirmed before never runs again, and a step that was cut
 * off, or ended on a defect, runs again at boot, with its own delivery and `kalfa.program.recovered` on its span, and so does an init that did
 * not end well. `recovered` shows that step's end once, as any step's.
 */
export const bootLife = (
  parts: Parts,
  options: Start,
  opened: Opened,
  lived: Omit<LifeOf, "link">,
): Effect.Effect<Life, unknown, unknown> =>
  Effect.gen(function* () {
    yield* parts.prepare?.(options) ?? Effect.void;
    const guard = yield* Guard;
    const names = new Names(parts.name, parts.declaration, parts.committed !== undefined);
    const life = lifeOn(opened, lived.checkOwner);
    const extras = given(options.args, options.hasArgs);
    const definitions = definitionsOf(parts);
    const messages = messagesOf(parts);
    type Command = ReturnType<typeof Handoff>;
    const waiting = new Map<string, { cmd: Command; answerTo: number }>();
    const local: Array<{ cmd: Command; failure: Schema.Json }> = [];
    // A recovered step may finish a hand-off itself. Boot must not resend that use twice.
    const attempted = new Set<string>();

    const handoff = (cmd: Command, ctx: unknown) =>
      Effect.sync(() => {
        const answerTo = deliveryIdOf(ctx);
        if (answerTo === undefined) throw new Error("hand-off has no delivery");
        waiting.set(cmd.request.token.id, { cmd, answerTo });
        if (cmd.failure !== undefined) local.push({ cmd, failure: cmd.failure });
        return owed();
      });
    // How the last step ended: well, or with a typed error it reported, each with its delivery; or it died with this `Cause`.
    let ended:
      | { readonly _tag: "ok"; readonly delivery: StepDelivery }
      | {
          readonly _tag: "refused";
          readonly delivery: StepDelivery;
          readonly cause: Cause.Cause<unknown>;
        }
      | { readonly _tag: "died"; readonly cause: Cause.Cause<unknown> }
      | undefined;
    // The metadata object each message in flight was handed in with, by its delivery id. The log keeps a copy in its JSON form, so a step of
    // this life reads the very object it was given, and only a step run again from the log reads the copy.
    const handed = new Map<DeliveryId, Metadata>();
    let initFailure: Cause.Cause<unknown> | undefined;
    let booting = true;
    // Set when the run reports a failure of its own, a save that failed among them, and not a step's.
    let runFailed = false;
    let recovered = 0;

    /** The program's own code starts here. All that ran before it was the process's own. */
    const entering = <A, E, R>(code: () => Effect.Effect<A, E, R>) =>
      Effect.andThen(lived.entered ?? Effect.void, Effect.suspend(code));

    /** The tool that carries out a saved request, with its parameters read. It sends nothing yet. */
    const doerOf = (request: Requested) => {
      const tool = definitions.get(request.tool)?.tool;
      return tool === undefined || request.token.tool !== tool.name
        ? Effect.die(new Error("missing deferred tool " + request.tool))
        : prepare(parts.name, tool, request);
    };

    /**
     * A step that runs again can take long, and no open waits for it. So each request that is still owed after it is checked before it: those of
     * the steps before, and those this step had handed off itself. Boot holds them all already, so this reads nothing.
     */
    const checkRequests = (uses: Uses) => {
      const own = uses.saved.filter(
        (one): one is Requested =>
          one._tag === "requested" &&
          uses.saved.some((other) => other._tag === "returned" && other.use === one.use),
      );
      const owedBefore = Array.from(waiting.values(), ({ cmd }) => cmd.request);
      return Effect.forEach([...owedBefore, ...own], doerOf, { discard: true });
    };

    const keep = (cause: Cause.Cause<unknown>) => {
      ended ??= { _tag: "died", cause };
    };

    /**
     * A step's tool uses: answers are kept on the log through the cell's `Cmd.answers`, and a step run again at boot gets the answers its
     * earlier runs kept, read from the place's committed Model: boot folds every kept answer before it runs a step again. A new step has
     * none, so it reads nothing. Every run is logged, so a cell with no `Cmd.answers` is a defect.
     */
    const usesFor = (id: DeliveryId, ctx: unknown): Effect.Effect<Uses> => {
      const answers = Cmd.answers<Part>(ctx);

      if (answers === undefined) {
        return Effect.die(
          new Error(`program ${parts.name}: step ${id} cannot keep a tool's answer`),
        );
      }

      const saved = booting
        ? Effect.flatMap(
            Effect.promise(() => storeFor(opened).load()),
            (raw) => {
              const read = logged.state.safeParse(raw);

              return read.success
                ? Effect.succeed<ReadonlyArray<Part>>(read.data.answers[id] ?? [])
                : Effect.die(
                    new Error(
                      `program ${parts.name}: the saved Model does not fit, so step ${id} has no answers`,
                    ),
                  );
            },
          )
        : Effect.succeed<ReadonlyArray<Part>>([]);

      return Effect.map(
        saved,
        (found) =>
          new Uses(parts.name, id, found, definitions, (answer, part) => {
            if (booting && answer._tag === "requested") attempted.add(answer.token.id);
            return answers.save(answer, part);
          }),
      );
    };

    /**
     * One step, as the engine runs it, with the delivery its message arrived with. A typed error is reported to the app's `ErrorReporter`
     * here, with the step's delivery as `Program.Step` in the reporting fiber's context, before it is answered as `dropped`, so the log
     * confirms the step only once someone heard why it failed: a stop between the two reports it again in the next life, never not at all.
     * Any other failure dies with `StepFailed`, which holds the `Cause` whole, so the step stays unconfirmed.
     */
    const step = (
      cmd: {
        readonly message: Schema.Json;
        readonly id: DeliveryId;
        readonly metadata: Metadata;
        readonly source?: Metadata;
        readonly states: Readonly<Record<string, Schema.Json>>;
        readonly link?: Link;
        readonly request?: Link;
      },
      ctx: unknown,
    ) => {
      const body = parts.step;
      const delivery: StepDelivery = { id: cmd.id, metadata: handed.get(cmd.id) ?? cmd.metadata };

      if (body === undefined) {
        ended ??= { _tag: "ok", delivery };

        return Effect.succeed({ writes: {} });
      }

      if (booting) {
        recovered += 1;
      }

      const again = booting;
      const replay = again && lived.replay?.id === delivery.id ? lived.replay : undefined;

      return usesFor(cmd.id, ctx).pipe(
        Effect.tap((uses) => (again && lived.resume ? checkRequests(uses) : Effect.void)),
        Effect.flatMap((uses) =>
          runStep(
            names,
            (message, given) => entering(() => body(message, given)),
            extras,
            {
              message: cmd.message,
              states: cmd.states,
              delivery,
              uses,
              self: cmd.source ? { ...lived.self, source: cmd.source } : lived.self,
            },
            messages.read,
            { span: "program.step", recovered: again, link: cmd.link, request: cmd.request },
          ),
        ),
        Effect.flatMap(
          (exit): Effect.Effect<Ended, typeof dropped & { readonly refusal?: string }> => {
            if (Exit.isSuccess(exit)) {
              ended ??= { _tag: "ok", delivery };

              return Effect.succeed(
                replay ? { ...exit.value, replayed: true as const } : exit.value,
              );
            }

            if (isTyped(exit.cause)) {
              ended ??= { _tag: "refused", delivery, cause: exit.cause };

              const heard = ErrorReporter.report(exit.cause).pipe(
                Effect.provideService(Step, delivery),
              );
              // `Program.ask` asks for this ending, in a program that has one answer to give. The end and the reason are one record, and none
              // of the step's writes, timers or events is in it. Any other typed error leaves the process open.
              const refusal = refusalIn(exit.cause);
              if (Option.isSome(refusal) && !names.flow && answersOnce(parts.declaration))
                return Effect.as(heard, {
                  writes: {},
                  finish: true as const,
                  events: [refusedEnd],
                  refused: refusal.value,
                  ...(replay ? { replayed: true as const } : {}),
                });

              const tag = replay?.tag ?? lived.refusal;
              return heard.pipe(
                Effect.andThen(
                  Effect.fail(tag ? { ...dropped, refusal: tag(exit.cause) } : dropped),
                ),
              );
            }

            lived.died?.(delivery.id, exit.cause);
            lived.broke?.(exit.cause);
            return Effect.die(new StepFailed({ cause: exit.cause }));
          },
        ),
      );
    };

    /**
     * The init, as the engine runs it: any failure dies, so the init stays unconfirmed, and its `Cause` is kept to stop the start. An init run
     * on a log that held records is one a past life left unconfirmed, so its span says recovered.
     */
    const init = () => {
      const body = parts.init;

      if (body === undefined) {
        return Effect.succeed({ writes: {} });
      }

      return runStep(
        names,
        (_message, handed) => entering(() => body(handed)),
        extras,
        { message: null, states: {}, delivery: undefined, uses: undefined, self: undefined },
        Effect.succeed,
        { span: "program.init", recovered: life.found() },
      ).pipe(
        Effect.flatMap((exit) => {
          if (Exit.isSuccess(exit)) {
            return Effect.succeed(exit.value);
          }

          initFailure ??= exit.cause;
          lived.broke?.(exit.cause);

          return Effect.die(new StepFailed({ cause: exit.cause }));
        }),
      );
    };

    const booted = yield* run(machine, {
      store: life.store,
      ctx: { hasInit: parts.init !== undefined },
      // A report is kept, never rethrown: a library must not end the host's process. The run reads it once after boot, for the init or a
      // step run again, and the loop below once after each step.
      onError: (error) => {
        if (Schema.is(StepFailed)(error) && Cause.isCause(error.cause)) {
          keep(error.cause);
        } else {
          // The run's own failure, a save that failed after its step ended among them: the step's end was not kept, so it ends the life.
          ended = { _tag: "died", cause: Cause.die(error) };
          runFailed = true;
        }
      },
      interpret: { step, init, handoff },
    });

    const live = yield* booted.ready.pipe(
      Effect.catchTag("StoreFailed", storeDefect),
      Effect.orDie,
    );

    booting = false;

    // Boot runs its work before `ready` succeeds, so a failed init is already kept here.
    if (initFailure !== undefined) {
      return yield* stopStart(parts.name, initFailure);
    }

    // A good init's answer, or a step run again at boot, is folded once the run is quiet, before the first message: the life is ready. A save
    // the run failed at boot, a takeover among them, ends the life before it is ready, so no pid is handed out.
    yield* live.idle();

    const bootEnd = ended;

    if (bootEnd?._tag === "died" && runFailed) {
      return yield* classify(parts.name, bootEnd.cause);
    }

    /** What the program shows of the Model as it stands: none for a program with no outputs. */
    const present = Effect.suspend((): Effect.Effect<Option.Option<unknown>, unknown, unknown> => {
      const output = parts.output;

      if (output === undefined) {
        return Effect.succeedNone;
      }

      const buffer = new StepBuffer(names, live.getState().states, "outputs");

      return output(extras).pipe(
        Effect.provideContext(bufferContext(buffer)),
        Effect.withSpan("program.outputs", { attributes: { "kalfa.program.name": names.program } }),
        Effect.asSome,
      );
    });

    // A cut after the save can leave a committed dispatch without its receipt.
    // At boot repeat the same saved intent before admitting another step.
    const committed = Effect.suspend(() =>
      parts.committed === undefined
        ? Effect.void
        : parts
            .committed(extras)
            .pipe(
              Effect.provideContext(
                bufferContext(new StepBuffer(names, live.getState().states, "outputs")),
              ),
            ),
    );
    /** What a step that ended well shows: the output of the Model it left, with the step's delivery id. */
    const outputs = (
      answers: DeliveryId,
    ): Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown> =>
      Effect.map(
        present,
        Option.match({
          onNone: () => [],
          onSome: (value) => [{ _tag: "shown", answers, value } as const],
        }),
      );

    /**
     * What the last step's end shows: its outputs when it ended well, its refusal after its typed error, each with its delivery id, else
     * what `classify` says.
     */
    const settle = (): Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown> => {
      const last = ended;

      ended = undefined;

      if (last === undefined) {
        // A newer open can finish the step before this life starts it, and then the engine runs nothing here.
        return Effect.andThen(
          Effect.sync(life.check),
          Effect.die(new Error(`program ${parts.name}: a message ended no step`)),
        );
      }

      switch (last._tag) {
        case "ok":
          return Effect.andThen(committed, outputs(last.delivery.id));
        case "refused":
          // A lost confirmation can replay a successful last step. Its saved answer still owns the output.
          if (
            live.getState().finished === last.delivery.id &&
            live.getState().refused === undefined
          )
            return outputs(last.delivery.id);
          return Effect.succeed([
            { _tag: "refused", answers: last.delivery.id, cause: last.cause } as const,
          ]);
        case "died":
          return classify(parts.name, last.cause);
      }
    };

    /** A plain value or a delivery: its message is saved in its JSON form, and the machine checks its id and metadata. */
    const arrivePlain = (value: unknown) =>
      Effect.gen(function* () {
        const arrived = yield* arrive(value);
        const json = yield* messages.save(arrived.message).pipe(Effect.orDie);

        return yield* arrival(parts.name, json, arrived.id, arrived.metadata);
      });

    /**
     * An encoded delivery, from an inbox on the Ledger: its JSON is read with the program's own inputs first, so a misfit ends the life
     * before the journal holds it, then kept as it came.
     */
    const arriveEncoded = (value: Encoded) =>
      Effect.andThen(
        messages.read(value.json).pipe(Effect.orDie),
        arrival(parts.name, value.json, value.id, value.metadata, value.link, value.inbox),
      );

    // Settle already owed answers without advancing past the held row. When the
    // reader later reaches each answer in order, the token is gone and it is ignored.
    const check = Effect.fnUntraced(function* (
      message: Parameters<Guard["input"]>[0],
    ): Effect.fn.Return<
      { allowed: boolean; shown: readonly Labelled[]; metadata?: Metadata },
      unknown,
      unknown
    > {
      const shown: Labelled[] = [];
      if (!guard) return { allowed: true, shown };
      const matches = (value: Schema.Json) => {
        const token = replyOf(definitions, value)?.payload.token;
        return !!token && waiting.get(token.id)?.cmd.request.tool === token.tool;
      };
      for (;;) {
        const result = yield* guard.input(
          message,
          waiting.size ? { after: cursorOf(live.getState()), matches } : undefined,
        );
        if (typeof result === "boolean") return { allowed: result, shown };
        if (!("id" in result)) return { allowed: true, shown, metadata: result.metadata };
        const reply = yield* arrival(parts.name, result.message, result.id, result.metadata);
        shown.push(...(yield* admit(reply)));
        if (live.getState().finished !== undefined) return { allowed: false, shown };
      }
    });

    /** Admission settles exactly the command this life saw. The message supplies neither the
     * internal delivery number nor the span of the step that requested the work. */
    const admit = Effect.fnUntraced(function* (
      message: Input,
      localFailure = false,
    ): Effect.fn.Return<ReadonlyArray<Labelled>, unknown, unknown> {
      const reply = replyOf(definitions, message.message);
      const matching = reply === undefined ? undefined : waiting.get(reply.payload.token.id);
      if (reply !== undefined) {
        if (matching === undefined || matching.cmd.request.tool !== reply.payload.token.tool) {
          if (message.inbox !== undefined) {
            yield* live
              .dispatch(Ignored.make({ inbox: message.inbox }))
              .pipe(Effect.catchTag("StoreFailed", storeDefect), Effect.orDie);
          }
          return [];
        }
        yield* Schema.decodeUnknownEffect(Schema.toCodecJson(reply.tool.answer))(
          reply.payload,
        ).pipe(Effect.orDie);
      }
      if (matching && !localFailure && guard?.reply && !(yield* guard.reply(message))) return [];
      // A decided stop reaches the mailbox with no inbox row. Its own mark sends it past the guard too.
      const checks = message.inbox !== undefined || "signal" in message.metadata;
      const prior = !matching && guard && checks ? yield* check(message) : undefined;
      if (prior && !prior.allowed) {
        if (live.getState().finished !== undefined || message.inbox === undefined)
          return prior.shown;
        yield* live
          .dispatch(Ignored.make({ inbox: message.inbox }))
          .pipe(Effect.catchTag("StoreFailed", storeDefect), Effect.orDie);
        return prior.shown;
      }
      const input = prior?.metadata ? { ...message, metadata: prior.metadata } : message;
      handed.set(input.id, input.metadata);
      const sent =
        matching === undefined
          ? live.dispatch(input)
          : live.dispatch(Handoff.ok(matching.cmd, message, yield* Clock.currentTimeMillis), {
              answerTo: matching.answerTo,
            });
      yield* sent.pipe(
        Effect.catchTag("StoreFailed", storeDefect),
        Effect.orDie,
        Effect.ensuring(Effect.sync(() => handed.delete(message.id))),
      );
      if (matching !== undefined) waiting.delete(matching.cmd.request.token.id);
      const result = yield* settle();
      return prior ? [...prior.shown, ...result] : result;
    });

    const handle = (value: unknown) =>
      (isEncoded(value) ? arriveEncoded(value) : arrivePlain(value)).pipe(Effect.flatMap(admit));

    /**
     * One due timer, as one step on its `Timeout`, saved through the program's own codec: a program that does not take a `Timeout` dies here.
     * Its delivery id names the timer, and the machine takes the timer out as it starts the step.
     */
    const fire = (timer: Timer) =>
      Effect.gen(function* () {
        const json = yield* messages.save(timeoutOf(timer)).pipe(
          Effect.mapError(
            () =>
              new Error(
                `program ${parts.name}: a timer fired, and the program does not take Process.Timeout`,
              ),
          ),
          Effect.orDie,
        );

        const id = DeliveryId.make("timer:" + timer.ref);
        const source =
          guard && !timer.metadata ? yield* guard.timer(timerOrigin(opened, timer.ref)) : undefined;
        const { allowed, shown } = yield* check({
          id,
          message: json,
          metadata: timer.metadata ?? source ?? {},
          due: { ref: timer.ref, states: live.getState().states },
        });
        if (
          live.getState().finished !== undefined ||
          !live.getState().timers?.some((t) => t.ref === timer.ref) ||
          // The guard may have held it for long, and the clock may have been set back since. A timer comes once, so it stays set.
          (yield* Clock.currentTimeMillis) < timer.at
        )
          return shown;
        const skip = !allowed;
        yield* live
          .dispatch(
            Fired.make({
              ref: timer.ref,
              message: json,
              id,
              ...(source ? { source } : {}),
              ...(skip ? { skip: true as const } : {}),
            }),
          )
          .pipe(Effect.catchTag("StoreFailed", storeDefect), Effect.orDie);

        return skip ? shown : [...shown, ...(yield* settle())];
      });

    // A retry may send outside work. Resolve every surviving command against this program
    // and decode its parameters before the first resend. A fresh use never enters this list.
    const retries: Array<{ cmd: Command; run: Effect.Success<ReturnType<typeof prepare>> }> = [];
    const prepareRetries = Effect.gen(function* () {
      for (const { cmd } of waiting.values()) {
        const run = yield* doerOf(cmd.request);
        if (attempted.has(cmd.request.token.id)) continue;
        if (cmd.failure === undefined) retries.push({ cmd, run });
      }
      attempted.clear();
    });

    // The driver writes the preceding step's end before pulling again. A later answer or
    // retry can die without swallowing any end the journal has already confirmed.
    // A recovering registry must reject a missing doer before publishing a new pid.
    // Only prepare its saved calls here. They still run in the ordinary pull order.
    const finished = () => live.getState().finished;
    let firstPull = lived.resume === undefined;
    if (!firstPull && finished() === undefined) yield* prepareRetries;
    const pending = Stream.fromEffectRepeat(
      Effect.gen(function* () {
        if (finished() !== undefined) return yield* Cause.done();
        if (firstPull) {
          yield* prepareRetries;
          firstPull = false;
        }
        for (;;) {
          const next = local.shift();
          if (next !== undefined) {
            const token = next.cmd.request.token;
            const json = failureOf(definitions, token, next.failure);
            const decoded = yield* messages.read(json).pipe(Effect.orDie);
            const message = yield* messages.save(decoded).pipe(Effect.orDie);
            const input = yield* arrival(parts.name, message, "answer:" + token.id, {});
            return yield* admit(input, true);
          }
          const retry = retries.shift();
          if (retry !== undefined) {
            const { request } = retry.cmd;
            const { id, source } = request;
            if (guard && !(yield* guard.handoff(request, source))) continue;
            // The step that handed this off is over, so its delivery and its sender come from the request.
            const failure = yield* refusable(retry.run).pipe(
              Effect.provideService(Step, { id, metadata: source ?? {} }),
              Effect.provideService(SelfKey, {
                ...lived.self,
                ...(source && { source }),
                delivery: id,
              }),
              // The step is over, so only this one request is refused.
              Effect.catchIf(isDenied, () => Effect.undefined),
            );
            if (failure !== undefined) local.push({ cmd: retry.cmd, failure });
            continue;
          }
          const [timer] = due(live.getState().timers ?? [], yield* Clock.currentTimeMillis);
          if (timer === undefined) return yield* Cause.done();
          return yield* fire(timer);
        }
      }),
    );
    lived.resume?.(cursorOf(live.getState()));
    yield* lived.ready;
    if (recovered === 0) yield* committed;

    // A step run again at boot shows its end once, the first time it is asked.
    let shownRecovered = recovered === 0;

    return {
      idle: Effect.map(live.idle(), () => live.getState()),
      replayed: live.getState().replayed,
      recovered: Effect.suspend(() => {
        if (shownRecovered) {
          return Effect.succeed([]);
        }

        shownRecovered = true;

        // A refused step leaves the saved intent as it was, and nothing in this life has acted on it yet.
        const refused = ended?._tag === "refused";
        return refused ? Effect.andThen(committed, settle()) : settle();
      }),
      handle,
      waiting: () => waiting.size > 0,
      pending,
      finished,
      refused: () => live.getState().refused,
      earliest: () =>
        finished() === undefined ? earliest(live.getState().timers ?? []) : Option.none(),
      cursor: () => cursorOf(live.getState()),
      present,
    } satisfies Life;
  });

/**
 * One life of a process on a place it opened, as a stream: it boots the life (`bootLife`), then takes one event at a time from its feed. After
 * boot, and after each event, every due timer is one step on its `Timeout`, and the life sleeps until the earliest timer left (`arm`). The
 * stream's own error is the input's and the init's. Then the life shows a step run again at boot once, as any step's, before it takes its first
 * message.
 */
export const runLife = (
  parts: Parts,
  options: Start,
  opened: Opened,
  feed: Feed,
  lived: LifeOf,
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const life = yield* bootLife(parts, options, opened, lived);
      // The life's one sleep, until its earliest timer: a new one ends the last.
      const sleeper = yield* FiberHandle.make<void, never>();

      /** Sleeps until the earliest timer, then nudges the life; with no timer, sleeps not at all. */
      const arm = Effect.gen(function* () {
        const next = life.earliest();

        if (Option.isNone(next)) {
          return yield* FiberHandle.clear(sleeper);
        }

        const wait = Math.max(0, next.value - (yield* Clock.currentTimeMillis));

        yield* FiberHandle.run(sleeper, Effect.andThen(Effect.sleep(wait), feed.wake));
      });

      /** Emit this step before pulling any of the work it started, then arm the next timer. */
      const then = (step: Life["recovered"]) =>
        Stream.fromEffect(step).pipe(
          Stream.concat(life.pending),
          Stream.concat(Stream.fromEffectDrain(arm)),
        );

      const first = then(life.recovered);
      let replaced = false;
      const taken = Stream.fromEffectRepeat(
        Effect.suspend(() =>
          !replaced && life.finished() === undefined ? feed.take : Cause.done(),
        ),
      ).pipe(
        Stream.flatMap((event) => {
          if (event._tag !== "change")
            return then(event._tag === "message" ? life.handle(event.value) : Effect.succeed([]));
          return Stream.fromEffectDrain(
            Effect.gen(function* () {
              const next = yield* event.run(
                lived.self.pid,
                parts,
                opened,
                yield* life.idle,
                lived.spentRetry?.() ?? false,
              );
              if (next && lived.replace) {
                replaced = true;
                lived.replace(next);
              }
            }),
          );
        }),
      );

      return Stream.concat(first, taken).pipe(Stream.flattenIterable);
    }),
  ).pipe(
    Stream.withSpan("program.run", {
      attributes: { "kalfa.program.name": parts.name },
      links: lived.link === undefined ? [] : [{ span: lived.link, attributes: {} }],
    }),
  );
