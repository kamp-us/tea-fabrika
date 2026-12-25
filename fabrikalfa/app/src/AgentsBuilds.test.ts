// The two sockets between the project and the agents process while the two are of different builds, with the real end on each side
// (ticket 4710: the sentence of a signed-out agent makes a new build). The other build is main's, by its own name. Both sockets are
// in memory: the wire of the socket laws stands where the two files would. The harness and the containers are scripts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { computer, handshake, image, peer } from "@kalfa/agents/test/peer";
import * as Memory from "@kalfa/ledger/memory";
import { TurnAsk } from "@kalfa/os";
import { dial, listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Exit, Fiber, Option, Result, Schema, Scope } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { ChildProcessSpawner } from "effect/process";
import { Socket, SocketServer } from "effect/socket";
import { vi } from "vitest";

import { sockets, version } from "./AgentsCalls.ts";
import { world } from "./AgentsHost.test-support.ts";
import { lines, saying } from "./AgentsLines.ts";
import { agentsProcess } from "./AgentsProcess.ts";
import { every, pass, until, wire } from "./AgentsSocket.test-support.ts";
import { askAgents, serveAgents, serveProject } from "./AgentsSocket.ts";

const wires = vi.hoisted(() => new Map<string, { client: unknown; server: unknown }>());
vi.mock("@kalfa/os/socket", () => ({
  dial: (_folder: string, name: string) => wires.get(name)!.client,
  listen: (_folder: string, name: string) => wires.get(name)!.server,
}));

/** pinned: `version` as main computes it from its own files at 8c089939c, whose sentence list has no signed-out one. */
const MAIN = "6ccd37761ebfc3939c79af251b83c9fb7c7516f67e5b9f796630aff40b309a21";

/** Both sockets under their names. Until `match`, each end hears main's name wherever the other end says this build's. */
const between = Effect.gen(function* () {
  let differ = true;
  const each = yield* Effect.forEach([sockets.project, sockets.agents], (name) =>
    Effect.map(wire, (on) => {
      on.asked = on.answered = (line, give) => give(differ ? line.replaceAll(version, MAIN) : line);
      wires.set(name, {
        client: on.client(Effect.service(Socket.Socket)),
        server: on.server(Effect.service(SocketServer.SocketServer)),
      });
      return on;
    }),
  );
  /** Only a new connection says another name. */
  return () => {
    differ = false;
    for (const on of each) on.cut();
  };
});

/** One try of a call, as it comes back. */
const tried = <A, E>(call: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const open = yield* Effect.forkChild(Effect.result(call));
    yield* pass(2);
    expect(open.pollUnsafe()).toBeDefined();
    return yield* Fiber.join(open);
  });

const { token } = Agent.Reply.fields;
const { turn } = TurnAsk.fields;
const allowed = Arbitrary.map(every.allowed, ({ answer }) => ({
  ...(answer as object),
  harness: "first",
  up: true,
}));
const none = { typed: null, resolved: null };

