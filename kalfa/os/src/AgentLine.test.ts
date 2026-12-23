// Ticket 4387: what a person types at a joined prompt about their own agents, and what they read. The laptop, its prompt
// and the project's gateway are the real ones. The desk is a stand-in, and so is the wire.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { read } from "@kalfa/fabsh";
import { AgentId, Change, HumanId, ProjectId, Sender, Signed } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Schema, Stream } from "effect";

import { standIn } from "./AgentDesk.test-support.ts";
import { roomAgents } from "./AgentLine.ts";
import type { Fabsh } from "./Fabsh.ts";
import { joined } from "./JoinedPrompt.test-support.ts";
import { failed } from "./ProjectFile.ts";
import type { Operation, Outcome } from "./RoutingLedger.ts";
import { key as keyOf } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

type Remote = NonNullable<Fabsh["remote"]>;
type Reply = Effect.Success<ReturnType<Remote["prepare"]>>;
const noJob = "No such job in this room. Check the name and try again.";
/** What a person reads from one answer. */
const wordsOf = (reply: Reply) =>
  reply._tag === "refused"
    ? [reply.fault.explanation]
    : reply._tag === "confirmationRequired" && reply.question
      ? [...reply.question.details, reply.question.line]
      : reply._tag === "local"
        ? (reply.said ?? [])
        : [];

/** A joined laptop with agents on its prompts, over a project whose desk is a stand-in. */
const seat = Effect.fnUntraced(function* (draw: Parameters<typeof joined>[0]) {
  /** While it is set, no room of the project gets past the first thing it saves of a line, so it starts no job. */
  let held: Deferred.Deferred<void> | undefined;
  const at = yield* joined(draw, undefined, (ledger) => ({
    ...ledger,
    append: (stream, id, entry, options) =>
      Effect.andThen(
        Effect.suspend(() =>
          held && stream.startsWith("journal/rooms/") ? Deferred.await(held) : Effect.void,
        ),
        ledger.append(stream, id, entry, options),
      ),
  }));
  /** Holds every line that a room accepts from now on, until the answer runs. */
  const hold = Effect.map(Deferred.make<void>(), (gate) => {
    held = gate;
    return Effect.suspend(() => {
      held = undefined;
      return Deferred.succeed(gate, undefined);
    });
  });
  const { f, host, prepared, link, runner, calls } = at;
  const desk = standIn();
  yield* host.installAgents(desk.desk);
  const asked: Operation[] = [];
  const watched = {
    ...link,
    exchange: (op: Operation) => {
      asked.push(op);
      return link.exchange(op);
    },
  };
  const own = roomAgents({
    project: f.project,
    author: prepared.author,
    device: Effect.succeed(f.device),
    ask: watched.exchange,
  });
  const run = Effect.provideService(SendDoor, calls.door);
  const open = Effect.fnUntraced(function* (path = f.path) {
    const remote = own(link, watched, calls.join(watched));
    const prompt = yield* runner.fabsh({ remote }).prompt(path).pipe(run);
    const { pin } = yield* prompt.display.pipe(run);
    const type = Effect.fnUntraced(function* (line: string) {
      const reply = yield* prompt.line(line).pipe(run);
      return { reply, words: wordsOf(reply) };
    });
    return { type, pin, remote };
  });
  const present = Effect.map(f.members.view, (view) =>
    view._tag === "Some" ? view.value.agentsFor(f.owner).map(({ id }) => id) : [],
  );
  const agent = Effect.fnUntraced(function* (name: string) {
    const view = yield* f.members.view;
    return view._tag === "Some"
      ? view.value.agentsFor(f.owner).find((one) => one.name === name)?.id
      : undefined;
  });
  return { ...at, desk, asked, open, present, agent, run, hold };
});
/** The room gets no row of the line, so the reply has to say it all to this prompt. */
const told = (...said: readonly string[]) => ({ reply: { _tag: "local", said }, words: said });
const line = (name: string) => "summon agent --harness claude_code --model m as " + name;
const until = <A, E, R>(effect: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  Effect.repeat(Effect.andThen(Effect.sleep("2 millis"), effect), {
    until: (a) => done(a),
    times: 2_000,
  });
const draws = { id: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) };

