/**
 * The live check of the Claude Code row: the shared suite, once, against the real harness in a container of its own. It takes
 * a login and eight turns, so a person starts it, and no test does with a real one. Run as a program:
 *
 *   <the login, as one JSON text> | KALFA_CONTAINER_TOOL=container node kalfa/agents/src/ClaudeCheck.test-support.ts
 *
 * from the root of the checkout. Node is started directly: a package manager around it ends it at the third Ctrl-C, and the
 * container stays. The login is what Claude Code keeps in `.credentials.json`, or in the keychain on a Mac. Without one the
 * check has to end as signed out, with no turn taken, so that is the free try to do first. An image that is already built,
 * as `name@sha256:...`, may follow the command.
 *
 * What it prints may be shown to anyone. It never holds a prompt, an answer, an error's message, a word of the container
 * tool, the login or a word of the account, and no full path of this computer.
 */
import { homedir } from "node:os";
import { basename } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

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

/** A word of the harness, if it is short and plain enough to be a name. Anything else is not repeated. */
const plain = (word: unknown) =>
  typeof word === "string" && /^[\w.:/[\]+-]{1,80}$/.test(word) ? word : undefined;
const named = (word: unknown) => plain(word) ?? "a name that is not printed";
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
const parsed = (line: string): Frame | undefined => {
  if (line.trim() === "") return;
  try {
    return read("any", JSON.parse(line));
  } catch {
    return;
  }
};

interface Turn {
  readonly number: number;
  model?: string;
  asked: number;
  /** How it ended, as it is printed. */
  end?: string;
  answered: boolean;
}

