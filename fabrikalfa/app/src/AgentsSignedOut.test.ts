// What the terminal of the agents process says when a harness is signed out, and that every other trouble keeps the line it had
// (ticket 4710). The real agents process runs against a stand-in project, both sockets in memory, with a scripted harness and
// containers. The project is told no reason, so the line under a post stays the one of a turn that never started.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { NoSession, SignedOut } from "@kalfa/agents";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { computer, image, peer } from "@kalfa/agents/test/peer";
import { Refused } from "@kalfa/container";
import { TurnAsk } from "@kalfa/os";
import { dial, listen } from "@kalfa/os/socket";
import { Arbitrary, Cause, Effect, Exit, Fiber, Option, Result, Schema, Scope } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { ChildProcessSpawner } from "effect/process";
import { Socket, SocketServer } from "effect/socket";
import { vi } from "vitest";

import { sockets } from "./AgentsCalls.ts";
import { saying } from "./AgentsLines.ts";
import { agentsProcess } from "./AgentsProcess.ts";
import { every, pass, settle, wire } from "./AgentsSocket.test-support.ts";
import { askAgents, serveProject } from "./AgentsSocket.ts";

const wires = vi.hoisted(() => new Map<string, { client: unknown; server: unknown }>());
vi.mock("@kalfa/os/socket", () => ({
  dial: (_folder: string, name: string) => wires.get(name)!.client,
  listen: (_folder: string, name: string) => wires.get(name)!.server,
}));
/** Both sockets in memory, under their names. */
const inMemory = Effect.forEach([sockets.project, sockets.agents], (name) =>
  Effect.map(wire, (on) => {
    wires.set(name, {
      client: on.client(Effect.service(Socket.Socket)),
      server: on.server(Effect.service(SocketServer.SocketServer)),
    });
  }),
);

/** The line of a signed-out agent. It says nothing of a later try, since a process that ends at once may get one. */
const SIGNED_OUT = "An agent is not signed in to Claude, and it did not answer.";
/** The lines a person read before this change, as main says them. */
const FAILED =
  "Something failed in the agents process. A prompt that waits is tried again by itself. If this line comes back, start the agents process again.";
const CONTAINER =
  "The container tool failed or took too long, or its answer was not understood. It is asked again by itself.";
const IMAGE =
  "The image in agents.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.";

type Reply = NonNullable<Parameters<typeof peer>[1]>[number];
type Link = Parameters<Extract<Reply, (...given: never[]) => unknown>>[0];
type Answers = Partial<Record<string, (link: Link) => void>>;
/** A harness that is signed in and answers. Each call is answered by its method. */
const harnessOf = (n: number, answers: Answers = {}) => {
  const works: Answers = {
    initialize: (link) =>
      link.respond({
        protocolVersion: 1,
        agentCapabilities: { auth: { status: {} }, sessionCapabilities: { resume: {} } },
      }),
    "auth/status": (link) => link.respond({ state: "authenticated" }),
    "session/new": (link) => link.respond({ sessionId: `remote-${n}` }),
    "session/resume": (link) => link.respond({}),
    "session/prompt": (link) => link.respond({ stopReason: "end_turn" }),
  };
  const harness: ReturnType<typeof peer> = peer(
    n,
    Array.from({ length: 40 }, () => (link: Link) => {
      const { method } = harness.calls.at(-1)!;
      (answers[method] ?? works[method])!(link);
    }),
  );
  return harness;
};
/** The two ways a harness says it before any prompt: when it is asked, and by refusing the session. */
const signedOut = {
  "when asked": {
    "auth/status": (link) => link.respond({ state: "unauthenticated" }),
  },
  "by refusing the session": {
    "session/new": (link) => link.reject(-32000),
    "session/resume": (link) => link.reject(-32000),
  },
} as const satisfies Record<string, Answers>;

/**
 * Waits for what a law is about. The process does real work beside the test clock, a file or a digest, and a slow computer takes its
 * time over it. So this waits in real time, and moves the test clock only for the turn's own waits: a little at once, and then a
 * second for each hundred rounds. In the ten seconds that is 25 of the clock at most, so the four waits of one turn and the next
 * stay under the two minutes after which a line is said again.
 */
