/** What the live check of the Claude Code row does. `ClaudeCheck.test-support.ts` is the program, and says how to run it. */
import { basename } from "node:path";
import { text } from "node:stream/consumers";

import { NodeServices } from "@effect/platform-node";
import { type Containers, type Guest, HOME, make, Refused, Spec } from "@kalfa/container";
import {
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import * as Claude from "./claude.ts";
import { Agents, type Harness, HarnessFailed, NotOffered, SignedOut } from "./index.ts";
import * as Test from "./Test.ts";

declare const own: unique symbol;
/**
 * Text that may be shown to anyone. Only `line` makes it, out of the check's own fixed words, numbers, and names that passed
 * `plain`. So nothing foreign is ever cleaned: it has no way in.
 */
export type Own = string & { readonly [own]: true };
/** A text that this file does not spell out has the type `string`, and is refused here. */
type Known<P> = { readonly [K in keyof P]: string extends P[K] ? never : P[K] };
export const line = <const P extends ReadonlyArray<string | number>>(
  words: TemplateStringsArray,
  ...parts: P & Known<P>
) => String.raw({ raw: words }, ...parts) as Own;
const list = (parts: ReadonlyArray<Own>, between: ", " | ", and ") => parts.join(between) as Own;
type Say = (line: Own) => void;

/** The words the adapter offers. This is the cheapest model it has, and it takes effort levels, which H6 needs. */
export const MODEL = "haiku";
export const EFFORT = "low";
export const TURNS = 8;
/** One name, so a run finds and removes what an earlier one left. */
export const NAME = "kalfa-claude-check";

const work = `${HOME}/work`;
const subject: Test.Subject = {
  open: { harness: "claude", folder: work, servers: [] },
  choose: { model: MODEL, effort: EFFORT },
  unavailable: { model: "no-such-model", effort: "no-such-effort" },
  permission:
    "Use the Bash tool exactly once, with exactly this command: touch asked.txt\n" +
    "If you are not allowed to run it, do not try again and do not do it in another way. " +
    "Then answer with the one word: done",
  next: [
    "Use no tool. Answer with the one word: two",
    "Use no tool. Answer with the one word: three",
  ],
  within: Duration.minutes(1),
  timeout: Duration.minutes(10),
};
/** How long a session may take to open, before any turn. */
const FIRST = Duration.minutes(2);
/** How long a login has to last. It cannot be renewed in the container, and the adapter does not look at its end. */
const LASTS = Duration.minutes(30);

/** A word from outside, if it is short and plain enough to be a name. It has no `/`, so no path is one. */
const plain = (word: unknown) =>
  typeof word === "string" && /^[\w.:[\]+-]{1,80}$/.test(word) ? (word as Own) : undefined;
const named = (word: unknown) => plain(word) ?? line`a name that is not printed`;
const ours = (model: string) => new RegExp(`(^|[^a-z0-9])${MODEL}([^a-z0-9]|$)`, "i").test(model);

const Id = Schema.Union([Schema.Number, Schema.String]);
const Count = Schema.optionalKey(Schema.NullOr(Schema.Number));
const frames = {
  any: Schema.Struct({
    id: Schema.optionalKey(Schema.NullOr(Id)),
    method: Schema.optionalKey(Schema.String),
    params: Schema.optionalKey(Schema.Unknown),
    result: Schema.optionalKey(Schema.Unknown),
    error: Schema.optionalKey(Schema.Unknown),
  }),
  started: Schema.Struct({ agentInfo: Schema.Struct({ version: Schema.String }) }),
  options: Schema.Struct({
    configOptions: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        category: Schema.optionalKey(Schema.NullOr(Schema.String)),
        currentValue: Schema.Unknown,
        options: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      }),
    ),
  }),
  modes: Schema.Struct({ modes: Schema.Struct({ currentModeId: Schema.String }) }),
  offer: Schema.Struct({ value: Schema.String }),
  choice: Schema.Struct({ value: Schema.String }),
  model: Schema.Struct({
    update: Schema.Struct({
      sessionUpdate: Schema.Literal("usage_update"),
      _meta: Schema.Struct({ "_claude/model": Schema.String }),
    }),
  }),
  ended: Schema.Struct({ stopReason: Schema.String }),
  used: Schema.Struct({
    usage: Schema.Struct({
      inputTokens: Count,
      outputTokens: Count,
      cachedReadTokens: Count,
      cachedWriteTokens: Count,
    }),
  }),
  code: Schema.Struct({ code: Schema.Number }),
  kind: Schema.Struct({ data: Schema.Struct({ errorKind: Schema.String }) }),
};
/** What a frame says, where it has this shape. */
const read = <K extends keyof typeof frames>(kind: K, value: unknown) =>
  Option.getOrUndefined(
    Schema.decodeUnknownOption(frames[kind] as (typeof frames)[K] & Schema.Decoder<unknown>)(value),
  ) as (typeof frames)[K]["Type"] | undefined;