/** The row, with every line to and from the harness read on its way. It counts on the wire, so the suite cannot get past it. */
const watch = (row: Harness, say: (line: string) => void) => {
  const turns: Turn[] = [];
  const over = Deferred.makeUnsafe<void>();
  let why: string | undefined;
  let version: string | undefined;
  let mode: string | undefined;
  let models: string | undefined;
  let refused: string | undefined;
  /** From here no prompt is sent. The first reason stays. */
  const stop = (reason: string) => {
    why ??= reason;
  };
  /** The same, and the suite ends at once. */
  const halt = (reason: string) => {
    stop(reason);
    Deferred.doneUnsafe(over, Effect.void);
  };
  const write = (turn: Turn, end: string) => {
    if (turn.end !== undefined) return;
    turn.end = end;
    say(
      `turn ${turn.number} of ${TURNS}: ${turn.model ?? "no model named"}, ${end}, ` +
        `${turn.asked} permission request${turn.asked === 1 ? "" : "s"}`,
    );
  };

  const started = (result: unknown) => {
    version = plain(read("started", result)?.agentInfo.version);
  };
  const opened = (result: unknown) => {
    const options = read("options", result)?.configOptions ?? [];
    const offers = options.find(({ category }) => category === "model")?.options ?? [];
    models = offers.map((offer) => named(read("offer", offer)?.value)).join(", ");
    const word =
      options.find(({ id }) => id === "mode")?.currentValue ??
      read("modes", result)?.modes.currentModeId;
    mode = word === undefined ? undefined : named(word);
    if (word !== "default")
      halt(
        mode === undefined
          ? "the harness did not say in which mode a session starts"
          : `a session starts in the mode "${mode}" and not in "default", so Claude would not ask for permission`,
      );
  };
  const answered = (turn: Turn, { result, error }: Frame) => {
    turn.answered = true;
    const reason = read("ended", result)?.stopReason;
    if (reason !== undefined) {
      const usage = read("used", result)?.usage;
      const { inputTokens = null, outputTokens = null } = usage ?? {};
      const { cachedReadTokens = null, cachedWriteTokens = null } = usage ?? {};
      const tokens = usage
        ? `input ${inputTokens}, output ${outputTokens}, cached read ${cachedReadTokens}, cached write ${cachedWriteTokens}`
        : "null";
      return write(turn, `ended with ${named(reason)}, tokens: ${tokens}`);
    }
    if (error === undefined) {
      write(turn, "ended with an answer that does not fit the protocol");
      return stop(`the answer to turn ${turn.number} does not fit the protocol`);
    }
    const code = read("code", error)?.code;
    const kind = read("kind", error)?.data.errorKind;
    const what = `error ${code ?? "without a code"}${kind === undefined ? "" : ` (${named(kind)})`}`;
    write(turn, `failed with ${what}`);
    stop(
      code === -32000
        ? `the harness said at turn ${turn.number} that it is signed out`
        : `the harness answered turn ${turn.number} with ${what}`,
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
        halt("a ninth turn was asked for, and it was not sent");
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
      write(turn, "stopped");
      halt(`turn ${turn.number} was answered by ${turn.model} and not by ${MODEL}`);
    };
    const gone = () => {
      if (!turn) return;
      write(turn, "no answer, since the harness ended");
      stop(`the harness ended in the middle of turn ${turn.number}`);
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
            for (const line of said(next.value)) {
              const frame = parsed(line);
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
          for (const line of told(bytes)) {
            const frame = parsed(line);
            if (!frame) throw new Error("a line that cannot be read");
            sent(frame);
            await writer.write(encoder.encode(line + "\n"));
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
      if (!turns.every((turn) => turn.answered)) stop("a turn did not end");
      for (const turn of turns) write(turn, "not ended");
    },
    now: () => ({ why, version, mode, models, refused }),
  };
};
type Watched = ReturnType<typeof watch>;

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
/** A path of this computer has its owner's name in it. */
const safe = (line: string) => line.replaceAll(ROOT, "").replaceAll(homedir(), "~");
/** What went wrong with the container, without a word of its tool: only which step it was and how it ended. */
const troubleOf = ({ message, detail }: Refused) => {
  const [step] =
    /^(?:[a-z]+|a guest's program) ended with -?\d+|^[a-z]+: (?:took too long|printed too much|ended without an answer)$|^[a-z' ]+$/.exec(
      detail,
    ) ?? [];
  return message.slice(0, -` (${detail})`.length) + (step === undefined ? "" : ` (${step})`);
};
/** The kind of a failure, without a word of what it says. */
const kindOf = (error: unknown): string => {
  if (Schema.is(HarnessFailed)(error)) return `HarnessFailed at "${error.operation}"`;
  if (Schema.is(NotOffered)(error)) return `NotOffered for the ${error.option}`;
  if (error instanceof Error) {
    const tag = "_tag" in error ? error._tag : error.name;
    return named(tag);
  }
  return "an unknown error";
};
/** Where a defect of ours came from. Its message may hold anything, so only the places are said. */
const placesOf = (defect: unknown) =>
  defect instanceof Error
    ? (defect.stack ?? "")
        .split("\n")
        .filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line))
        .slice(0, 5)
        .map((line) => "  " + safe(line.trim()))
    : [];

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
  const refusedModel = `the harness did not take the model "${MODEL}"`;
  if (Result.isSuccess(outcome)) {
    const session = outcome.success;
    if (!session) return `the harness opened no session within ${Duration.format(FIRST)}`;
    if (session.model.resolved !== MODEL) return refusedModel;
    if (session.effort.resolved !== EFFORT)
      return `the harness did not take the effort "${EFFORT}"`;
    return;
  }
  const error = outcome.failure;
  if (Schema.is(SignedOut)(error))
    return hasLogin
      ? "the harness is signed out, although a login was given: it is too old, or not the one Claude Code keeps"
      : "the harness is signed out, and no login came over standard input";
  if (Schema.is(NotOffered)(error))
    return error.option === "model"
      ? `the account is not offered the model "${MODEL}" (offered: ${models || "nothing"})`
      : `the harness does not offer the effort "${EFFORT}" for the model "${MODEL}"`;
  if (Schema.is(HarnessFailed)(error) && error.operation === "set")
    return refused === EFFORT ? `the harness did not take the effort "${EFFORT}"` : refusedModel;
  return `no session opened: ${kindOf(error)}`;
});

export interface Given {
  readonly containers: Containers;
  /** The image of `../claude/Containerfile`, as `name@sha256:...`. */
  readonly image: string;
  /** One JSON text, or nothing for a run that is signed out. */
  readonly login?: string | undefined;
  /** Hears each line of the record as soon as it is known. */
  readonly say: (line: string) => void;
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
  if (!login) return { no: "the login is not the JSON text that Claude Code keeps" };
  const { refreshToken: _, ...claudeAiOauth } = login.claudeAiOauth;
  const { expiresAt } = claudeAiOauth;
  const now = yield* Clock.currentTimeMillis;
  if (typeof expiresAt === "number" && expiresAt - now < Duration.toMillis(LASTS))
    return {
      no: `the login has ended, or ends in less than ${Duration.toMinutes(LASTS)} minutes. Use Claude Code once on this computer, and take the login again`,
    };
  return { login: JSON.stringify({ claudeAiOauth }) };
});