// The whole table, for both words. Each cell has its own name. That a job of any earlier start of the room's flow counts is in AgentDesk.test.ts.
it.live.prop(
  "S9 `stop` ends an agent only when the room had no such job, or as the answer to a question about that agent",
  { ...draws, actions: Arbitrary.schema(Schema.Literals(["stop", "kill"])) },
  ({ id, actions: how }) =>
    Effect.gen(function* () {
      const at = yield* seat({ id, word: 7, order: false });
      const { f, rooms } = at;
      const { type, remote, pin } = yield* at.open();
      const second = yield* at.open();
      yield* type("from /bin use ci");
      const other = how === "stop" ? "kill" : "stop";
      const no = { reply: { _tag: "refused", fault: { code: "NoProcess" } }, words: [noJob] };
      const summon = Effect.fnUntraced(function* (name: string) {
        expect(yield* type(line(name))).toEqual(told(...runLines(name, f.owner, model)));
        return (yield* at.agent(name))!;
      });
      const accepted = (name: string) =>
        Effect.map(type(f.line(id, name)), ({ reply }) => expect(reply._tag).toBe("accepted"));
      const started = Effect.fnUntraced(function* (name: string) {
        // The room can't say yet while it is still making the job's place. If it never can, what comes next fails.
        const found = Effect.orElseSucceed(rooms.local(f.room, name), () => undefined);
        yield* until(found, (job) => job !== undefined);
      });
      /** Starts a job of this name in the room. */
      const job = (name: string) => Effect.andThen(accepted(name), started(name));
      const ended = Effect.fnUntraced(function* (name: string) {
        yield* job(name);
        const asked = yield* type("kill @" + name);
        expect(asked.reply).toMatchObject({ _tag: "confirmationRequired" });
        yield* type("kill @" + name + " --yes");
        // It is over once the room answers that it has no such job.
        yield* until(type("pause @" + name), ({ words }) => words.includes(noJob));
      });

      // This room never had such a job.
      const never = "never";
      const first = yield* summon(never);
      expect(yield* type(`${how} @${never} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(first);
      expect(yield* type(`${how} @${never}`)).toEqual(told(never + " stopped by you"));
      expect(yield* at.present).not.toContain(first);
      expect(yield* type(`${how} @${never}`)).toMatchObject(no);

      // The job runs: the word means the job, and the agent of its name is not touched.
      const runs = "runs";
      const beside = yield* summon(runs);
      yield* job(runs);
      const { reply } = yield* type(`${how} @${runs}`);
      expect(reply).toMatchObject({ _tag: "confirmationRequired" });
      expect(JSON.stringify(reply)).not.toContain("agent:");
      yield* type(`${how} @${runs} --yes`);
      expect(yield* at.present).toContain(beside);

      // The job's line is accepted and its start is not saved: nobody can tell yet, so nothing ends. Another name's agent can go.
      const soon = "soon";
      const waits = yield* summon(soon);
      const quiet = "quiet";
      yield* summon(quiet);
      const release = yield* at.hold;
      yield* accepted(soon);
      expect((yield* type(`${how} @${soon}`)).words).toEqual(lost);
      expect(yield* at.present).toContain(waits);
      expect(yield* type(`${how} @${quiet}`)).toEqual(told(quiet + " stopped by you"));
      yield* release;
      yield* started(soon);
      const now = yield* type(`${how} @${soon}`);
      expect(now.reply).toMatchObject({ _tag: "confirmationRequired" });
      expect(JSON.stringify(now.reply)).not.toContain("agent:");
      expect(yield* at.present).toContain(waits);

      // The job is over. A late answer to it never ends the agent, and a plain word asks.
      const over = "over";
      const kept = yield* summon(over);
      yield* ended(over);
      expect(yield* type(`${how} @${over} --yes`)).toMatchObject(no);
      const question = {
        reply: { _tag: "confirmationRequired", question: { id: "agent:" + kept } },
        words: [
          `@${over} is your agent, not a job in this room.`,
          "This ends it for good.",
          `${how} @${over} --yes`,
        ],
      };
      expect(yield* type(`${how} @${over}`)).toMatchObject(question);
      // The question stays on the screen until it is answered.
      const open = yield* remote.confirmations!(pin).pipe(at.run);
      expect(open).toContainEqual(expect.objectContaining({ id: "agent:" + kept }));
      // Neither the other word nor another prompt was asked it.
      expect(yield* type(`${other} @${over} --yes`)).toMatchObject(no);
      expect(yield* second.type(`${how} @${over} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(kept);
      expect(yield* type(`${how} @${over} --yes`)).toEqual(told(over + " stopped by you"));
      expect(yield* at.present).not.toContain(kept);

      // The name went to a new agent before the answer came.
      const old = yield* summon(over);
      expect((yield* type(`${how} @${over}`)).reply._tag).toBe("confirmationRequired");
      yield* second.type(`${how} @${over}`);
      yield* second.type(`${how} @${over} --yes`);
      expect(yield* at.present).not.toContain(old);
      expect(yield* second.type(line(over))).toEqual(told(...runLines(over, f.owner, model)));
      const fresh = (yield* at.agent(over))!;
      expect(fresh).not.toBe(old);
      expect(yield* type(`${how} @${over} --yes`)).toMatchObject(no);
      expect(yield* at.present).toContain(fresh);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) }, timeout: 60_000 },
);

const runLines = (name: string, human: string, third: string, can = false) => [
  `@${name} runs on the project's computer, not on yours.`,
  can ? "You pay for its turns." : "You pay for its turns. It can't take any yet.",
  third,
  `Open its room: kalfa program fabsh --room /users/${human}/agents/${name}`,
];
const neither = "Its model and effort are not checked yet. They are checked before its first turn.";
const model = "Its model is not checked yet. It is checked before its first turn.";
const refusal = (reason: string) => ({ _tag: "agentRefused", reason }) as Outcome;
const none: Outcome = { _tag: "agentFound", had: false };
const runs: Outcome = { _tag: "agentRuns", takesTurns: false };
const id = AgentId.make("kept");
interface Case {
  readonly line?: string;
  /** What the project answers to each look and to each summon, in turn. The last one stays. */
  readonly look?: readonly (Outcome | "away" | "older" | "access")[];
  readonly summon?: readonly (Outcome | "away")[];
  readonly device?: "none" | "another";
  readonly words: (name: string, human: string) => readonly string[];
}
const typed = (name: string, rest = " --effort high") =>
  `summon agent --harness claude_code --model m${rest} as ${name}`;
const same = { harness: "claude_code", model: "m", effort: "high" };
const usage =
  "Use: summon agent --harness <harness> --model <model> --effort <effort> as <name>. You can leave out --effort.";
const badName =
  "An agent's name has small letters, digits, - and _, and starts with a letter or digit.";
const refusedLine = ["The project could not accept this line."];
const noAgents = [
  "This project has no agents. Set it up with kalfa project configure, from a kalfa that has them.",
];
const cannotSign = ["This computer can't sign for an agent. Use the one you set up first."];
const lost = ["Can't tell yet. Type the same line again to see."];
const held = (name: string) => [
  `You already use the name ${name} for something else. Pick another name.`,
];
const other = (name: string) => [
  `You already have @${name}, with other settings. Pick another name, or type stop @${name} first.`,
];
// pinned: every row of the agreed table, with what the project answered when it is due.
const table: Record<string, Case> = {
  "it runs": { words: (n, h) => runLines(n, h, neither) },
  "it runs, and there are turns": {
    summon: [{ _tag: "agentRuns", takesTurns: true }],
    words: (n, h) => runLines(n, h, neither, true),
  },
  "it runs already": {
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: same } }],
    words: (n, h) => runLines(n, h, neither),
  },
  "it was cut before its settings were saved": {
    look: [{ _tag: "agentFound", had: false, agent: { id } }],
    words: (n, h) => runLines(n, h, neither),
  },
  "it got an agent between the look and the summon": {
    look: [none, { _tag: "agentFound", had: false, agent: { id, settings: same } }],
    summon: [refusal("changed"), runs],
    words: (n, h) => runLines(n, h, neither),
  },
  "it got another agent between the look and the summon": {
    look: [
      none,
      { _tag: "agentFound", had: false, agent: { id, settings: { ...same, model: "x" } } },
    ],
    summon: [refusal("changed"), runs],
    words: other,
  },
  "other settings": {
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: { ...same, effort: "low" } } }],
    words: other,
  },
  "no effort asked for, and it has one": {
    line: " ",
    look: [{ _tag: "agentFound", had: false, agent: { id, settings: same } }],
    words: other,
  },
  "other settings, saved late": { summon: [refusal("settings")], words: other },
  "an agent of another kind has the name": { summon: [refusal("changed")], words: held },
  "a process has the name": { summon: [refusal("occupied")], words: held },
  "it is down": {
    summon: [refusal("down")],
    words: (n) => [`@${n} is down. Type stop @${n}, then summon it again.`],
  },
  "an unknown harness": {
    summon: [{ _tag: "noHarness", harnesses: ["one", "two"] }],
    words: () => ["This project has no harness called claude_code. It has: one, two."],
  },
  "no agents": { look: [refusal("noAgents")], words: () => noAgents },
  "no agents any more": { summon: [refusal("noAgents")], words: () => noAgents },
  "an older project": {
    look: ["older"],
    words: () => [
      "This project can't summon agents yet. Update kalfa on the project's computer first.",
    ],
  },
  "no key here": { device: "none", words: () => cannotSign },
  "another key here": { device: "another", words: () => cannotSign },
  "a refusal": { summon: [refusal("refused")], words: () => refusedLine },
  "a refused look": { look: ["access"], words: () => refusedLine },
  "it could not start": {
    summon: [refusal("notStarted")],
    words: (n) => [`@${n} could not start, so it left again. Try again.`],
  },
  "no connection": { look: ["away"], words: () => ["Offline · nothing sent"] },
  "no storage at the look": {
    look: [{ _tag: "failed", reason: "unavailable" } as Outcome],
    words: () => ["Offline · nothing sent"],
  },
  "the reply was lost": { summon: ["away"], words: () => lost },
  "the project cannot tell": {
    summon: [{ _tag: "failed", reason: "unavailable" } as Outcome],
    words: () => lost,
  },
};
const lines: Record<string, readonly string[]> = {
  "summon agent as scout": [usage],
  "summon agent --harness h as scout": [usage],
  "summon agent --model m as scout": [usage],
  "summon agent --harness h --model m": [usage],
  "summon agent --harness h --model m --model n as scout": [usage],
  "summon agent --harness h --model m --speed fast as scout": [usage],
  "summon agent --harness h --model @m as scout": [usage],
  'summon agent --harness h --model "m n" as scout': [usage],
  "summon agent --harness h --model m with { a: @b } as scout": [usage],
  ["summon agent --harness h --model " + "m".repeat(201) + " as scout"]: [usage],
  "summon agent --harness h --model m as Scout": [badName],
  "summon agent --harness h --model m as _scout": [badName],
};
const part = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,8}$/u)));