type Frame = typeof frames.any.Type;

/** Whole lines out of any chunks. */
const lines = () => {
  const decoder = new TextDecoder();
  let rest = "";
  return (bytes: Uint8Array) => {
    const parts = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = parts.pop() ?? "";
    return parts;
  };
};
const parsed = (text: string): Frame | undefined => {
  if (text.trim() === "") return;
  try {
    return read("any", JSON.parse(text));
  } catch {
    return;
  }
};

interface Turn {
  readonly number: number;
  model?: Own;
  asked: number;
  /** How it ended, as it is printed. */
  end?: Own;
  answered: boolean;
}

/** The row, with every line to and from the harness read on its way. It counts on the wire, so the suite cannot get past it. */
const watch = (row: Harness, say: Say) => {
  const turns: Turn[] = [];
  const over = Deferred.makeUnsafe<void>();
  let why: Own | undefined;
  let version: Own | undefined;
  let mode: Own | undefined;
  let models: Own | undefined;
  /** What the harness did not take. It is compared and never said. */
  let refused: string | undefined;
  /** From here no prompt is sent. The first reason stays. */
  const stop = (reason: Own) => {
    why ??= reason;
  };
  /** The same, and the suite ends at once. */
  const halt = (reason: Own) => {
    stop(reason);
    Deferred.doneUnsafe(over, Effect.void);
  };
  const write = (turn: Turn, end: Own) => {
    if (turn.end !== undefined) return;
    turn.end = end;
    say(
      line`turn ${turn.number} of ${TURNS}: ${turn.model ?? "no model named"}, ${end}, ${turn.asked} permission request${turn.asked === 1 ? "" : "s"}`,
    );
  };

  const started = (result: unknown) => {
    version = plain(read("started", result)?.agentInfo.version);
  };
  const opened = (result: unknown) => {
    const options = read("options", result)?.configOptions ?? [];
    const offers = options.find(({ category }) => category === "model")?.options ?? [];
    models = list(
      offers.map((offer) => named(read("offer", offer)?.value)),
      ", ",
    );
    const word =
      options.find(({ id }) => id === "mode")?.currentValue ??
      read("modes", result)?.modes.currentModeId;
    mode = word === undefined ? undefined : named(word);
    if (word !== "default")
      halt(
        mode === undefined
          ? line`the harness did not say in which mode a session starts`
          : line`a session starts in the mode "${mode}" and not in "default", so Claude would not ask for permission`,
      );
  };
  const answered = (turn: Turn, { result, error }: Frame) => {
    turn.answered = true;
    const reason = read("ended", result)?.stopReason;
    if (reason !== undefined) {
      const usage = read("used", result)?.usage;
      const { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens } = usage ?? {};
      const tokens = usage
        ? line`input ${inputTokens ?? "null"}, output ${outputTokens ?? "null"}, cached read ${cachedReadTokens ?? "null"}, cached write ${cachedWriteTokens ?? "null"}`
        : line`null`;
      return write(turn, line`ended with ${named(reason)}, tokens: ${tokens}`);
    }
    if (error === undefined) {
      write(turn, line`ended with an answer that does not fit the protocol`);
      return stop(line`the answer to turn ${turn.number} does not fit the protocol`);
    }
    const code = read("code", error)?.code;
    const kind = read("kind", error)?.data.errorKind;
    const what = line`error ${code ?? "without a code"}${kind === undefined ? "" : line` (${named(kind)})`}`;
    write(turn, line`failed with ${what}`);
    stop(
      code === -32000
        ? line`the harness said at turn ${turn.number} that it is signed out`
        : line`the harness answered turn ${turn.number} with ${what}`,
    );
  };

  const start: Harness["start"] = Effect.fnUntraced(function* (folder) {
    const { input, output } = yield* row.start(folder);
    const waiting = new Map<string | number, (answer: Frame) => void>();
    let turn: Turn | undefined;
    const sent = ({ id, method, params }: Frame) => {
      if (id === undefined || id === null) return;
      if (method === "initialize") waiting.set(id, ({ result }) => started(result));
      if (method === "session/new") waiting.set(id, ({ result }) => result && opened(result));
      if (method === "session/set_config_option")
        waiting.set(id, ({ error }) => {
          if (error !== undefined) refused = read("choice", params)?.value;
        });
      if (method !== "session/prompt") return;
      if (why === undefined && turns.length === TURNS)
        halt(line`a ninth turn was asked for, and it was not sent`);
      if (why !== undefined) throw new Error("no more turns");
      const next: Turn = { number: turns.length + 1, asked: 0, answered: false };
      turns.push(next);
      turn = next;
      waiting.set(id, (answer) => {
        turn = undefined;
        answered(next, answer);
      });
    };
    const heard = (frame: Frame) => {
      const { id, method, params } = frame;
      if (method === undefined) {
        if (id === undefined || id === null) return;
        const answer = waiting.get(id);
        waiting.delete(id);
        return answer?.(frame);
      }
      if (!turn) return;
      if (method === "session/request_permission") turn.asked++;
      if (method !== "session/update") return;
      const model = read("model", params)?.update._meta["_claude/model"];
      if (model === undefined) return;
      turn.model = named(model);
      if (ours(model)) return;
      write(turn, line`stopped`);
      halt(line`turn ${turn.number} was answered by ${turn.model} and not by ${MODEL}`);
    };
    const gone = () => {
      if (!turn) return;
      write(turn, line`no answer, since the harness ended`);
      stop(line`the harness ended in the middle of turn ${turn.number}`);
    };

    const reader = input.getReader();
    const writer = output.getWriter();
    const said = lines();
    const told = lines();
    const encoder = new TextEncoder();
    return {
      input: new ReadableStream<Uint8Array>(
        {
          pull: async (controller) => {
            const next = await reader.read().catch((cause: unknown) => {
              gone();
              throw cause;
            });
            if (next.done) {
              gone();
              return controller.close();
            }
            for (const text of said(next.value)) {
              const frame = parsed(text);
              if (frame) heard(frame);
            }
            controller.enqueue(next.value);
          },
          cancel: (reason) => reader.cancel(reason),
        },
        { highWaterMark: 0 },
      ),
      // Only whole lines go on, each after it was read.
      output: new WritableStream<Uint8Array>({
        write: async (bytes) => {
          for (const text of told(bytes)) {
            const frame = parsed(text);
            if (!frame) throw new Error("a line that cannot be read");
            sent(frame);
            await writer.write(encoder.encode(text + "\n"));
          }
        },
        close: () => writer.close(),
        abort: (reason) => writer.abort(reason),
      }),
    };
  });
  return {
    row: { ...row, start } satisfies Harness,
    turns,
    over: Deferred.await(over),
    stop,
    /** No answer is waited for any more. What follows is our own end, and not the harness's. */
    finish: () => {
      if (!turns.every((turn) => turn.answered)) stop(line`a turn did not end`);
      for (const turn of turns) write(turn, line`not ended`);
    },
    now: () => ({ why, version, mode, models, refused }),
  };
};
type Watched = ReturnType<typeof watch>;

