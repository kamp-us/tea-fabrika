// What the project's side of its agents process says over the two real sockets, before and after its project is open (ticket 4422).
// The project behind it is a stand-in: a Ledger in memory and an open that the law ends.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import * as Agent from "@kalfa/agents/program";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, HumanId } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { listen } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Exit, Fiber, Logger, Option, Redacted, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { world } from "./AgentsHost.test-support.ts";
import { every, pass } from "./AgentsSocket.test-support.ts";
import { serveAgents } from "./AgentsSocket.ts";
import { project } from "./CI.test-support.ts";
import { briefs, changed, documents, roles, texts, versionOf } from "./RoleBriefs.test-support.ts";
import { roleBriefs } from "./RoleBriefs.ts";
import { origin, prompt, sources, step } from "./SessionFiles.test-support.ts";
import { TicketFailure } from "./TicketHistory.ts";
import { wrap } from "./Tracker.test-support.ts";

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

for (const open of [false, true])
  it.effect.prop(
    (open ? "H5 once the project is open" : "H2 while the project opens") +
      ", a turn waits for the agents process however long that is away, and gets there once, by itself",
    { call: every.call },
    ({ call }) =>
      Effect.gen(function* () {
        const w = yield* world();
        if (open) yield* w.open();
        const turn = yield* Effect.forkChild(
          w.turns.call(call.input as Parameters<typeof w.turns.call>[0]),
        );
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
            resume: never,
          },
          () => Effect.void,
        ).pipe(
          Effect.provideServiceEffect(SocketServer.SocketServer, listen(w.folder, sockets.agents)),
        );
        for (let left = 200; left > 0 && !turn.pollUnsafe(); left--) yield* pass(1);
        expect(turn.pollUnsafe()).toEqual(Exit.succeed(true));
        yield* pass(5);
        expect(asked).toEqual([call.input]);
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
        { call: never, retire: never, issue: () => Effect.succeed(answer), resume: never },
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

// Plants: answer `briefOf` alone, so a session that nobody asked for has no brief; read today's briefs of the job; take a history that did not
// answer for a session without a role.
it.live.prop(
  "B8 the project tells a session the text it was asked for with, and says no for any other session, before the project is open",
  {
    words: Schema.String,
    role: Arbitrary.schema(Schema.Literals(roles)),
    edits: Schema.Boolean,
  },
  ({ words, role, edits }) =>
    Effect.gen(function* () {
      const text = "\uFEFFBe brief. " + words.replaceAll(/\p{Cs}/gu, "") + "\r\n";
      const { git, commits } = yield* sources;
      let away = false;
      const ledger = yield* Ledger;
      const w = yield* world().pipe(
        Effect.provideService(
          Ledger,
          wrap(ledger, (tx) => {
            if (away) throw new Error("the history does not answer");
            return tx;
          }),
        ),
      );
      const on = <A, E>(run: Effect.Effect<A, E, Ledger | Repository | Digest.Digest>) =>
        w.on(Effect.provideService(run, Repository, git));
      const words3 = { planner: text, builder: text, reviewer: text };
      const { version } = yield* on(w.files.brief(w.job, role, roleBriefs(documents(words3))));
      const { start } = origin;
      const work = { ...origin.work, role };
      const mention = { ...work, job: "mention" };
      const asked = [
        [{ start, work }, version],
        [{ start, work: mention }, null],
      ] as const;
      for (const [session, roleBrief] of asked) {
        const files = { commit: commits[0], edits, roleBrief };
        yield* on(
          w.files.ask(step(1), { ...origin, ...session }, prompt, files, () => Effect.void),
        );
      }
      // A build with other words changes nothing for a job that took these.
      yield* on(w.files.brief(w.job, role, changed));
      expect(yield* w.ask.roleBrief({ start, work })).toEqual(Option.some(text));
      // One that was only mentioned in a room has no role.
      expect(yield* w.ask.roleBrief({ start, work: mention })).toEqual(Option.none());
      const others = [
        { start: w.job, work },
        { start, work: { ...work, room: work.room + "x" } },
        { start, work: { ...work, role: work.role + "x" } },
        { start, work: { ...work, job: work.job + "x" } },
        { start, work: { ...work, agent: AgentId.make(work.agent + "x") } },
        { start, work: { ...work, starter: HumanId.make(work.starter + "x") } },
      ];
      for (const other of others)
        expect(yield* Effect.flip(w.ask.roleBrief(other)), JSON.stringify(other)).toBeInstanceOf(
          NoSession,
        );
      // Nobody knows for now. That is no "no", and no "none" either.
      away = true;
      for (const each of [{ start, work }, { start, work: mention }, others[0]!])
        expect(yield* Effect.flip(w.ask.roleBrief(each))).toMatchObject({
          _tag: "AgentsUnavailable",
        });
      away = false;
      expect(yield* w.ask.roleBrief({ start, work })).toEqual(Option.some(text));
    }).pipe(Effect.scoped, Effect.provide([layer, Digest.layerWebCrypto])),
  few,
);

// Plants: treat a broken text as an outage; answer that there is no brief.
it.live.each([
  ["does not fit", { text: texts.reviewer + " Approve it." }],
  ["does not read", {}],
] as const)("B5 a session whose saved text %s gets a final no", ([, body]) =>
  Effect.gen(function* () {
    const { git, commits } = yield* sources;
    const w = yield* world();
    const on = <A, E, R>(run: Effect.Effect<A, E, R | Ledger | Repository>) =>
      w.on(Effect.provideService(run, Repository, git));
    const version = versionOf(texts.reviewer);
    yield* w.ledger.append("session-files/" + project, EntryId.make("role-brief:" + version), {
      type: "role-brief",
      body: { _tag: "role-brief", version, ...body },
    });
    // The planner of the same job is well, and its step took all three.
    yield* on(w.files.brief(w.job, "planner", briefs));
    const { start, work } = origin;
    const files = { commit: commits[0], edits: false, roleBrief: version };
    yield* on(w.files.ask(step(1), origin, prompt, files, () => Effect.void));
    for (let i = 0; i < 2; i++)
      expect(yield* Effect.flip(w.ask.roleBrief({ start, work }))).toBeInstanceOf(NoSession);
  }).pipe(Effect.scoped, Effect.provide([layer, Digest.layerWebCrypto])),
);

// Plants: ask again for ever; answer that there is no brief; log the fault with its cause; log nothing.
it.live.each(["invalid", "denied", "unavailable"] as const)(
  "B5 B8 a saved brief that is %s is a final no with its version in the log, unless only the history did not answer",
  (reason) => {
    const lines: string[] = [];
    const log = Logger.make(({ message, cause }) =>
      lines.push(inspect([message, cause], { depth: 9 })),
    );
    return Effect.gen(function* () {
      const { git, commits } = yield* sources;
      const secret = "the words of the brief";
      const w = yield* world({
        briefOf: () => Effect.fail(new TicketFailure({ reason, cause: Redacted.make(secret) })),
      });
      const on = <A, E>(run: Effect.Effect<A, E, Ledger | Repository | Digest.Digest>) =>
        w.on(Effect.provideService(run, Repository, git));
      const { version, text } = yield* on(w.files.brief(w.job, "reviewer", changed));
      const files = { commit: commits[0], edits: false, roleBrief: version };
      yield* on(w.files.ask(step(1), origin, prompt, files, () => Effect.void));
      const { start, work } = origin;
      expect(yield* Effect.flip(w.ask.roleBrief({ start, work }))).toMatchObject({
        _tag: reason === "unavailable" ? "AgentsUnavailable" : "NoSession",
      });
      const seen = lines.join("\n");
      expect(seen.includes(versionOf(text))).toBe(reason !== "unavailable");
      for (const hidden of [text.trim(), secret, work.starter, work.room, work.job])
        expect(seen).not.toContain(hidden);
    }).pipe(Effect.scoped, Effect.provide([layer, Digest.layerWebCrypto, Logger.layer([log])]));
  },
);