it.effect.prop(
  "S10 a summon answers with the agreed words of its own case, and asks an older project over a connection of its own",
  { name: part, human: part },
  ({ name, human }) =>
    Effect.gen(function* () {
      const device = yield* keyOf("device");
      const key = {};
      const run = Effect.fnUntraced(function* (source: string, at: Partial<Case>, turns = 1) {
        const shared: Operation[] = [];
        const apart: Operation[] = [];
        const ids: string[] = [];
        const seen: (string | undefined)[] = [];
        const next = <A>(all: readonly A[], n: number) => all[Math.min(n, all.length - 1)]!;
        let looks = 0;
        let summons = 0;
        const answer = (op: Operation) =>
          Effect.suspend(() => {
            const reply =
              op._tag === "agent"
                ? next(at.look ?? [none], looks++)
                : next(at.summon ?? [runs], summons++);
            if (op._tag === "agent")
              seen.push(
                typeof reply === "object" && reply._tag === "agentFound"
                  ? reply.agent?.id
                  : undefined,
              );
            if (op._tag === "summonAgent") ids.push(op.id);
            if (reply === "away") return Effect.fail(failed("temporary")());
            if (reply === "older") return Effect.fail(failed("trust")());
            if (reply === "access") return Effect.fail(failed("access")());
            return Effect.succeed(reply);
          });
        const by = (all: Operation[]) => (op: Operation) => {
          all.push(op);
          return answer(op);
        };
        const project = ProjectId.make("p");
        const own = roomAgents({
          project,
          author: at.device === "another" ? (yield* keyOf("other")).key : device.key,
          device: at.device === "none" ? Effect.fail("no key") : Effect.succeed(device),
          ask: by(apart),
        });
        const sender = Sender.cases.computer.make({
          key: device.key,
          actsFor: HumanId.make(human),
        });
        const link = { binding: { sender }, exchange: by(shared) } as unknown as Parameters<
          typeof own
        >[1];
        const never = () => Effect.die("the line went on to the room");
        const remote = own(key, link, { prepare: never } as unknown as Remote);
        const node = read(source, "prompt").nodes[0];
        if (node?._tag !== "summon") return yield* Effect.die("no summon: " + source);
        let reply: Reply = { _tag: "local" };
        for (let turn = 0; turn < turns; turn++) reply = yield* remote.summon!(node);
        return {
          words: wordsOf(reply),
          shared,
          apart,
          ids,
          seen,
        };
      });
      for (const [why, at] of Object.entries(table)) {
        const { words, shared, apart, ids, seen } = yield* run(typed(name, at.line), at);
        expect(words, why).toEqual(at.words(name, human));
        // The first question for a connection goes over one of its own.
        expect(apart, why).toHaveLength(1);
        // An agent the project knows is asked for by its own id. A new one never takes that.
        for (const [n, one] of ids.entries())
          if (seen[n]) expect(one, why).toBe(seen[n]);
          else expect(one, why).not.toBe(id);
        for (const op of shared)
          if (op._tag === "summonAgent") {
            expect(op).toMatchObject({ name, ...same });
            const { joined, left } = op;
            for (const [text, change] of [
              [
                joined,
                Change.Joined.make({
                  project: ProjectId.make("p"),
                  agent: { id: op.id, name: op.name },
                }),
              ],
              [left, Change.Left.make({ project: ProjectId.make("p"), agent: op.id })],
            ] as const) {
              const signed = Schema.decodeUnknownSync(Signed.Json)(text);
              expect([signed.key, signed.body]).toEqual([device.key, Change.text(change)]);
            }
          }
      }
      expect((yield* run(typed(name, ""), {})).words).toEqual(runLines(name, human, model));
      for (const [source, words] of Object.entries(lines))
        expect(yield* run(source, {}), source).toMatchObject({ words, shared: [], apart: [] });
      // It is asked once, and the connection this laptop lives on never hears of it.
      const older = yield* run(typed(name), { look: ["older"] }, 3);
      expect([older.apart.length, older.shared.length]).toEqual([1, 0]);
      // The answer of one connection holds for it: later looks go over the shared one.
      const newer = yield* run(typed(name), {}, 2);
      expect(newer.apart.map(({ _tag }) => _tag)).toEqual(["agent"]);
      expect(newer.shared.map(({ _tag }) => _tag)).toEqual(["summonAgent", "agent", "summonAgent"]);
    }),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

/** What a person may do in the room they type in. A member only visits the project's own rooms, such as `/packs`. */
const typedIn = [
  "visitor",
  "reader",
  "reader user",
  "reader writer",
  "reader user writer",
] as const;
it.live.prop(
  "S14 `summon agent` never reaches the room it was typed in, whatever that room lets the person do",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      for (const rights of typedIn)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* seat({ id, word: 7, order: false });
            const { f, desk } = at;
            if (rights !== "visitor") {
              yield* f.add("public", "low", "low", "own");
              for (const relation of rights.split(" ")) yield* f.grant("low", relation);
              yield* f.seal("low", "human:" + f.owner);
            }
            const { type } = yield* at.open(rights === "visitor" ? "/packs" : "/public/low");
            const rows = Effect.gen(function* () {
              const streams = yield* Stream.runCollect(f.ledger.streams(""));
              const all = yield* Effect.forEach(streams, (stream) =>
                Stream.runCollect(f.ledger.read(stream, Revision.make(0))),
              );
              return all.flat();
            });
            const before = yield* rows;
            expect(yield* type(typed("scout"))).toEqual(
              told(...runLines("scout", f.owner, neither)),
            );
            // One saved row in the whole project: the join. No send, no process, no change to a room.
            const after = yield* rows;
            expect(after).toHaveLength(before.length + 1);
            expect(
              after.filter((row) => !before.some((old) => old.position === row.position)),
            ).toMatchObject([{ type: "joined", stream: "identity/membership" }]);
            expect(at.asked.some(({ _tag }) => _tag === "submit")).toBe(false);
            expect(desk.calls).toMatchObject([{ what: "summon", ask: { name: "scout", ...same } }]);
            // Any other summon has nobody that takes it, as before.
            yield* type("from /bin use ci");
            expect((yield* type(`summon ci --ticket ${id} as other`)).reply._tag).not.toBe(
              "accepted",
            );
            expect((yield* rows).filter(({ stream }) => stream.startsWith("processes/"))).toEqual(
              before.filter(({ stream }) => stream.startsWith("processes/")),
            );
            expect(desk.calls).toHaveLength(1);
            // It ends from there too: whoever may read a room may know which jobs it had.
            expect(yield* type("stop @scout"), rights).toEqual(told("scout stopped by you"));
          }),
        );
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 3, full: 8 }) }, timeout: 60_000 },
);