const THINGS = ["container", "volume", "network"] as const;
/** The first words of a command as the container package names them, and its two names for a program inside. */
const STEPS = [
  ...THINGS.map((thing) => line`${thing} list`),
  ...(["network", "volume", "image", "create", "inspect", "start", "stop", "delete"] as const),
  ...(["list", "exec", "system", "ps", "a guest's program"] as const),
  line`a probe of the start test`,
].map((step) => line`${step}`);
const ENDS = ["took too long", "printed too much", "ended without an answer"] as const;
/** The details of the container package that are fixed there. Any other one may hold a word of the tool or a path. */
const DETAILS = [
  ...THINGS.map((thing) => line`a ${thing} without our labels`),
  ...STEPS.flatMap((step) => ENDS.map((end) => line`${step}: ${end}`)),
  line`did not start`,
  line`did not stop`,
  line`gone when a program was to start`,
  line`its JSON does not have the known shape`,
  line`its service runs and does not answer`,
  line`no volume has this name`,
  line`ps did not say what runs`,
  line`read as the agent's user`,
  line`the agent's user removed the rules`,
  line`the check for a vsock channel did not finish`,
  line`the container's first program took too long`,
  line`the gateway did not lead to this computer's listener`,
  line`the guest's scope has closed`,
  line`the listener counted no visitor`,
  line`the refusals were not counted by the rules`,
  line`the spec does not fit its schema`,
  line`the try to remove the rules did not run`,
  line`what the container was created with`,
];
/** Which command of the tool failed, and its exit code. */
const failedStep = ({ detail }: Refused) => {
  const step = STEPS.find((one) => detail.startsWith(`${one} ended with `));
  if (step === undefined) return;
  const code = /^-?\d{1,5}(?=:|$)/.exec(detail.slice(`${step} ended with `.length))?.[0];
  return code === undefined ? undefined : { step, code: Number(code) };
};
/** What went wrong with the container: our sentence for the reason, and the step only where all its words are known. */
const troubleOf = (error: Refused) => {
  if (error.reason === "service")
    return line`The container service does not run and could not be started. Run: container system start`;
  // Made anew with no detail, so the sentence is the container package's own and nothing else.
  const empty = new Refused({ reason: error.reason, detail: "" }).message;
  const sentence = empty.replace(/\.? \(\)$/, "") as Own;
  const failed = failedStep(error);
  const detail = failed
    ? line`${failed.step} ended with ${failed.code}`
    : DETAILS.find((one) => one === error.detail);
  return detail === undefined ? sentence : line`${sentence} (${detail})`;
};
/** The kind of a failure, without a word of what it says. */
const kindOf = (error: unknown): Own => {
  if (Schema.is(HarnessFailed)(error)) return line`HarnessFailed at "${error.operation}"`;
  if (Schema.is(NotOffered)(error)) return line`NotOffered for the ${error.option}`;
  if (error instanceof Error) return named("_tag" in error ? error._tag : error.name);
  return line`an unknown error`;
};
/**
 * Where a defect of ours came from: file, line and column, from the last folder that every checkout has. What stands before
 * that is this computer's. The message comes first in a stack and may look like a place, so all up to its end is left out.
 */
