import { Cause, Context, Effect, Equal, Exit, Option, Schema } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { type DeliveryId } from "../Step.ts";
import { prepare, type Definition, type Definitions, TokenId } from "./deferred.ts";
import { deny, Guard, refuseTool, unlessRefused } from "./guard.ts";
import { hostSave, hostWork, ownWork } from "./hostWork.ts";
import type { Answered, Part, Requested } from "./machine.ts";
import { SelfKey, UseKey } from "./self.ts";
import type { Link } from "./timers.ts";
import { readSaved } from "./unread.ts";

/** Whether the process may still ask for whoever sent its message. A paused job waits here. */
export const mayRetry = Effect.gen(function* () {
  const guard = yield* Guard;
  if (!guard) return true;
  const self = yield* Effect.serviceOption(SelfKey);
  const metadata = Option.getOrUndefined(self)?.source;
  return !!metadata && (yield* guard.retry(metadata));
}).pipe(hostWork);

/** An inconclusive reply keeps the same tool use open. Recheck before polling again. */
export const beforeRetry = Effect.gen(function* () {
  if (!(yield* mayRetry)) return yield* deny;
});

/** A tool's key: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, a Ledger entry id as it is. `Tool.Key` is this schema. */
export const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/ToolKey"),
);

export type Key = typeof Key.Type;

/** A schema as a use reads it, its types erased: the public `Tool` carries them. It needs no service. */
type Erased = Schema.Codec<unknown, unknown, never, never>;

/** A tool as a use reads it, with its types erased. */
export const verifySend = Symbol("verifySend");
export interface Declared {
  readonly [verifySend]?: ((key: Key) => Effect.Effect<void, unknown, unknown>) | undefined;
  readonly name: string;
  readonly parameters: Erased;
  readonly success: Erased;
  readonly error: Erased;
  /** A method, so a tool's own `execute`, typed by its parameters, fits here. */
  execute(params: unknown, key: Key): Effect.Effect<unknown, unknown, unknown>;
}

/**
 * One step's tool uses: the step's program and delivery id, the answers its earlier runs kept, and how a new answer is kept on the journal.
 * Uses are numbered from 1 in the order they start, so a step run again numbers them the same way.
 */
export class Uses {
  readonly program: string;
  readonly delivery: DeliveryId;
  /** The answers an earlier run of this step kept: none for a step's first run. */
  readonly saved: ReadonlyArray<Part>;
  /** Puts an answer on the journal and succeeds once it is kept. */
  readonly keep: (answered: Part, part: number) => Effect.Effect<void>;
  /** The last use number given out. */
  private last = 0;
  private part = 0;
  readonly definitions: Definitions;
  span: Link | undefined;

  constructor(
    program: string,
    delivery: DeliveryId,
    saved: ReadonlyArray<Part>,
    definitions: Definitions,
    keep: (answered: Part, part: number) => Effect.Effect<void>,
  ) {
    this.program = program;
    this.delivery = delivery;
    this.saved = saved;
    this.definitions = definitions;
    this.keep = (answered, part) => hostSave(keep(answered, part));
  }

  /** The next use's number, taken when the use starts, so it never depends on when the use answers. */
  take(parts: 1 | 2) {
    this.last += 1;

    const part = this.part + 1;
    this.part += parts;
    return { n: this.last, part };
  }
}

/** What a step's context holds for its tools. Only a step provides it, so a tool anywhere else finds nothing. */
export class UsesKey extends Context.Service<UsesKey, Uses>()("@kalfa/program/ToolUses") {}

/** The context a step's tools read. */
export const usesContext = (uses: Uses): Context.Context<unknown> =>
  Context.makeUnsafe<unknown>(new Map([[UsesKey.key, uses]]));

/** The longest key, the Ledger entry id's limit. */
const LIMIT = 255;

/**
 * The key of use `n` of a step: the Ledger's child id of the name `tool-<n>` under the delivery id, `tool-<n>:<delivery id>`, or
 * `tool-<n>.h:<base64url SHA-256 of the delivery id>` when that is longer than 255 characters.
 */