// Plants: let a call of another build through; take "ask again" as a no; do not say that the builds differ.
it.effect.prop(
  "W4 against main's project, this agents process gets no work and says to start both from one build, and then runs the same mention once",
  {
    given: every.issue,
    allowed,
    agent: Arbitrary.schema(Mac.Summoned),
    handOff: Arbitrary.schema(Schema.Struct({ token, turn })),
    n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
    signedIn: Schema.Boolean,
  },
  ({ given, allowed, agent: drawn, handOff, n, signedIn }) =>
    Effect.gen(function* () {
      expect(MAIN).not.toBe(version);
      const folder = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), "builds-"))),
        (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
      );
      const match = yield* between;
      const { origin: drew } = given.input as { readonly origin: Agent.Origin };
      const origin = { ...drew, work: { ...drew.work, role: "mention", job: "mention" } };
      const summoned: Mac.Summoned = {
        request: { ...drawn.request, harness: "first", model: none, effort: none },
        started: { ...drawn.started, id: origin.start },
        life: "up",
      };
      const reference = SecureRandom.uuidV4Unsafe();
      // The stand-in project notes every call that reaches it.
      const heard: string[] = [];
      const hears = <A>(what: string, answer: A) =>
        Effect.sync(() => {
          heard.push(what);
          return answer;
        });
      yield* serveProject(
        {
          admit: () => hears("admit", Agent.Decision.cases.yes.make({})),
          changed: () => Effect.never,
          record: (report) => hears("record " + report._tag, undefined),
          words: () => hears("words", "words"),
          lookup: (input) => hears("lookup", { ...input, ...origin }),
          allowed: () => hears("allowed", allowed as never),
          summoned: () => hears("summoned", Option.some(summoned)),
          refuse: (told) =>
            hears("refuse: " + (told.reference === reference ? told.why : "another"), undefined),
          files: () => hears("files", Option.none()),
          send: ({ receipt }) =>
            hears(
              "send: " + receipt.outcome + (receipt.token.id === handOff.token.id ? "" : " other"),
              true,
            ),
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)),
      );
      const harness = peer(
        n,
        signedIn
          ? [...handshake(n), (link) => link.respond({ stopReason: "end_turn" })]
          : [
              { protocolVersion: 1, agentCapabilities: { auth: { status: {} } } },
              { state: "unauthenticated" },
            ],
      );
      const said: string[] = [];
      const says = saying((_state, { say }) => Effect.sync(() => void said.push(say)));
      const box = computer();
      /** One run of the agents process, and how to stop it. */
      const life = Effect.gen(function* () {
        const scope = yield* Scope.make();
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
        yield* agentsProcess(
          folder,
          {
            containers: box.process(),
            spec: { image },
            fill: () => () => Effect.void,
            unpublished: () => Effect.succeed("unread"),
            harnesses: { first: { harness: harness.row } },
          },
          {
            failure: says.failure,
            other: says.other,
            away: says.away,
            stuck: says.stuck,
            waits: { cancel: "1 second", cost: "1 second" },
          },
        ).pipe(Scope.provide(scope));
        return () => Scope.close(scope, Exit.void);
      });
      const stop = yield* life;
      const ask = yield* askAgents(Effect.void).pipe(
        Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
      );
      const mention = { reference, origin, text: "You were mentioned." };
      const prompt = {
        _tag: "prompt",
        agent: origin.work.agent,
        reference,
        token: handOff.token,
        turn: handOff.turn as Agent.Reply["turn"],
        delivery: reference as Agent.Reply["delivery"],
      } as const;

      // The project goes on asking for a minute. Every try is "ask again", which saves no refusal.
      const again = { failure: { _tag: "AgentsUnavailable" } };
      for (let i = 0; i < 3; i++) {
        expect(yield* tried(ask.mention(mention))).toMatchObject(again);
        expect(yield* tried(ask.call(prompt))).toMatchObject(again);
        yield* pass(20);
      }
      // No call crossed either way, so no turn started, nothing was paid and nothing is saved as final.
      expect(heard).toEqual([]);
      expect(harness.calls).toEqual([]);
      expect(said).toEqual([lines.other]);

      // The person stops both and starts them from one build.
      yield* stop();
      match();
      yield* life;
      const turns = () => heard.filter((what) => /^(admit|words|record|refuse|send)/u.test(what));
      const asks = Effect.gen(function* () {
        expect(yield* until(ask.mention(mention))).toEqual(Result.succeed(undefined));
        expect(yield* until(ask.call(prompt))).toEqual(Result.succeed(true));
      });
      yield* asks;
      for (let i = 0; i < 60 && !turns().some((what) => what.startsWith("send")); i++)
        yield* pass(1);
      yield* pass(5);
      const once = turns();
      expect(once).toEqual(
        signedIn
          ? ["admit", "words", "record ended", "record cost", "send: ended"]
          : ["refuse: " + Mac.words.signedOut, "send: refused"],
      );
      // Both asks come again, as after a lost answer. Nothing is admitted, said, paid or refused a second time. The saved end may be
      // handed over again, under the same token.
      yield* asks;
      yield* pass(120);
      expect(
        turns()
          .slice(once.length)
          .filter((what) => what !== once.at(-1)),
      ).toEqual([]);
      const prompts = harness.calls.filter(({ method }) => method === "session/prompt");
      expect(prompts).toHaveLength(signedIn ? 1 : 0);
    }).pipe(
      Effect.scoped,
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("no program runs here")),
      ),
    ),
  { arbitrary: { runs: 4 }, timeout: 60_000 },
);

const Mentioned = Schema.Struct({ ...Agent.Mention.fields, _tag: Schema.Literal("mention") });
type Call = Parameters<Agent.Turns["Service"]["call"]>[0];

// Plants: take "ask again" as a no; save the mention as a turn that never starts while the other end gives no answer.
it.effect.prop(
  "W4 against main's agents process, the project keeps a mention waiting with nothing saved, and then hands it over once",
  { given: every.issue, mention: Arbitrary.schema(Mentioned), text: Schema.NonEmptyString },
  ({ given, mention, text }) =>
    Effect.gen(function* () {
      const match = yield* between;
      const { origin } = given.input as { readonly origin: Agent.Origin };
      const reference = SecureRandom.uuidV4Unsafe();
      const named = { ...origin, caller: origin.caller as typeof Process.Name.Type };
      const w = yield* world({
        mentions: {
          ask: () => Effect.succeed({ origin: named, text }),
          answer: () => Effect.die("no answer yet"),
          signedOut: () => Effect.die("no harness was asked"),
        },
      });
      yield* w.open();
      const asked: unknown[] = [];
      const never = () => Effect.die("not asked");
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: never,
          mention: (one) => Effect.sync(() => void asked.push(one)),
          reply: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      const by = { agent: origin.work.agent, delivery: reference, reference };
      const step = yield* Effect.forkChild(w.turns.call({ ...mention, ...by } as Call));
      yield* pass(90);
      expect(step.pollUnsafe()).toBeUndefined();
      expect(asked).toEqual([]);
      expect(w.recorded).toEqual([]);

      match();
      for (let i = 0; i < 20 && !step.pollUnsafe(); i++) yield* pass(1);
      expect(step.pollUnsafe()).toEqual(Exit.succeed(true));
      yield* pass(60);
      expect(asked).toEqual([{ reference, origin, text }]);
      expect(w.recorded).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(Memory.layer())),
  { arbitrary: { runs: 4 }, timeout: 60_000 },
);