const placesOf = (defect: unknown): ReadonlyArray<Own> => {
  if (!(defect instanceof Error) || typeof defect.stack !== "string") return [];
  const at = defect.stack.lastIndexOf(defect.message);
  if (at < 0) return [];
  return defect.stack
    .slice(at + defect.message.length)
    .split("\n")
    .flatMap((text) => {
      const place = /^\s+at .*\/((?:kalfa\/[\w-]+\/src|node_modules)\/[\w.@+/-]+:\d+:\d+)\)?$/.exec(
        text,
      )?.[1];
      return place === undefined ? [] : [line`  ${place as Own}`];
    })
    .slice(0, 5);
};
/** The laws of the suite, by their first word. */
const LAWS = {
  H1: line`H1 finite positive durations`,
  H2: line`H2 one final end for this turn`,
  H3: line`H3 reported usage`,
  H4: line`H4 cancellation and prompt order`,
  H5: line`H5 permission answers`,
  H6: line`H6 model and effort`,
};
const lawOf = (law: string) =>
  Object.values(LAWS).find((one) => one === law) ?? line`that is not named here`;

const small = { bytes: 1000, time: Duration.seconds(30) };
const bash = (guest: Guest, script: string, stdin?: string) =>
  guest.read(
    ["/usr/bin/bash", "--norc", "-c", script],
    small,
    stdin === undefined ? undefined : Stream.make(new TextEncoder().encode(stdin)),
  );