export const keyFor = (n: number, delivery: DeliveryId): Effect.Effect<Key> => {
  const plain = `tool-${n}:${delivery}`;

  if (plain.length <= LIMIT) {
    return Effect.succeed(Key.make(plain));
  }

  return Effect.service(Digest.Digest).pipe(
    Effect.flatMap((digest) => digest.digest(Digest.sha256, new TextEncoder().encode(delivery))),
    Effect.map((hash) => Key.make(`tool-${n}.h:${Base64Url.encode(hash)}`)),
    Effect.provide(Digest.layerWebCrypto),
  );
};

/** A tool's schema as the journal keeps it: to and from JSON. */
const json = (schema: Erased) => Schema.toCodecJson(schema);

/**
 * The answer a first run's exit leaves, in its JSON form: its success, or its typed error, which must encode with the tool's `error` schema
 * or the use dies. A defect or an interrupt leaves none, so the use runs again.
 */
const answerOf = (
  tool: Declared,
  exit: Exit.Exit<unknown, unknown>,
): Effect.Effect<Option.Option<Answered["answer"]>> => {
  if (Exit.isSuccess(exit)) {
    return Schema.encodeUnknownEffect(json(tool.success))(exit.value).pipe(
      Effect.orDie,
      Effect.map((value) => Option.some({ _tag: "success", value } as const)),
    );
  }

  const error =
    Cause.hasDies(exit.cause) || Cause.hasInterrupts(exit.cause)
      ? Option.none()
      : Cause.findErrorOption(exit.cause);

  return Option.match(error, {
    onNone: () => Effect.succeedNone,
    onSome: (failed) =>
      Schema.encodeUnknownEffect(json(tool.error))(failed).pipe(
        Effect.orDie,
        Effect.map((encoded) => Option.some({ _tag: "failure", error: encoded } as const)),
      ),
  });
};

/** A saved answer given back: its success decoded, or its typed error decoded and failed with. One that no longer fits is a defect here. */
const fromSaved = (tool: Declared, answer: Answered["answer"]): Effect.Effect<unknown, unknown> => {
  const what = `the saved answer of its tool "${tool.name}"`;
  return answer._tag === "success"
    ? readSaved(json(tool.success), answer.value, what)
    : Effect.flatMap(readSaved(json(tool.error), answer.error, what), Effect.fail);
};

/**
 * One use, numbered `n`, of a step's tools, in a span named for the tool. A saved answer is checked against the tool's name, sent to the
 * journal again (its id is held, so nothing is written), and given back. Otherwise `execute` runs with the use's key; a success or a listed
 * typed error is kept on the journal before the use ends, and a defect or an interrupt keeps nothing.
 */
const runUse = (
  tool: Declared,
  params: unknown,
  uses: Uses,
  { n, part }: { n: number; part: number },
): Effect.Effect<unknown, unknown, unknown> =>
  Effect.gen(function* () {
    yield* unlessRefused;
    const saved = uses.saved.find((answered) => answered.use === n);

    if (saved !== undefined) {
      if (saved._tag !== "answered")
        return yield* Effect.die(new Error("a deferred use changed to a quick tool"));
      if (saved.tool !== tool.name) {
        return yield* Effect.die(
          new Error(
            `program ${uses.program}: step ${uses.delivery} used tool ${tool.name} where its first run used ${saved.tool}`,
          ),
        );
      }

      yield* Effect.annotateCurrentSpan("kalfa.program.saved", true);
    }

    // A key past 255 characters is hashed, which may wait: a use stopped before it has its key has no key on its span.
    const key = yield* keyFor(n, uses.delivery);

    yield* Effect.annotateCurrentSpan("kalfa.program.key", key);

    if (saved !== undefined) {
      if (yield* Guard) {
        const paramsNow = yield* Schema.encodeUnknownEffect(json(tool.parameters))(params).pipe(
          Effect.orDie,
        );
        if (!Equal.equals(paramsNow, saved.params))
          return yield* Effect.die(new Error("quick use changed during replay: " + tool.name));
      }
      if (tool[verifySend]) yield* tool[verifySend](key);
      yield* uses.keep(saved, part);

      return yield* fromSaved(tool, saved.answer);
    }

    // The parameters go to their JSON form first, so one the schema cannot save is a defect before any outside work.
    const encoded = yield* Schema.encodeUnknownEffect(json(tool.parameters))(params).pipe(
      Effect.orDie,
      ownWork,
    );
    const guard = yield* Guard;
    if (
      guard &&
      !(yield* guard.handoff(
        { id: uses.delivery, key, tool: tool.name, use: n, params: encoded },
        (yield* SelfKey).source,
      ))
    )
      return yield* refuseTool;
    const exit = yield* Effect.suspend(() => tool.execute(params, key)).pipe(
      Effect.provideService(UseKey, key),
      Effect.exit,
    );
    // A tool can catch the interrupt of a refusal and answer all the same.
    yield* unlessRefused;
    const answer = yield* answerOf(tool, exit);

    if (Option.isSome(answer)) {
      yield* uses.keep(
        {
          _tag: "answered",
          id: uses.delivery,
          use: n,
          tool: tool.name,
          params: encoded,
          answer: answer.value,
        },
        part,
      );
    }

    return yield* exit;
  }).pipe(
    hostWork,
    Effect.withSpan(tool.name, {
      attributes: {
        "kalfa.program.name": uses.program,
        "kalfa.program.tool": tool.name,
        "kalfa.program.delivery": uses.delivery,
      },
    }),
  );