const there = (what: string, done: () => boolean) =>
  Effect.gen(function* () {
    const limit = performance.now() + 10_000;
    for (let round = 1; !done(); round++) {
      if (performance.now() > limit) return yield* Effect.die("never came: " + what);
      yield* Effect.promise(() => new Promise((go) => setTimeout(go, 5)));
      yield* round <= 5 || round % 100 === 0 ? pass(1) : settle;
    }
  });

/** A call to the agents process, asked again while it is not there yet, with the same patience. */
const answered = <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    for (;;) {
      const open = yield* Effect.forkChild(Effect.result(call));
      yield* there("an answer to a call", () => open.pollUnsafe() !== undefined);
      const got = yield* Fiber.join(open);
      if (Result.isSuccess(got)) return got.success;
      if (got.failure._tag !== "AgentsUnavailable") return yield* Effect.fail(got.failure);
      yield* pass(1);
    }
  });

const { token } = Agent.Reply.fields;
const { turn } = TurnAsk.fields;
const draws = {
  given: every.issue,
  allowed: Arbitrary.map(every.allowed, ({ answer }) => ({
    ...(answer as object),
    harness: "first",
    up: true,
  })),
  agent: Arbitrary.schema(Mac.Summoned),
  handOff: Arbitrary.schema(Schema.Struct({ token, turn })),
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  how: Schema.Literals(["when asked", "by refusing the session"]),
};
const none = { typed: null, resolved: null };