const SIGN_IN =
  "umask 077 && mkdir -p ~/.claude && cat >~/.claude/.credentials.json && chmod 600 ~/.claude/.credentials.json";

/** One session that takes no turn, so what is missing costs nothing. It answers why no turn can follow, if so. */
const ready = Effect.fnUntraced(function* (watched: Watched, hasLogin: boolean) {
  const agents = yield* Agents;
  const outcome = yield* agents
    .open({ ...subject.open, ...subject.choose, permissions: { _tag: "reject" } })
    .pipe(
      Effect.tap(({ id }) => agents.close(id)),
      Effect.timeoutOrElse({
        duration: FIRST,
        orElse: () => Effect.succeed(undefined),
      }),
      Effect.result,
    );
  const { why, models, refused } = watched.now();
  if (why !== undefined) return why;
  const refusedModel = line`the harness did not take the model "${MODEL}"`;
  if (Result.isSuccess(outcome)) {
    const session = outcome.success;
    if (!session)
      return line`the harness opened no session within ${Duration.toMinutes(FIRST)} minutes`;
    if (session.model.resolved !== MODEL) return refusedModel;
    if (session.effort.resolved !== EFFORT)
      return line`the harness did not take the effort "${EFFORT}"`;
    return;
  }
  const error = outcome.failure;
  if (Schema.is(SignedOut)(error))
    return hasLogin
      ? line`the harness is signed out, although a login was given: it is too old, or not the one Claude Code keeps`
      : line`the harness is signed out, and no login came over standard input`;
  if (Schema.is(NotOffered)(error))
    return error.option === "model"
      ? line`the account is not offered the model "${MODEL}" (offered: ${models || "nothing"})`
      : line`the harness does not offer the effort "${EFFORT}" for the model "${MODEL}"`;
  if (Schema.is(HarnessFailed)(error) && error.operation === "set")
    return refused === EFFORT
      ? line`the harness did not take the effort "${EFFORT}"`
      : refusedModel;
  return line`no session opened: ${kindOf(error)}`;
});

export interface Given {
  readonly containers: Containers;
  /** The image of `../claude/Containerfile`, as `name@sha256:...`. */
  readonly image: string;
  /** One JSON text, or nothing for a run that is signed out. */
  readonly login?: string | undefined;
  /** Hears each line of the record as soon as it is known. */
  readonly say: Say;
  readonly suite?: typeof Test.suite;
}