/** The `Uses` of the step a context belongs to, or none outside a step. */
const usesIn = (context: Context.Context<never>): Uses | undefined => {
  const found: unknown = Context.getOrUndefined(context, UsesKey);

  return found instanceof Uses ? found : undefined;
};

/** What a tool's Effect does: it takes the next use number of the step it runs in, or dies when it runs outside a step. */
export const use = (tool: Declared, params: unknown): Effect.Effect<unknown, unknown, unknown> =>
  Effect.contextWith((context: Context.Context<never>) => {
    const uses = usesIn(context);

    return uses === undefined
      ? Effect.die(new Error(`tool ${tool.name} was used outside a step`))
      : runUse(tool, params, uses, uses.take(1));
  });

/** Reserve both parts at use start. A replay checks the original request before deciding whether to send it. */
export const handOff = (tool: Definition, params: unknown) =>
  Effect.contextWith((context: Context.Context<never>) =>
    Effect.gen(function* () {
      yield* unlessRefused;
      const uses = usesIn(context);
      if (uses === undefined)
        return yield* Effect.die(new Error("tool " + tool.name + " was used outside a step"));
      if (uses.definitions.get(tool.name)?.tool !== tool)
        return yield* Effect.die(new Error("unlisted deferred tool " + tool.name));
      const { n, part } = uses.take(2);
      const saved = uses.saved.find((one) => one.use === n && one._tag !== "returned");
      const encoded = yield* Schema.encodeUnknownEffect(json(tool.parameters))(params).pipe(
        Effect.orDie,
        ownWork,
      );
      if (
        saved !== undefined &&
        (saved._tag !== "requested" ||
          saved.tool !== tool.name ||
          !Equal.equals(saved.params, encoded))
      ) {
        return yield* Effect.die(new Error("deferred use changed during replay: " + tool.name));
      }
      const guard = yield* Guard;
      const source = guard ? (yield* SelfKey).source : undefined;
      const request: Requested = saved ?? {
        _tag: "requested",
        id: uses.delivery,
        use: n,
        tool: tool.name,
        token: { tool: tool.name, id: TokenId.make(SecureRandom.uuidV4Unsafe()) },
        key: yield* keyFor(n, uses.delivery),
        params: encoded,
        ...(source ? { source } : {}),
        ...(uses.span === undefined ? {} : { link: uses.span }),
      };
      if (uses.saved.some((one) => one.use === n && one._tag === "returned")) return;
      yield* uses.keep(request, part);
      if (guard && !(yield* guard.handoff(request, source))) return yield* refuseTool;
      const failure = yield* Effect.flatten(prepare(uses.program, tool, request));
      yield* unlessRefused;
      yield* uses.keep(
        {
          _tag: "returned",
          id: uses.delivery,
          use: n,
          ...(failure === undefined ? {} : { failure }),
        },
        part + 1,
      );
    }).pipe(hostWork),
  );