type Drawn = {
  readonly given: { readonly input: unknown };
  readonly allowed: object;
  readonly agent: Mac.Summoned;
  readonly handOff: { readonly token: typeof token.Type; readonly turn: typeof turn.Type };
};
/** One folder of an agents process, a project that answers it, and what its person reads. */
const world = Effect.fnUntraced(function* ({ given, allowed, agent: drawn, handOff }: Drawn) {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "signed-out-"))),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  yield* inMemory;
  const { origin: drew } = given.input as { readonly origin: Agent.Origin };
  const origin = { ...drew, work: { ...drew.work, role: "mention", job: "mention" } };
  const summoned: Mac.Summoned = {
    request: { ...drawn.request, harness: "first", model: none, effort: none },
    started: { ...drawn.started, id: origin.start },
    life: "up",
  };
  /** What the project is told of a turn, and whether the person who asks still has the access. */
  const project = { heard: [] as string[], gone: false };
  const hears = <A>(what: string, answer: A) =>
    Effect.sync(() => {
      project.heard.push(what);
      return answer;
    });
  yield* serveProject(
    {
      admit: () => hears("admit", Agent.Decision.cases.yes.make({})),
      changed: () => Effect.never,
      record: () => Effect.void,
      words: () => Effect.succeed("words"),
      lookup: (input) => Effect.succeed({ ...input, ...origin }),
      allowed: () =>
        Effect.suspend(() =>
          project.gone ? Effect.fail(new NoSession()) : Effect.succeed(allowed as never),
        ),
      summoned: () => Effect.succeed(Option.some(summoned)),
      refuse: ({ why }) => hears("refuse: " + why, undefined),
      files: () => Effect.succeed(Option.none()),
      send: ({ receipt }) => hears("send: " + receipt.outcome, true),
    },
    () => Effect.void,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)));
  const said: string[] = [];
  const says = saying((_state, { say }) => Effect.sync(() => void said.push(say)));
  /** What the private log was handed, as the line writer gets it. */
  const causes: Cause.Cause<unknown>[] = [];
  const failure = (cause: Cause.Cause<unknown>) =>
    Effect.andThen(
      Effect.sync(() => void causes.push(cause)),
      says.failure(cause),
    );
  const signedOuts = () =>
    causes.flatMap(({ reasons }) =>
      reasons.flatMap((reason) =>
        reason._tag === "Fail" && Schema.is(SignedOut)(reason.error) ? [reason.error] : [],
      ),
    );
  const box = computer();
  /** How often a container was asked for. */
  let tries = 0;
  const containers = (refused = false) =>
    box.process((moment) =>
      Effect.suspend(() => {
        if (moment === "before make") tries++;
        return refused ? Effect.fail(new Refused({ reason: "failed", detail: "" })) : Effect.void;
      }),
    );
  /** One run of the agents process, and how to stop it. */
  const life = Effect.fnUntraced(function* (
    harness: ReturnType<typeof peer>,
    { runtime = containers(), spec = { image } } = {},
  ) {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    yield* agentsProcess(
      folder,
      {
        containers: runtime,
        spec,
        fill: () => () => Effect.void,
        unpublished: () => Effect.succeed("unread"),
        harnesses: { first: { harness: harness.row } },
      },
      {
        failure,
        other: says.other,
        away: says.away,
        stuck: says.stuck,
        waits: { cancel: "1 second", cost: "1 second" },
      },
    ).pipe(Scope.provide(scope));
    return () => Scope.close(scope, Exit.void);
  });
  const ask = yield* askAgents(Effect.void).pipe(
    Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
  );
  const call = (tag: "prompt" | "config", reference: string) => ({
    _tag: tag,
    agent: origin.work.agent,
    reference,
    token: { ...handOff.token, id: SecureRandom.uuidV4Unsafe() as typeof handOff.token.id },
    turn: SecureRandom.uuidV4Unsafe() as Agent.Reply["turn"],
    delivery: reference as Agent.Reply["delivery"],
  });
  /** The project asks for one mention's turn. `before` runs between the mention and the turn. */
  const mention = Effect.fnUntraced(function* (before: () => void = () => {}) {
    const reference = SecureRandom.uuidV4Unsafe();
    yield* answered(ask.mention({ reference, origin, text: "You were mentioned." }));
    before();
    yield* answered(ask.call(call("prompt", reference)));
  });
  /** The project asks for one change of the settings. */
  const setting = Effect.gen(function* () {
    const { reference } = yield* answered(
      ask.issue({ origin, request: { _tag: "config", model: "any" } }),
    );
    yield* answered(ask.call(call("config", reference)));
  });
  /**
   * Waits until the project has heard `what` this many times and the terminal holds this many lines. The line of a turn is said before
   * its end is sent, so by the end every line of the turn is there.
   */
  const reads = (what: string, { times = 1, lines = 1 } = {}) =>
    there(
      `${lines} of the terminal's lines, and the project hearing "${what}" ${times} times`,
      () => project.heard.filter((one) => one === what).length >= times && said.length >= lines,
    );
  /**
   * A turn that is held has no end to wait for. It is tried again a minute later, and that try cannot start before the one before it
   * has let go of the job, so by then every line of the first try is there.
   */
  const triedAgain = Effect.gen(function* () {
    yield* pass(60);
    yield* there("a second try for a container", () => tries > 1);
  });
  return { project, said, signedOuts, containers, life, mention, setting, reads, triedAgain };
});
const scripted = Effect.provideService(
  ChildProcessSpawner.ChildProcessSpawner,
  ChildProcessSpawner.make(() => Effect.die("no program runs here")),
);
// One try to shrink, and no more: with none a failure prints neither line, and each try of a line that never comes waits ten seconds.
const slow = { arbitrary: { runs: 2, maxShrinks: 1 }, timeout: 60_000 };

// Plants: mark no error as before the prompt; say the line each time; tell the project a sentence.
it.effect.prop(
  "a signed-out harness at a first start is said at the terminal once while it goes on, and the project is told no reason",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life(harnessOf(draw.n, signedOut[draw.how]));
      yield* w.mention();
      yield* w.reads("send: refused");
      expect(w.said).toEqual([SIGNED_OUT]);
      // The line under the post is written from these: a turn that was refused before any yes reads "could not start".
      expect(w.project.heard).toEqual(["send: refused"]);
      yield* w.mention();
      yield* w.reads("send: refused", { times: 2 });
      expect(w.said).toEqual([SIGNED_OUT]);
      yield* pass(180);
      yield* w.mention();
      yield* w.reads("send: refused", { times: 3, lines: 2 });
      expect(w.said).toEqual([SIGNED_OUT, SIGNED_OUT]);
      expect(w.project.heard).toEqual(["send: refused", "send: refused", "send: refused"]);
      // The exported error says what it said before: what was never sent is a note beside it, and none of its fields.
      expect(w.signedOuts()).toEqual([new SignedOut(), new SignedOut(), new SignedOut()]);
    }).pipe(Effect.scoped, scripted),
  slow,
);