/** What Claude Code keeps, where only `claudeAiOauth` is its own sign-in. The rest is for other servers. */
const Login = Schema.fromJsonString(
  Schema.Struct({
    claudeAiOauth: Schema.StructWithRest(
      // In milliseconds since 1970. Without it nobody knows when the login ends.
      Schema.Struct({ expiresAt: Schema.optionalKey(Schema.NullOr(Schema.Number)) }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  }),
);
/**
 * The part of a login that a turn needs. The refresh token stays outside: a sign-in renewed in the container would go with
 * its volume, and the one of this computer might stop working. It answers why there is none, if so.
 */
const loginFor = Effect.fnUntraced(function* (given: string) {
  const login = Option.getOrUndefined(Schema.decodeOption(Login)(given));
  if (!login) return { no: line`the login is not the JSON text that Claude Code keeps` };
  const { refreshToken: _, ...claudeAiOauth } = login.claudeAiOauth;
  const { expiresAt } = claudeAiOauth;
  const now = yield* Clock.currentTimeMillis;
  if (typeof expiresAt === "number" && expiresAt - now < Duration.toMillis(LASTS))
    return {
      no: line`the login has ended, or ends in less than ${Duration.toMinutes(LASTS)} minutes. Use Claude Code once on this computer, and take the login again`,
    };
  return { login: JSON.stringify({ claudeAiOauth }) };
});

/** How a person removes what a run left. */
const byHand = (["delete --force", "volume delete", "network delete"] as const).map(
  (kind) => line`  container ${kind} ${NAME}`,
);

/**
 * What is said where the tool found nothing of ours and not the image either. The service may then run over another data
 * folder, and a container with a login may still be in the right one.
 */
const unsure = [
  line`container: it is not known whether one is left, and it may hold a login`,
  line`  See that the container service runs over its usual data folder, and run the check again`,
];

/** One run. It answers whether all of it passed, and has said why where it did not. It leaves no container. */
export const check = ({ containers, image, login: given, say, suite = Test.suite }: Given) => {
  const watched = watch(Claude.row(), say);
  const { turns } = watched;
  const count = () => line`${turns.length} of ${TURNS} turns were taken`;
  const spec = Schema.is(Spec.fields.image)(image)
    ? Spec.make({ name: NAME, labels: { "kalfa.check": "claude" }, image })
    : undefined;
  const refused = (error: Refused) => line`the container did not start: ${troubleOf(error)}`;

  const inside = Effect.fnUntraced(function* (guest: Guest, login: string | undefined) {
    if (login !== undefined) yield* bash(guest, SIGN_IN, login);
    yield* bash(guest, "mkdir work");
    const [program] = Claude.command;
    const version = yield* bash(guest, `[ -x ${program} ] && node --version`).pipe(
      Effect.map((bytes) => plain(new TextDecoder().decode(bytes).trim())),
      Effect.orElseSucceed(() => undefined),
    );
    if (version === undefined)
      return line`the image has no adapter at the path the row starts, or its Node does not run`;
    say(line`container: open, with Node ${version}`);
    const law = yield* Effect.gen(function* () {
      const early = yield* ready(watched, login !== undefined);
      const { version = "not said", mode } = watched.now();
      say(line`harness: version ${version}${mode === undefined ? "" : line`, mode ${mode}`}`);
      if (early !== undefined) return early;
      const outcome = yield* suite(subject).pipe(
        Effect.exit,
        Effect.raceFirst(Effect.as(watched.over, undefined)),
      );
      watched.finish();
      if (!outcome || Exit.isSuccess(outcome)) {
        if (outcome) say(line`laws: all passed`);
        return;
      }
      const error = Option.getOrUndefined(Cause.findErrorOption(outcome.cause));
      if (error) {
        const failure = line`the law "${lawOf(error.law)}" failed with ${error.cause === undefined ? "LawFailed" : kindOf(error.cause)}`;
        say(line`laws: ${failure}`);
        return failure;
      }
      const defect = Cause.squash(outcome.cause);
      say(line`laws: the suite broke with ${kindOf(defect)}`);
      placesOf(defect).forEach(say);
      return line`the suite broke`;
    }).pipe(
      Effect.provide(
        Agents.layer({ claude: watched.row }).pipe(
          Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, guest.spawner)),
        ),
      ),
    );
    const { why } = watched.now();
    if (why !== undefined) return why;
    if (law !== undefined) return law;
    const silent = turns.find(({ model }) => model === undefined);
    if (silent) return line`turn ${silent.number} did not say which model answered`;
    return turns.length === TURNS ? undefined : line`the suite took too few turns`;
  });

  return Effect.gen(function* () {
    say(
      line`Claude Code: at most ${TURNS} turns, on the model "${MODEL}" with the effort "${EFFORT}"`,
    );
    if (!spec) {
      say(line`FAILED: the image has to be given as name@sha256:... Nothing was started`);
      return false;
    }
    const { login, no } = given?.trim() ? yield* loginFor(given) : {};
    if (no !== undefined) {
      say(line`FAILED: ${no}. Nothing was started. ${count()}`);
      return false;
    }
    const [name, digest] = image.split("@sha256:");
    say(line`image: ${named(name)}@sha256:${named(digest)}`);
    say(line`login: ${login === undefined ? "none" : "given, without its refresh token"}`);
    let why: Own | undefined = line`it was interrupted`;
    /** What is left of the container, if it is not known to be gone. */
    let left: Own | undefined;
    /** Its container, its volume with the login, and its network. */
    const remove = containers.remove(spec).pipe(
      Effect.retry({ times: 2 }),
      Effect.flatMap((answer) =>
        Effect.map(containers.find(spec.labels), (found) => ({ answer, found })),
      ),
      Effect.mapError(troubleOf),
      Effect.flatMap(({ answer, found }) =>
        found.length === 0 ? Effect.succeed(answer) : Effect.fail(line`it is still there`),
      ),
    );
    const last = Effect.sync(() => {
      if (why === undefined && left === undefined)
        return say(line`PASSED: ${count()}, all on ${MODEL}`);
      const reasons = [...(why === undefined ? [] : [why]), ...(left === undefined ? [] : [left])];
      say(line`FAILED: ${list(reasons, ", and ")}. ${count()}`);
    });
    yield* Effect.acquireUseRelease(
      // Without the image nothing can be made here, so the run ends with that as the reason.
      Effect.filterOrFail(
        containers.remove(spec),
        (answer) => answer === "gone",
        () => new Refused({ reason: "image", detail: "" }),
      ),
      () =>
        containers.make(spec).pipe(
          Effect.andThen(
            Effect.scoped(Effect.flatMap(containers.open(spec), (guest) => inside(guest, login))),
          ),
          Effect.catchTag("ContainerRefused", (error) => Effect.succeed(refused(error))),
          Effect.tapDefect((defect) =>
            Effect.sync(() => {
              why = line`the check itself broke with ${kindOf(defect)}`;
              placesOf(defect).forEach(say);
            }),
          ),
          Effect.tap((reason) =>
            Effect.sync(() => {
              why = reason;
            }),
          ),
        ),
      () =>
        remove.pipe(
          Effect.match({
            onSuccess: (answer) => {
              if (answer === "gone")
                return say(line`container: removed, with its volume and its network`);
              left = line`nobody knows whether the container is gone`;
              unsure.forEach(say);
            },
            onFailure: (trouble) => {
              left = line`the container stays`;
              say(line`container: NOT removed: ${trouble}`);
              say(line`  its volume may hold a login. Run the check again, or remove it by hand:`);
              byHand.forEach(say);
            },
          }),
          Effect.andThen(Effect.sync(watched.finish)),
          Effect.andThen(last),
        ),
    ).pipe(
      Effect.catchTag("ContainerRefused", (error) =>
        Effect.sync(() => {
          // Only a thing of ours that was found is ever deleted. Before that nobody knows what is there.
          const found = ["delete", "volume", "network"].some(
            (step) => step === failedStep(error)?.step,
          );
          if (found) {
            say(line`container: what an earlier run left is NOT removed, and it may hold a login`);
            say(line`  Run the check again, or remove it by hand:`);
            byHand.forEach(say);
          } else if (error.reason === "image") unsure.forEach(say);
          else say(line`container: it is not known whether an earlier run left something`);
          say(line`FAILED: nothing was started: ${troubleOf(error)}. ${count()}`);
        }),
      ),
      Effect.catchDefect(() => Effect.void),
    );
    return why === undefined && left === undefined;
  });
};

