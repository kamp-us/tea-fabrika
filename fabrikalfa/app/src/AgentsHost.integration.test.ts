// What the project's side of its agents process says over the two real sockets, before and after its project is open (ticket 4422).
// The project behind it is a stand-in: a Ledger in memory and an open that the law ends.
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { AgentId, AgentName, HumanId } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { TurnRefused } from "@kalfa/os";
import { listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Exit, Fiber, Option, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { world } from "./AgentsHost.test-support.ts";
import { every, pass } from "./AgentsSocket.test-support.ts";
import { serveAgents } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";

const layer = Memory.layer();
const few = { arbitrary: { runs: 3 } };

it.live.prop(
  "H1 while a project opens, it says which session a prompt is for, and a cost waits until it is open",
  { lookup: every.lookup, record: every.record },
  (drawn) =>
    Effect.gen(function* () {
      const w = yield* world();
      const prompt = drawn.lookup.input as Parameters<typeof w.ask.lookup>[0];
      const { start, work, caller } = drawn.lookup.answer as Agent.Origin;
      const mine = { start, caller, work: { ...work, agent: prompt.agent } };
      expect(yield* Effect.flip(w.ask.lookup(prompt))).toBeInstanceOf(NoSession);
      yield* w.on(w.files.prompt({ reference: prompt.reference, ...mine }));
      expect(yield* w.ask.lookup(prompt)).toEqual({ ...prompt, ...mine });
      // Another agent gets nothing with this reference.
      const other = AgentId.make(prompt.agent + "x");
      expect(yield* Effect.flip(w.ask.lookup({ ...prompt, agent: other }))).toBeInstanceOf(
        NoSession,
      );
      const cost = yield* Effect.forkChild(
        w.ask.record(drawn.record.input as Parameters<typeof w.ask.record>[0]),
      );
      yield* Effect.sleep("300 millis");
      expect(w.recorded).toEqual([]);
      yield* w.open();
      yield* Fiber.join(cost);
      expect(w.recorded).toEqual([drawn.record.input]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

/** The project's rows give a process as the caller. These laws carry any caller, also one that is no process name. */
const named = ({ caller, ...origin }: Agent.Origin) => ({
  ...origin,
  caller: caller as typeof Process.Name.Type,
});

for (const open of [false, true])
  it.effect.prop(
    (open ? "H5 once the project is open" : "H2 while the project opens") +
      ", a turn waits for the agents process however long that is away, and gets there once, by itself",
    // A mention and its answer have calls of their own.
    { call: every.call, given: every.issue, said: every.reply },
    ({ call, given, said }) =>
      Effect.gen(function* () {
        const operation = call.input as Parameters<typeof w.turns.call>[0];
        const { reference } = operation;
        const { origin } = given.input as { readonly origin: Agent.Origin };
        const text = "You were mentioned.";
        const w = yield* world({
          mentions: {
            ask: () => Effect.succeed({ origin: named(origin), text }),
            answer: () => Effect.void,
          },
        });
        if (open) yield* w.open();
        const turn = yield* Effect.forkChild(w.turns.call(operation));
        // Fixed: longer than the waits before all restarts of the installed agent program, 71 seconds, with all their tries.
        yield* pass(90);
        expect(turn.pollUnsafe()).toBeUndefined();
        const asked: unknown[] = [];
        const never = () => Effect.die("not asked");
        yield* serveAgents(
          {
            call: (operation) =>
              Effect.sync(() => {
                asked.push(operation);
                return true;
              }),
            retire: never,
            issue: never,
            mention: (one) => Effect.sync(() => void asked.push(one)),
            reply: (one) =>
              Effect.sync(() => {
                asked.push(one);
                return said.answer as Agent.Answer;
              }),
            resume: never,
          },
          () => Effect.void,
        ).pipe(
          Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
        );
        for (let left = 200; left > 0 && !turn.pollUnsafe(); left--) yield* pass(1);
        expect(turn.pollUnsafe()).toEqual(Exit.succeed(true));
        yield* pass(5);
        const own = { mention: { reference, origin, text }, reply: { reference } };
        const { _tag } = operation;
        expect(asked).toEqual([_tag === "mention" || _tag === "reply" ? own[_tag] : operation]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    few,
  );

it.effect.prop(
  "H6 a prompt waits for its name however long the agents process is away",
  { given: every.issue },
  ({ given }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const { origin, request } = given.input as Record<"origin" | "request", never>;
      const issued = yield* Effect.forkChild(w.issue(origin, request));
      yield* pass(90);
      expect(issued.pollUnsafe()).toBeUndefined();
      const never = () => Effect.die("not asked");
      const answer = given.answer as { readonly reference: string };
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: () => Effect.succeed(answer),
          mention: never,
          reply: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      for (let left = 200; left > 0 && !issued.pollUnsafe(); left--) yield* pass(1);
      expect(issued.pollUnsafe()).toEqual(Exit.succeed(answer));
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.effect.prop(
  "H7 whoever stops an agent never waits for an agents process that is away, and that process hears of the stop once it is back",
  { given: every.retire },
  ({ given }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const { start, how } = given.input as { start: typeof Process.Id.Type; how: "stop" | "kill" };
      const retired = yield* Effect.forkChild(w.turns.retire(start, how));
      yield* pass(1);
      expect(retired.pollUnsafe()).toEqual(Exit.void);
      yield* pass(90);
      const heard: unknown[] = [];
      const never = () => Effect.die("not asked");
      yield* serveAgents(
        {
          call: never,
          retire: (one) => Effect.sync(() => void heard.push(one)),
          issue: never,
          mention: never,
          reply: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      for (let left = 200; left > 0 && !heard.length; left--) yield* pass(1);
      yield* pass(5);
      expect(heard).toEqual([given.input]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H3 an answer for an agent that never started is a no, and only once the project is open",
  { send: every.send },
  ({ send }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const sent = yield* Effect.forkChild(
        w.ask.send(send.input as Parameters<typeof w.ask.send>[0]),
      );
      yield* w.up();
      yield* Effect.sleep("300 millis");
      expect(sent.pollUnsafe()).toBeUndefined();
      yield* w.open();
      expect(yield* Fiber.join(sent)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H4 an answer goes to its agent, also when that one is only down for now. One it does not take is asked again, and only one whose name another agent has gets a no",
  {
    send: every.send,
    started: Arbitrary.schema(Agent.Receipt),
    life: Arbitrary.schema(Schema.Literals(["down", "deaf", "over"])),
  },
  ({ send, started, life }) =>
    Effect.gen(function* () {
      const takes = life !== "deaf";
      const other = life === "over" ? Process.Id.make(SecureRandom.uuidV4Unsafe()) : undefined;
      const reply = send.input as Parameters<typeof w.ask.send>[0];
      const { agent } = reply.receipt.work;
      const [human, name] = [HumanId.make("member"), AgentName.make("scout")];
      const none = { typed: null, resolved: null };
      const id = EntryId.make(agent);
      const ledger = yield* Ledger;
      const request = { project, name, harness: "first", model: none, effort: none };
      yield* ledger.append("agents/requests", id, {
        type: "requested",
        body: { ...request, human, agent },
      });
      yield* ledger.append("agents/summons", id, {
        type: "summoned",
        body: { ...started, agent, name: human + "/" + name },
      });
      const w = yield* world({ takes });
      yield* w.open(other);
      const sent = yield* Effect.result(w.ask.send(reply));
      expect(w.offered).toEqual(other ? [] : [reply.receipt.token.id]);
      if (other || takes) expect(sent).toEqual(Result.succeed(!other));
      else expect(Result.isFailure(sent) && sent.failure._tag).toBe("AgentsUnavailable");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 12 } },
);

type Call = Parameters<Agent.Turns["Service"]["call"]>[0];
const Mentioned = Schema.Struct({ ...Agent.Mention.fields, _tag: Schema.Literal("mention") });
const mentioned = Arbitrary.schema(Mentioned);
const refusals = Schema.Literals(["invalid", "denied", "changed", "ended"]);
/** The step's two calls for a mention of this prompt's own session. */
const stepOf = (drawn: { readonly input: unknown }, mention: typeof Mentioned.Type) => {
  const { origin } = drawn.input as { readonly origin: Agent.Origin };
  const reference = SecureRandom.uuidV4Unsafe();
  const by = { agent: origin.work.agent, delivery: reference, reference };
  return {
    origin,
    reference,
    asks: { ...mention, ...by } as Call,
    replies: { _tag: "reply", ...by } as Call,
  };
};
const never = () => Effect.die("not asked");

it.effect.prop(
  "H8 a mention's turn is asked for before the project is open: its session and whose prompt it is are saved before the agents process hears of it, trouble that passes is asked again, and a no is final and saved as a turn that never starts",
  {
    given: every.issue,
    mention: mentioned,
    text: Schema.NonEmptyString,
    trouble: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
    refused: Schema.NullOr(refusals),
  },
  ({ given, mention, text, trouble, refused }) =>
    Effect.gen(function* () {
      const { origin, reference, asks } = stepOf(given, mention);
      const { _tag, ...said } = asks;
      const heard: unknown[] = [];
      let left = trouble;
      const w = yield* world({
        mentions: {
          ask: (one) =>
            Effect.suspend(() => {
              expect(one).toEqual(said);
              if (left-- > 0) return Effect.fail(new TurnRefused({ reason: "unavailable" }));
              return refused
                ? Effect.fail(new TurnRefused({ reason: refused }))
                : Effect.succeed({ origin: named(origin), text });
            }),
        },
      });
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: never,
          mention: (one) =>
            Effect.gen(function* () {
              const session = yield* w.on(w.files.of(origin));
              const prompt = yield* w.on(w.files.prompted(reference));
              heard.push([one, Option.getOrNull(session), Option.getOrNull(prompt)]);
              // The first answer is lost, so the same one comes again.
              return heard.length === 1 ? yield* Effect.fail("lost") : undefined;
            }).pipe(Effect.provide(Digest.layerWebCrypto)),
          reply: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      const step = yield* Effect.forkChild(w.turns.call(asks));
      for (let i = 200; i > 0 && !step.pollUnsafe(); i--) yield* pass(1);
      expect(step.pollUnsafe()).toEqual(Exit.succeed(refused === null));
      expect(left).toBe(-1);
      const { start, work } = origin;
      const row = [
        { reference, origin, text },
        { _tag: "bare-session", job: start, start, work },
        { _tag: "prompt", reference, ...origin },
      ];
      expect(heard).toEqual(refused ? [] : [row, row]);
      // Else its line would wait again once the right it lacked is back.
      const unstarted = [expect.objectContaining({ _tag: "refused", reference })];
      expect(w.recorded).toEqual(refused ? unstarted : []);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 8 } },
);

it.effect.prop(
  "H11 a mention that the agents process says no to is a turn that never starts, and the project's rows say so",
  { given: every.issue, mention: mentioned, text: Schema.NonEmptyString, no: Schema.Boolean },
  ({ given, mention, text, no }) =>
    Effect.gen(function* () {
      const { origin, reference, asks } = stepOf(given, mention);
      const w = yield* world({
        mentions: { ask: () => Effect.succeed({ origin: named(origin), text }) },
      });
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: never,
          mention: () => (no ? Effect.fail(new NoSession()) : Effect.void),
          reply: never,
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      const step = yield* Effect.forkChild(w.turns.call(asks));
      for (let i = 200; i > 0 && !step.pollUnsafe(); i--) yield* pass(1);
      expect(step.pollUnsafe()).toEqual(Exit.succeed(!no));
      const unstarted = [expect.objectContaining({ _tag: "refused", reference })];
      expect(w.recorded).toEqual(no ? unstarted : []);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 8 } },
);

it.effect.prop(
  "H9 what the agent said last goes from the agents process to the project's rows, and a no of either is final: one of the agents process is saved as an answer with no words",
  {
    given: every.issue,
    mention: mentioned,
    answer: Arbitrary.schema(Agent.Answer),
    no: Schema.Literals(["nobody", "the agents process", "the project"]),
    refused: refusals,
  },
  ({ given, mention, answer, no, refused }) =>
    Effect.gen(function* () {
      const { reference, replies } = stepOf(given, mention);
      const saved: unknown[] = [];
      let trouble = 1;
      const w = yield* world({
        mentions: {
          answer: (...one) =>
            Effect.suspend(() => {
              if (trouble-- > 0) return Effect.fail(new TurnRefused({ reason: "unavailable" }));
              if (no === "the project") return Effect.fail(new TurnRefused({ reason: refused }));
              saved.push(one);
              return Effect.void;
            }),
        },
      });
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: never,
          mention: never,
          reply: (one) => {
            expect(one).toEqual({ reference });
            return no === "the agents process"
              ? Effect.fail(new NoSession())
              : Effect.succeed(answer);
          },
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      const step = yield* Effect.forkChild(w.turns.call(replies));
      for (let i = 200; i > 0 && !step.pollUnsafe(); i--) yield* pass(1);
      expect(step.pollUnsafe()).toEqual(Exit.succeed(no === "nobody"));
      // The project says itself that its own no is final. It cannot know of the other one.
      const none = expect.objectContaining({ text: "" });
      const kept = { nobody: [[reference, answer]], "the agents process": [[reference, none]] };
      expect(saved).toEqual(no === "the project" ? [] : kept[no]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 8 } },
);

it.effect.prop(
  "H12 a turn whose answer the agents process will never give is saved as one with no words, so its line does not wait for it",
  { given: every.issue, mention: mentioned },
  ({ given, mention }) =>
    Effect.gen(function* () {
      const { reference, replies } = stepOf(given, mention);
      const saved: unknown[] = [];
      let trouble = 1;
      const w = yield* world({
        mentions: {
          answer: (...one) =>
            Effect.suspend(() => {
              if (trouble-- > 0) return Effect.fail(new TurnRefused({ reason: "unavailable" }));
              saved.push(one);
              return Effect.void;
            }),
        },
      });
      yield* serveAgents(
        {
          call: never,
          retire: never,
          issue: never,
          mention: never,
          reply: () => Effect.fail(new NoSession()),
          resume: never,
        },
        () => Effect.void,
      ).pipe(
        Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
      );
      const step = yield* Effect.forkChild(w.turns.call(replies));
      for (let i = 200; i > 0 && !step.pollUnsafe(); i--) yield* pass(1);
      expect(step.pollUnsafe()).toEqual(Exit.succeed(false));
      expect(saved).toEqual([[reference, expect.objectContaining({ text: "", whole: false })]]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  few,
);

it.live.prop(
  "H10 the words of a post come once the project is open. A refusal is a no, and trouble in the rows is asked again",
  {
    ask: every.words,
    refused: Schema.NullOr(TurnRefused.fields.reason),
  },
  ({ ask, refused }) =>
    Effect.gen(function* () {
      const asked: unknown[] = [];
      const w = yield* world({
        mentions: {
          words: (one) =>
            Effect.suspend(() => {
              asked.push(one);
              return refused
                ? Effect.fail(new TurnRefused({ reason: refused }))
                : Effect.succeed(ask.answer as string);
            }),
        },
      });
      const words = yield* Effect.forkChild(
        Effect.result(w.ask.words(ask.input as Parameters<typeof w.ask.words>[0])),
      );
      yield* Effect.sleep("300 millis");
      expect(asked).toEqual([]);
      yield* w.open();
      const got = yield* Fiber.join(words);
      expect(asked).toEqual([ask.input]);
      if (!refused) return expect(got).toEqual(Result.succeed(ask.answer));
      expect(Result.isFailure(got) && got.failure._tag).toBe(
        refused === "unavailable" ? "AgentsUnavailable" : "NoSession",
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
  { arbitrary: { runs: 8 } },
);

/** The one no that the line under a post says. */
const SIGNED_OUT = "The agent did not start: it is not signed in to Claude." as Mac.Sentence;

// Plants: keep every no; keep none; keep it under another name.
it.live(
  "H17 of every no of this computer the project keeps the signed-out one alone, under the request's name",
  () =>
    Effect.gen(function* () {
      const kept: string[] = [];
      const w = yield* world({
        mentions: {
          signedOut: (reference: string) => Effect.sync(() => void kept.push(reference)),
        },
      });
      for (const why of Mac.Sentence.literals)
        if (why !== SIGNED_OUT) yield* w.ask.refuse({ reference: crypto.randomUUID(), why });
      expect(kept).toEqual([]);
      const reference = crypto.randomUUID();
      yield* w.ask.refuse({ reference, why: SIGNED_OUT });
      expect(kept).toEqual([reference]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