it.effect.prop(
  "a signed-out harness at a reopening is said at the terminal",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const stop = yield* w.life(harnessOf(draw.n));
      yield* w.mention();
      yield* w.reads("send: ended", { lines: 0 });
      expect(w.said).toEqual([]);
      yield* stop();
      w.project.heard.length = 0;
      const again = harnessOf(draw.n, signedOut[draw.how]);
      yield* w.life(again);
      yield* w.mention();
      yield* w.reads("send: refused");
      expect(again.calls.map(({ method }) => method)).toContain("session/resume");
      expect(again.calls.map(({ method }) => method)).not.toContain("session/new");
      expect(w.said).toEqual([SIGNED_OUT]);
      // The restarted process may hand the first turn's saved answer over again.
      expect(w.project.heard.filter((what) => what !== "send: ended")).toEqual(["send: refused"]);
    }).pipe(Effect.scoped, scripted),
  slow,
);

type World = Effect.Success<ReturnType<typeof world>>;
const ends = (what: string) => (w: World) => w.reads(what);
const held = (why: keyof typeof Mac.words) => (w: World) =>
  Effect.andThen(w.reads("refuse: " + Mac.words[why]), w.triedAgain);
/** A harness that answers its first prompts and then loses its login, with the prompt it was just sent. */
const losesLogin = (n: number, after: number) => {
  let prompts = 0;
  return harnessOf(n, {
    "session/prompt": (link) =>
      ++prompts > after ? link.reject(-32000) : link.respond({ stopReason: "end_turn" }),
  });
};

/** Every other trouble: the line as main says it, what proves that its work is over, and how it happens. */
const others = {
  "a login that ends in the middle of a turn": [
    FAILED,
    ends("send: stuck"),
    (w: World, n: number) => Effect.andThen(w.life(losesLogin(n, 0)), w.mention()),
  ],
  "a login that ends a while after its prompt was sent": [
    FAILED,
    ends("send: stuck"),
    (w: World, n: number) =>
      Effect.gen(function* () {
        const sent: Link[] = [];
        yield* w.life(harnessOf(n, { "session/prompt": (link) => void sent.push(link) }));
        yield* w.mention();
        yield* there("the prompt at the harness", () => sent.length > 0);
        yield* pass(60);
        expect(w.said).toEqual([]);
        sent[0]!.reject(-32000);
      }),
  ],
  "a login that ends before a later turn of an open session": [
    FAILED,
    ends("send: stuck"),
    (w: World, n: number) =>
      Effect.gen(function* () {
        yield* w.life(losesLogin(n, 1));
        yield* w.mention();
        yield* w.reads("send: ended", { lines: 0 });
        expect(w.said).toEqual([]);
        yield* w.mention();
      }),
  ],
  "a change of the settings on a signed-out harness, which is no question": [
    FAILED,
    ends("send: refused"),
    (w: World, n: number) =>
      Effect.andThen(w.life(harnessOf(n, signedOut["when asked"])), w.setting),
  ],
  "a refused container": [
    CONTAINER,
    held("failed"),
    (w: World, n: number) =>
      Effect.andThen(w.life(harnessOf(n), { runtime: w.containers(true) }), w.mention()),
  ],
  "an image that is not the approved one": [
    IMAGE,
    held("image"),
    (w: World, n: number) =>
      Effect.andThen(
        w.life(harnessOf(n), { spec: { image: "kalfa-test:2@sha256:" + "b".repeat(64) } }),
        w.mention(),
      ),
  ],
  "a harness that ends at its start": [
    FAILED,
    ends("send: refused"),
    (w: World, n: number) =>
      Effect.andThen(
        w.life(harnessOf(n, { initialize: (link) => link.respond("eof") })),
        w.mention(),
      ),
  ],
  "access that is gone": [
    FAILED,
    ends("send: refused"),
    (w: World, n: number) =>
      Effect.andThen(
        w.life(harnessOf(n)),
        w.mention(() => void (w.project.gone = true)),
      ),
  ],
} as const;

// Plants: say the new line for every signed-out answer; mark a change of the settings too.
for (const [what, [line, over, happens]] of Object.entries(others))
  it.effect.prop(
    `${what} keeps the line it had`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        yield* happens(w, draw.n);
        yield* over(w);
        expect(w.said).toEqual([line]);
      }).pipe(Effect.scoped, scripted),
    slow,
  );