/** The commands that build the image, as a person types them at the root of the checkout. */
const BUILDS = {
  base: [
    line`our own image`,
    line`--tag ${NAME}-base:1 --file kalfa/container/Containerfile kalfa/container`,
  ],
  claude: [
    line`Claude's image`,
    line`--tag ${NAME}:1 --build-arg BASE=${NAME}-base:1 --file kalfa/agents/claude/Containerfile kalfa/agents/claude`,
  ],
} as const;

/** The whole check, as the program runs it. `stop` ends it early, and the container is removed first. */
export const program = (say: Say) => {
  // Instead of Effect's own logger, which prints a cause with the tool's words and full paths.
  const started = line`The container service did not run, so it was started.`;
  const passedOver = Logger.make(({ message, cause }) => {
    if ([message].flat()[0] === started) return say(line`container: ${started}`);
    const error = Cause.squash(cause);
    if (Schema.is(Refused)(error)) say(line`container: passed over: ${troubleOf(error)}`);
  });
  const main = Effect.gen(function* () {
    // Nothing waits at a terminal, and an input that nobody ends is not waited for either.
    const login = process.stdin.isTTY
      ? undefined
      : yield* Effect.promise(() => text(process.stdin)).pipe(
          Effect.timeoutOption("2 minutes"),
          Effect.map(
            Option.getOrElse(() => {
              say(line`nobody ended the standard input within 2 minutes, so there is no login`);
              return undefined;
            }),
          ),
        );
    const { able, real, tool } = yield* Effect.promise(() => import("@kalfa/container/test/image"));
    if (!able) {
      say(line`FAILED: no container tool. Name one with KALFA_CONTAINER_TOOL=container`);
      return false;
    }
    const short = real ? named(basename(tool)) : line`docker`;
    say(
      real
        ? line`tool: ${short}`
        : line`tool: Docker, through a stand-in. This says nothing of Apple's`,
    );
    let image = process.argv[2];
    if (image === undefined) {
      say(line`image: building it. The first time takes some minutes`);
      const { buildClaude, NotBuilt } = yield* Effect.promise(
        () => import("./ClaudeImage.test-support.ts"),
      );
      const built = yield* Effect.tryPromise({
        try: () => buildClaude(`${NAME}:1`),
        catch: (cause) => (cause instanceof NotBuilt ? cause.step : undefined),
      }).pipe(Effect.result);
      if (Result.isFailure(built)) {
        if (built.failure !== undefined) {
          const [step, args] = BUILDS[built.failure];
          say(
            line`image: ${step} was not built. To see why, run this from the root of the checkout:`,
          );
          say(line`  ${short} build ${args}`);
        }
        say(line`FAILED: the image was not built. 0 of ${TURNS} turns were taken`);
        return false;
      }
      image = built.success;
    }
    return yield* check({ containers: yield* make({ tool }), image, login, say });
  });
  const running = Effect.runFork(
    main.pipe(Effect.provide([NodeServices.layer, Logger.layer([passedOver])])),
  );
  return {
    stop: () => void Effect.runFork(Fiber.interrupt(running)),
    passed: Effect.runPromise(Fiber.await(running)).then((exit) => {
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
        say(line`FAILED: the check itself broke with ${kindOf(Cause.squash(exit.cause))}`);
      return Exit.isSuccess(exit) && exit.value;
    }),
  };
};