/** How a person removes what a run left. */
const byHand = ["delete --force", "volume delete", "network delete"].map(
  (kind) => `  container ${kind} ${NAME}`,
);

/** One run. It answers whether all of it passed, and has said why where it did not. It leaves no container. */
export const check = ({ containers, image, login: given, say, suite = Test.suite }: Given) => {
  const watched = watch(Claude.row(), say);
  const { turns } = watched;
  const count = () => `${turns.length} of ${TURNS} turns were taken`;
  const spec = Schema.is(Spec.fields.image)(image)
    ? Spec.make({ name: NAME, labels: { "kalfa.check": "claude" }, image })
    : undefined;
  const refused = (error: Refused) => `the container did not start: ${troubleOf(error)}`;

  const inside = Effect.fnUntraced(function* (guest: Guest, login: string | undefined) {
    if (login !== undefined) yield* bash(guest, SIGN_IN, login);
    yield* bash(guest, "mkdir work");
    const [program] = Claude.command;
    const version = yield* bash(guest, `[ -x ${program} ] && node --version`).pipe(
      Effect.map((bytes) => plain(new TextDecoder().decode(bytes).trim())),
      Effect.orElseSucceed(() => undefined),
    );
    if (version === undefined)
      return "the image has no adapter at the path the row starts, or its Node does not run";
    say(`container: open, with Node ${version}`);
    const law = yield* Effect.gen(function* () {
      const early = yield* ready(watched, login !== undefined);
      const { version = "not said", mode } = watched.now();
      say(`harness: version ${version}${mode === undefined ? "" : `, mode ${mode}`}`);
      if (early !== undefined) return early;
      const outcome = yield* suite(subject).pipe(
        Effect.exit,
        Effect.raceFirst(Effect.as(watched.over, undefined)),
      );
      watched.finish();
      if (!outcome || Exit.isSuccess(outcome)) {
        if (outcome) say("laws: all passed");
        return;
      }
      const error = Option.getOrUndefined(Cause.findErrorOption(outcome.cause));
      if (error) {
        const line = `the law "${error.law}" failed with ${error.cause === undefined ? "LawFailed" : kindOf(error.cause)}`;
        say("laws: " + line);
        return line;
      }
      const defect = Cause.squash(outcome.cause);
      say(`laws: the suite broke with ${kindOf(defect)}`);
      for (const line of placesOf(defect)) say(line);
      return "the suite broke";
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
    if (silent) return `turn ${silent.number} did not say which model answered`;
    return turns.length === TURNS ? undefined : "the suite took too few turns";
  });

  return Effect.gen(function* () {
    say(`Claude Code: at most ${TURNS} turns, on the model "${MODEL}" with the effort "${EFFORT}"`);
    if (!spec) {
      say("FAILED: the image has to be given as name@sha256:... Nothing was started");
      return false;
    }
    const { login, no } = given?.trim() ? yield* loginFor(given) : {};
    if (no !== undefined) {
      say(`FAILED: ${no}. Nothing was started. ${count()}`);
      return false;
    }
    say(`image: ${image}`);
    say(`login: ${login === undefined ? "none" : "given, without its refresh token"}`);
    let why: string | undefined = "it was interrupted";
    let stays = false;
    /** Its container, its volume with the login, and its network. */
    const remove = containers.remove(spec).pipe(
      Effect.retry({ times: 2 }),
      Effect.andThen(containers.find(spec.labels)),
      Effect.mapError(troubleOf),
      Effect.flatMap((left) =>
        left.length === 0 ? Effect.void : Effect.fail("it is still there"),
      ),
    );
    const last = Effect.sync(() => {
      if (why === undefined && !stays) return say(`PASSED: ${count()}, all on ${MODEL}`);
      const reasons = [
        ...(why === undefined ? [] : [why]),
        ...(stays ? ["the container stays"] : []),
      ];
      say(`FAILED: ${reasons.join(", and ")}. ${count()}`);
    });
    yield* Effect.acquireUseRelease(
      containers.remove(spec),
      () =>
        containers.make(spec).pipe(
          Effect.andThen(
            Effect.scoped(Effect.flatMap(containers.open(spec), (guest) => inside(guest, login))),
          ),
          Effect.catchTag("ContainerRefused", (error) => Effect.succeed(refused(error))),
          Effect.tapDefect((defect) =>
            Effect.sync(() => {
              why = `the check itself broke with ${kindOf(defect)}`;
              for (const line of placesOf(defect)) say(line);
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
            onSuccess: () => say("container: removed, with its volume and its network"),
            onFailure: (trouble) => {
              stays = true;
              say(`container: NOT removed: ${trouble}`);
              say("  its volume may hold a login. Run the check again, or remove it by hand:");
              byHand.forEach(say);
            },
          }),
          Effect.andThen(Effect.sync(watched.finish)),
          Effect.andThen(last),
        ),
    ).pipe(
      Effect.catchTag("ContainerRefused", (error) =>
        Effect.sync(() => {
          say("container: what an earlier run left is NOT removed, and it may hold a login");
          say("  Run the check again, or remove it by hand:");
          byHand.forEach(say);
          say(`FAILED: what an earlier run left is not removed: ${troubleOf(error)} ${count()}`);
        }),
      ),
      Effect.catchDefect(() => Effect.void),
    );
    return why === undefined && !stays;
  });
};

if (import.meta.main) {
  const say = (line: string) => console.log(safe(line));
  // Instead of Effect's own logger, which prints a cause with the tool's words and full paths.
  const passedOver = Logger.make(({ cause }) => {
    const error = Cause.squash(cause);
    say(
      `container: passed over: ${Schema.is(Refused)(error) ? troubleOf(error) : "a line of the log"}`,
    );
  });
  // Whoever reads this may be gone, and the container still has to go.
  process.stdout.on("error", () => {});
  const main = Effect.gen(function* () {
    // Nothing waits at a terminal, and an input that nobody ends is not waited for either.
    const login = process.stdin.isTTY
      ? undefined
      : yield* Effect.promise(() => text(process.stdin)).pipe(
          Effect.timeoutOption("2 minutes"),
          Effect.map(
            Option.getOrElse(() => {
              say("nobody ended the standard input within 2 minutes, so there is no login");
              return undefined;
            }),
          ),
        );
    const { able, real, tool } = yield* Effect.promise(() => import("@kalfa/container/test/image"));
    if (!able) {
      say("FAILED: no container tool. Name one with KALFA_CONTAINER_TOOL=container");
      return false;
    }
    say(
      real
        ? `tool: ${basename(tool)}`
        : "tool: Docker, through a stand-in. This says nothing of Apple's",
    );
    let image = process.argv[2];
    if (image === undefined) {
      say("image: building it. The first time takes some minutes");
      const { buildClaude } = yield* Effect.promise(() => import("./ClaudeImage.test-support.ts"));
      const built = yield* Effect.tryPromise({
        try: () => buildClaude(`${NAME}:1`),
        // The command that failed, and not what it said.
        catch: (cause) =>
          cause instanceof Error && "cmd" in cause ? String(cause.cmd) : undefined,
      }).pipe(Effect.result);
      if (Result.isFailure(built)) {
        if (built.failure !== undefined) {
          say("image: this failed. Run it by hand from the root of the checkout to see why:");
          say("  " + built.failure);
        }
        say(`FAILED: the image was not built. 0 of ${TURNS} turns were taken`);
        return false;
      }
      image = built.success;
    }
    return yield* check({ containers: yield* make({ tool }), image, login, say });
  });
  const running = Effect.runFork(
    main.pipe(Effect.provide([NodeServices.layer, Logger.layer([passedOver])])),
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      say("stopping: the container is removed first");
      Effect.runFork(Fiber.interrupt(running));
    });
  const exit = await Effect.runPromise(Fiber.await(running));
  if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
    say(`FAILED: the check itself broke with ${kindOf(Cause.squash(exit.cause))}`);
  process.exit(Exit.isSuccess(exit) && exit.value ? 0 : 1);
}
