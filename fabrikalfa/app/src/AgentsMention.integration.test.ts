// A mention's turn in the real agents process, over its two real sockets (ticket 4191). The project is a stand-in that answers each call,
// and so are the container and the harness, so nothing here costs money.
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { computer, handshake, image, peer } from "@kalfa/agents/test/peer";
import { TurnAsk } from "@kalfa/os";
import { dial, listen } from "@kalfa/os/socket";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Option, Schedule, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { ChildProcessSpawner } from "effect/process";
import { Socket, SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { saying } from "./AgentsLines.ts";
import { agentsProcess } from "./AgentsProcess.ts";
import { every } from "./AgentsSocket.test-support.ts";
import { askAgents, serveProject } from "./AgentsSocket.ts";

const { token } = Agent.Reply.fields;
// A turn is named by its tool key, and the project takes no other name.
const { turn } = TurnAsk.fields;
const allowed = Arbitrary.map(every.allowed, ({ answer }) => ({
  ...(answer as object),
  harness: "first",
  up: true,
}));

/** Whoever summoned the agent named no model and no effort. */
const none = { typed: null, resolved: null };

it.live.prop(
  "Q1 over the sockets: a mention gets its words from the project alone, runs once, and the project reads back what the agent said",
  {
    given: every.issue,
    allowed,
    agent: Arbitrary.schema(Mac.Summoned),
    handOff: Arbitrary.schema(Schema.Struct({ token, turn })),
    n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  },
  ({ given, allowed, agent: drawn, handOff, n }) =>
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const path = mkdtempSync(join(tmpdir(), "mention-"));
          chmodSync(path, 0o700);
          return path;
        }),
        (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => process.umask(0o077)),
        (old) => Effect.sync(() => process.umask(old)),
      );
      const { origin: drew } = given.input as { readonly origin: Agent.Origin };
      // As the project names every session of a mention.
      const origin = { ...drew, work: { ...drew.work, role: "mention", job: "mention" } };
      const summoned: Mac.Summoned = {
        request: { ...drawn.request, harness: "first", model: none, effort: none },
        started: { ...drawn.started, id: origin.start },
        life: "up",
      };
      const reference = SecureRandom.uuidV4Unsafe();
      const words = "words-" + SecureRandom.uuidV4Unsafe();
      const text = "You were mentioned.";
      const heard: string[] = [];
      const sent: unknown[] = [];
      const away = () => Effect.fail("away");
      yield* serveProject(
        {
          admit: () => Effect.sync(() => (heard.push("admit"), Agent.Decision.cases.yes.make({}))),
          changed: () => Effect.never,
          record: () => Effect.void,
          words: (ask) =>
            Effect.sync(() => {
              expect(ask.reference).toBe(reference);
              heard.push("words");
              return words;
            }),
          lookup: (input) => Effect.succeed({ ...input, ...origin }),
          allowed: () => Effect.succeed(allowed as never),
          summoned: () => Effect.succeed(Option.some(summoned)),
          refuse: away,
          files: away,
          send: ({ message }) => Effect.sync(() => sent.push(message) > 0),
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)),
      );
      const agent = peer(n, [
        ...handshake(n),
        (wire) => {
          heard.push("prompt");
          wire.notify({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "I heard you" },
          });
          wire.respond({ stopReason: "end_turn" });
        },
      ]);
      yield* agentsProcess(
        folder,
        {
          containers: computer().process(),
          spec: { image },
          fill: () => () => Effect.void,
          unpublished: () => Effect.succeed("unread"),
          harnesses: { first: { harness: agent.row } },
        },
        {
          failure: () => Effect.void,
          other: Effect.die("another build"),
          away: Effect.void,
          stuck: Effect.void,
          // Short, so that no law waits for a real minute.
          waits: { cancel: "1 second", cost: "1 second" },
        },
      );
      const ask = yield* askAgents(Effect.void).pipe(
        Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
      );
      // The answer to the first call is lost, so the same mention comes twice.
      for (let i = 0; i < 2; i++) yield* ask.mention({ reference, origin, text });
      // Its id is nobody else's, and a prompt that nobody issued has no answer.
      const other = { ...origin, caller: origin.caller + "x" };
      expect(yield* Effect.flip(ask.mention({ reference, origin: other, text }))).toBeInstanceOf(
        NoSession,
      );
      const nobody = SecureRandom.uuidV4Unsafe();
      expect(yield* Effect.flip(ask.reply({ reference: nobody }))).toBeInstanceOf(NoSession);
      const { token, turn } = handOff;
      const prompt = {
        _tag: "prompt",
        agent: origin.work.agent,
        reference,
        token,
        turn: turn as Agent.Reply["turn"],
      } as const;
      const delivery = reference as Agent.Reply["delivery"];
      for (let i = 0; i < 2; i++) expect(yield* ask.call({ ...prompt, delivery })).toBe(true);
      yield* Effect.sync(() => sent.length).pipe(
        Effect.repeat({ until: (all) => all > 0, schedule: Schedule.spaced("20 millis") }),
      );
      expect(yield* ask.reply({ reference })).toEqual({
        reason: "end_turn",
        text: "I heard you",
        whole: true,
      });
      expect(heard).toEqual(["admit", "words", "prompt"]);
      const prompts = agent.calls.filter(({ method }) => method === "session/prompt");
      expect(prompts).toMatchObject([
        { params: { prompt: [{ type: "text", text: text + "\n\n" + words }] } },
      ]);
      const book = new DatabaseSync(join(folder, "agents.db"), { readOnly: true });
      const rows = JSON.stringify(book.prepare("SELECT * FROM ledger_entries").all());
      book.close();
      expect(rows).toContain(text);
      expect(rows).not.toContain(words);
    }).pipe(
      Effect.scoped,
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("no program runs here")),
      ),
    ),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it.live.prop(
  "Q6 over the sockets: a signed-out agent is told to the project by the mention's own name and said once, with no paid turn",
  {
    given: every.issue,
    allowed,
    agent: Arbitrary.schema(Mac.Summoned),
    handOff: Arbitrary.schema(Schema.Struct({ token, turn })),
    n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  },
  ({ given, allowed, agent: drawn, handOff, n }) =>
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const path = mkdtempSync(join(tmpdir(), "signed-out-"));
          chmodSync(path, 0o700);
          return path;
        }),
        (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => process.umask(0o077)),
        (old) => Effect.sync(() => process.umask(old)),
      );
      const { origin: drew } = given.input as { readonly origin: Agent.Origin };
      const origin = { ...drew, work: { ...drew.work, role: "mention", job: "mention" } };
      const summoned: Mac.Summoned = {
        request: { ...drawn.request, harness: "first", model: none, effort: none },
        started: { ...drawn.started, id: origin.start },
        life: "up",
      };
      const reference = SecureRandom.uuidV4Unsafe();
      const heard: string[] = [];
      const refused: unknown[] = [];
      const sent: unknown[] = [];
      const said: string[] = [];
      const away = () => Effect.fail("away");
      yield* serveProject(
        {
          admit: () => Effect.sync(() => (heard.push("admit"), Agent.Decision.cases.yes.make({}))),
          changed: () => Effect.never,
          record: () => Effect.void,
          words: () => Effect.sync(() => (heard.push("words"), "words")),
          lookup: (input) => Effect.succeed({ ...input, ...origin }),
          allowed: () => Effect.succeed(allowed as never),
          summoned: () => Effect.succeed(Option.some(summoned)),
          refuse: (told) => Effect.sync(() => void refused.push(told)),
          files: away,
          send: ({ message }) => Effect.sync(() => sent.push(message) > 0),
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.project)),
      );
      const agent = peer(n, [
        { protocolVersion: 1, agentCapabilities: { auth: { status: {} } } },
        { state: "unauthenticated" },
      ]);
      const says = saying((_state, { say }) => Effect.sync(() => void said.push(say)));
      yield* agentsProcess(
        folder,
        {
          containers: computer().process(),
          spec: { image },
          fill: () => () => Effect.void,
          unpublished: () => Effect.succeed("unread"),
          harnesses: { first: { harness: agent.row } },
        },
        {
          failure: says.failure,
          other: Effect.die("another build"),
          away: Effect.void,
          stuck: Effect.void,
          waits: { cancel: "1 second", cost: "1 second" },
        },
      );
      const ask = yield* askAgents(Effect.void).pipe(
        Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
      );
      yield* ask.mention({ reference, origin, text: "You were mentioned." });
      const { token, turn } = handOff;
      yield* ask.call({
        _tag: "prompt",
        agent: origin.work.agent,
        reference,
        token,
        turn: turn as Agent.Reply["turn"],
        delivery: reference as Agent.Reply["delivery"],
      });
      yield* Effect.sync(() => sent.length).pipe(
        Effect.repeat({ until: (all) => all > 0, schedule: Schedule.spaced("20 millis") }),
      );
      expect(refused).toEqual([
        { reference, why: "The agent did not start: it is not signed in to Claude." },
      ]);
      expect(said).toEqual([
        "An agent is not signed in to Claude, so it did not answer. This question is not tried again.",
      ]);
      expect(heard).toEqual([]);
      expect(agent.calls.filter(({ method }) => method.startsWith("session/"))).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("no program runs here")),
      ),
    ),
  { arbitrary: { runs: 2 } },
);
