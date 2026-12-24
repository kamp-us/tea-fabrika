import { expect, it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Program } from "@kalfa/program";
import { Effect, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { mentionRows } from "./MentionRows.ts";
import { talk, type Talk } from "./MentionTurns.test-support.ts";
import { mentionTurns, ReadsSignedOut } from "./MentionTurns.ts";
import { ids, TEN, uuid } from "./PaidTurns.test-support.ts";
import { inputs, join } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { key, screen } from "./Terminal.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const yes = { _tag: "yes" };
const no = (why: string) => ({ _tag: "no", why });
const wait = (why: string) => ({ _tag: "wait", why });
const refused = (reason: string) => ({ _tag: "TurnRefused", reason });
const mail = (reason: string) => ({ _tag: "refused", reason });
type Draw = Parameters<typeof talk>[0] & { readonly text: string };
type Turn = Effect.Success<ReturnType<Talk["ask"]>>;
type Reader = Effect.Success<ReturnType<Talk["reader"]>>;
type Rows = Effect.Success<ReturnType<Reader["pull"]>>["rows"];
const slow = { ...depth, timeout: 60_000 };

/** A removal gives its post a second row, so a line counts by its id. */
const linesOf = (rows: Rows) => [
  ...new Map(rows.flatMap(mentionRows).map(({ id, text }) => [id, text])).values(),
];
/** The lines under the posts that somebody reads in a room. */
const lines = (f: Talk, chain?: Parameters<Talk["reader"]>[0], path = f.shared.path) =>
  Effect.gen(function* () {
    return linesOf((yield* (yield* f.reader(chain)).pull("history", path)).rows);
  });
/** What an agent said in these rows. */
const said = (rows: Rows) =>
  rows.flatMap((row) => (row.author._tag === "agent" ? [row.words] : []));

// Plants: post under an id that is not from the mention; save what a repeat brings; ask again for a name that came before.
it.effect.prop(
  "Q1 one mention is one request, one cost and one post, however often each step is repeated",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      for (const at of [f.home, f.shared]) {
        const turn = yield* f.ask("what now?" + draw.text, at);
        const { request, asked, held, origin, mine } = turn;
        const before = (yield* f.turnRows).length;
        // The mention's own id is the turn's, and who asks and who pays comes from the project's rows.
        expect(asked).toMatchObject({
          reference: request.mentions[0]!.send.local,
          agent: f.agent,
          room: request.room,
          post: request.send,
          senders: [f.guest],
          payer: f.member,
          budget: { person: f.member },
          job: f.scout.to.id,
        });
        expect(origin).toMatchObject({
          start: f.scout.to.id,
          work: { starter: f.member, room: request.room, agent: f.agent.id },
        });
        expect(yield* f.on(f.calls.ask(held))).toEqual({ origin, text: turn.text });
        expect(yield* f.turnRows).toHaveLength(before);
        // A new life of the agents process asks again for the same turn, under an attempt of its own.
        const next = { ...mine, attempt: uuid() };
        for (const attempt of [mine, mine, next]) {
          expect(yield* f.admit(attempt)).toEqual(yes);
          expect(yield* f.words(attempt)).toBe("@scout what now?" + draw.text);
        }
        for (let i = 0; i < 2; i++) {
          yield* f.end(next);
          yield* f.cost(next, 0.04);
        }
        // The receipt of the first is lost, so the step runs again. What it brings then changes nothing.
        for (const words of ["first", "second"]) yield* f.answer(held.reference, words + draw.text);
        expect(yield* f.admit({ ...mine, attempt: uuid() })).toEqual(no("over"));
        const { rows } = yield* (yield* f.reader()).pull("history", at.path);
        expect(said(rows)).toEqual(["first" + draw.text]);
        const costs = (yield* f.turnRows).filter(({ id }) => id === "cost-0:" + held.reference);
        expect(costs).toHaveLength(1);
      }
      expect(yield* f.answers).toHaveLength(2);
      // Two names of one agent in one post are one question.
      const twice = yield* f.say("and @scout" + draw.text);
      yield* f.settle(twice.request);
      yield* f.on(f.calls.ask(yield* f.heldOf(twice)));
      const again = yield* f.heldOf(twice, 1);
      expect(yield* Effect.flip(f.on(f.calls.ask(again)))).toMatchObject(refused("denied"));
    }).pipe(Effect.scoped),
  slow,
);

// Plants: take the mail's word for the post; give words without a yes; answer for a turn that was cut.
it.effect.prop(
  "Q1 no call believes what it is told: a turn is for the saved mail, words for the attempt that heard yes, an answer for a turn that ran",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hi" + draw.text);
      const { mine, held } = turn;
      const later = yield* f.ask("then" + draw.text);
      const before = yield* f.decided;
      for (const change of [
        { reference: uuid() },
        { reference: later.held.reference },
        { delivery: later.held.delivery },
        { room: f.elsewhere.room },
        { project: "other" },
        { content: "0".repeat(64) },
        { post: later.request.send },
        { agent: "agent:other" },
      ])
        expect(
          yield* Effect.flip(f.on(f.calls.ask({ ...held, ...change }))),
          JSON.stringify(change),
        ).toMatchObject(refused("denied"));
      const deny = <A, E, R>(call: Effect.Effect<A, E, R>) =>
        Effect.map(Effect.flip(call), (error) => expect(error).toMatchObject(refused("denied")));
      yield* deny(f.words(mine));
      yield* deny(f.answer(held.reference, "early"));
      yield* deny(f.answer(uuid(), "nobody's"));
      expect(yield* f.decided).toEqual(before);
      expect(yield* f.admit(mine)).toEqual(yes);
      // The step's own no, from a step that was cut and ran again, does not end a turn that has its yes.
      const { reference } = held;
      yield* deny(f.end({ reference, turn: reference, attempt: reference }, "refused"));
      for (const input of [
        { ...mine, attempt: uuid() },
        { ...mine, turn: "other" },
        { ...later.mine, attempt: mine.attempt },
        ids(),
      ])
        yield* deny(f.words(input));
      const foreign = mentionTurns({ ...f.scope, own: f.guest.key }, f.guest, f.place);
      yield* deny(f.words(mine, foreign));
      yield* f.end(mine);
      expect(yield* Effect.flip(f.words(mine))).toMatchObject(refused("ended"));
      const cut = yield* f.ask("cut" + draw.text, f.elsewhere);
      yield* f.admit(cut.mine);
      yield* f.end(cut.mine, "stuck");
      yield* deny(f.answer(cut.held.reference, "late"));
      expect(yield* f.answers).toEqual([]);
    }).pipe(Effect.scoped),
  slow,
);

type Change = (f: Talk) => Effect.Effect<unknown, unknown>;
type Who = (f: Talk) => string;
const take =
  (relation: string, who: Who): Change =>
  (f) =>
    f.grant(f.shared.room, relation, who(f), "Delete");
const back =
  (relation: string, who: Who): Change =>
  (f) =>
    Effect.andThen(take(relation, who)(f), f.grant(f.shared.room, relation, who(f)));
const inOwn =
  (relation: string, who: Who): Change =>
  (f) =>
    f.grant(f.home.room, relation, who(f), "Delete", f.guest);
const ada: Who = (f) => f.them;
const noor: Who = (f) => f.me;
const scout: Who = (f) => f.subject;
/** Each right that a turn needs, taken from each one who needs it. */
const losses: readonly (readonly [string, Change])[] = [
  ["the asker's use", take("user", ada)],
  ["the asker's read", take("reader", ada)],
  ["a second person's use", take("user", noor)],
  ["a second person's read", take("reader", noor)],
  ["the agent's use", take("agentUser", scout)],
  ["the agent's read", take("agentReader", scout)],
  ["the asker's unbroken use", back("user", ada)],
  ["the agent's unbroken use", back("agentUser", scout)],
  ["a second person's use of the agent's own room", inOwn("user", noor)],
  ["the agent's use of its own room", inOwn("agentUser", scout)],
  ["the asker's place in the project", (f) => f.revoke],
  ["the agent's place in the project", (f) => f.leave(f.agent.id)],
];
// Plants: ask for the first sender alone; leave out the agent; leave out read; leave the check out of the words.
for (const [name, lose] of losses)
  it.effect.prop(
    "Q3 nothing starts once " + name + " is gone, before the yes or before the words",
    inputs,
    (draw: Draw) =>
      Effect.gen(function* () {
        const f = yield* talk(draw);
        const chain = [f.guest, f.host] as const;
        const first = yield* f.ask("one" + draw.text, f.shared, chain);
        const second = yield* f.ask("two" + draw.text, f.shared, chain);
        const third = yield* f.say("three" + draw.text, f.shared, chain);
        yield* f.settle(third.request);
        expect(yield* f.admit(first.mine)).toEqual(yes);
        yield* lose(f);
        expect(yield* Effect.flip(f.words(first.mine))).toMatchObject(refused("denied"));
        // The attempt that got no words says that nothing ran.
        yield* f.end(first.mine, "refused");
        expect(yield* f.admit(second.mine)).toEqual(no("access"));
        expect((yield* f.turnRows).at(-1)?.body).toMatchObject(no("access"));
        expect(yield* f.admit({ ...second.mine, attempt: uuid() })).toEqual(no("access"));
        // Its step had not run yet. It hears no at once, and the request is saved, so that the line can say it.
        const held = yield* f.heldOf(third);
        expect(yield* Effect.flip(f.on(f.calls.ask(held)))).toMatchObject(refused("denied"));
        expect(yield* f.admit(ids(held.reference))).toEqual(no("access"));
      }).pipe(Effect.scoped),
    slow,
  );

it.effect.prop(
  "Q3 a writer who lost use before the mail asks for no turn, and rights or posts that nobody can read are no answer",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const { mine } = yield* f.ask("hi" + draw.text);
      const unread = Effect.fnUntraced(function* (
        call: (stream: string) => Effect.Effect<unknown, unknown>,
      ) {
        const before = yield* f.decided;
        for (const stream of [Permissions.STREAM, "os/rooms/" + f.shared.room])
          expect(yield* Effect.flip(call(stream)), stream).toMatchObject(refused("unavailable"));
        expect(yield* f.decided).toEqual(before);
      });
      yield* unread((stream) => f.on(f.turns.admit(f.host, mine), f.broken(stream)));
      expect(yield* f.admit(mine)).toEqual(yes);
      yield* unread((stream) => f.on(f.calls.words(mine), f.broken(stream)));
      const late = yield* f.say("late" + draw.text);
      yield* f.grant(f.shared.room, "user", f.them, "Delete");
      expect(yield* f.settle(late.request)).toMatchObject([mail("denied")]);
      expect(yield* read(f.ledger, f.scout.inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: leave the post out of the check; check it at the yes alone.
it.effect.prop(
  "Q4 a post that was removed before the mail, the request, the yes or the words starts nothing",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const zero = yield* f.say("zero" + draw.text);
      yield* zero.remove;
      expect(yield* f.settle(zero.request)).toMatchObject([mail("removed")]);
      expect(yield* read(f.ledger, f.scout.inbox)).toEqual([]);

      const quiet = yield* f.say("one" + draw.text);
      yield* f.settle(quiet.request);
      const held = yield* f.heldOf(quiet);
      yield* quiet.remove;
      for (let i = 0; i < 2; i++)
        expect(yield* Effect.flip(f.on(f.calls.ask(held)))).toMatchObject(refused("changed"));
      expect(yield* f.admit(ids(held.reference))).toEqual(no("removed"));

      const early = yield* f.ask("two" + draw.text);
      yield* early.remove;
      expect(yield* lines(f)).toEqual(["Mention 1 refused. Post removed. Write a new post."]);
      for (let i = 0; i < 2; i++)
        expect(yield* f.admit({ ...early.mine, attempt: uuid() })).toEqual(no("removed"));

      const late = yield* f.ask("three" + draw.text, f.elsewhere);
      expect(yield* f.admit(late.mine)).toEqual(yes);
      yield* late.remove;
      for (let i = 0; i < 2; i++)
        expect(yield* Effect.flip(f.words(late.mine))).toMatchObject(refused("changed"));
      yield* f.end(late.mine, "refused");
      // Nothing of it holds the next one.
      const next = yield* f.ask("four" + draw.text, f.elsewhere);
      expect(yield* f.admit(next.mine)).toEqual(yes);
      expect(yield* lines(f, undefined, f.elsewhere.path)).toEqual(["@scout is working"]);
    }).pipe(Effect.scoped),
  slow,
);

// Plant: keep the words in the saved request.
it.effect.prop(
  "Q5 the words of a mention and of its answer are in no row of the Ledger, and the prompt's fixed text has none of them",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      for (const at of [f.home, f.shared]) {
        const turn = yield* f.run("sentinel" + draw.text, 1, at);
        expect(turn.text).not.toContain("sentinel");
        expect(turn.text).toContain(f.member);
      }
      const rows = JSON.stringify(yield* f.everything);
      for (const words of ["sentinel", "said "]) expect(rows).not.toContain(words);
    }).pipe(Effect.scoped),
  slow,
);

// Plant: let every open turn of one budget hold the next, as for a job.
it.effect.prop(
  "Q6 an unfinished turn holds the next one of the same person, room and agent, and no other",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      for (const how of ["open", "unknown", "stuck"] as const) {
        const f = yield* talk(draw);
        const first = yield* f.ask("one" + draw.text);
        expect(yield* f.admit(first.mine)).toEqual(yes);
        if (how !== "open") yield* f.end(first.mine, how);
        const next = yield* f.ask("two" + draw.text);
        const free = [
          yield* f.ask("three" + draw.text, f.shared, [f.host]),
          yield* f.ask("four" + draw.text, f.elsewhere),
          yield* f.ask("five" + draw.text, f.home),
        ];
        expect(yield* f.admit(next.mine)).toMatchObject({
          ...wait(how === "unknown" ? "unknown" : "running"),
          line: "It answers your earlier message first.",
        });
        expect((yield* lines(f)).at(-1)).toBe(
          "@scout received. It answers your earlier message first.",
        );
        for (const { mine } of draw.order ? free : free.toReversed())
          expect(yield* f.admit(mine)).toEqual(yes);
        if (how !== "stuck") yield* f.end(first.mine);
        expect(yield* f.admit(next.mine)).toMatchObject(wait("running"));
        yield* f.cost(first.mine, null);
        expect(yield* f.admit(next.mine)).toEqual(yes);
      }
    }).pipe(Effect.scoped),
  slow,
);

const heldLine = "@scout is waiting. This room's budget for it is used up.";
// Plants: count a missing cost as $0; let the asker pay; one budget for each asker; start at $0.
it.effect.prop(
  "Q7 the one who summoned pays from one budget for the room, and $0, a spent budget and ten missing costs each hold the next turn",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const last = Effect.map(lines(f), (all) => all.at(-1));
      const zero = yield* f.ask("zero" + draw.text);
      for (const amount of [0, undefined]) {
        f.money.budget = amount;
        expect(yield* f.admit(zero.mine)).toMatchObject(wait("unset"));
        expect(yield* last).toBe(heldLine);
      }
      f.money.fail = new Error("away");
      expect(yield* Effect.flip(f.admit(zero.mine))).toMatchObject(refused("unavailable"));
      // A line that nobody can tell now never keeps somebody from their room.
      expect(yield* last).toBe("@scout received");
      expect(yield* f.turnRows).toHaveLength(1);
      f.money.fail = undefined;
      f.money.budget = 3;
      expect(yield* f.admit(zero.mine)).toEqual(yes);
      yield* f.end(zero.mine);
      yield* f.cost(zero.mine, 1);
      // Noor asks Ada's agent in the same room. Ada pays, out of the same amount.
      const theirs = yield* f.run("hers" + draw.text, 2, f.shared, [f.host]);
      expect(theirs.asked).toMatchObject({ payer: f.member, budget: zero.asked.budget });
      const spent = yield* f.ask("spent" + draw.text);
      expect(yield* f.admit(spent.mine)).toMatchObject({
        ...wait("spent"),
        line: "This room's budget for it is used up.",
      });
      expect(yield* last).toBe(heldLine);
      // Another room has an amount of its own, and there nine turns without a cost still let a tenth start.
      for (let n = 0; n < TEN; n++)
        yield* f.run("miss" + n, null, f.elsewhere, [draw.order && n % 2 ? f.host : f.guest]);
      const eleventh = yield* f.ask("more" + draw.text, f.elsewhere);
      expect(yield* f.admit(eleventh.mine)).toMatchObject(wait("missing"));
      expect((yield* lines(f, undefined, f.elsewhere.path)).at(-1)).toBe(heldLine);
      expect(yield* f.budgetRows).toHaveLength(2);
    }).pipe(Effect.scoped),
  slow,
);

const cutLine = "@scout did not finish. It may have cost money. Ask again.";
const unpaidLine = "@scout could not start. Nothing was paid.";
type Step = (f: Talk, turn: Turn) => Effect.Effect<unknown, unknown>;
/** One mention as it goes on, and the line its writer reads at each point. */
const trace: readonly (readonly [string, Step, readonly string[]])[] = [
  ["the mail is there", () => Effect.void, ["@scout received"]],
  ["the turn started", (f, { mine }) => f.admit(mine), ["@scout is working"]],
  ["it ended", (f, { mine }) => f.end(mine), ["@scout is working"]],
  ["it was answered", (f, { held }) => f.answer(held.reference, "done"), []],
];
// Plants: show the state to everybody who reads the room; send it to a computer that did not ask for it.
it.effect.prop(
  "Q8 the writer of a mention reads how its turn stands, and nobody else does",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hi" + draw.text);
      for (const [point, go, line] of trace) {
        yield* go(f, turn);
        expect(yield* lines(f), point).toEqual(line);
        expect(yield* lines(f, [f.host]), point).toEqual([]);
        // An older laptop reads what it always read.
        const old = yield* (yield* f.reader()).pull("history", f.shared.path, false);
        expect(linesOf(old.rows), point).toEqual(["@scout received"]);
        expect(JSON.stringify(old)).not.toMatch(/"turn"|"answer"/u);
      }
    }).pipe(Effect.scoped),
  slow,
);

/** Every way a started turn can come to nothing, and its line. */
const failures: readonly (readonly [string, Step, string])[] = [
  ...["stuck", "malformed", "unknown"].map(
    (how) =>
      [how, (f, { mine }) => f.end(mine, how), cutLine] as const satisfies readonly [
        string,
        Step,
        string,
      ],
  ),
  ["refused", (f, { mine }) => f.end(mine, "refused"), unpaidLine],
  [
    "nothing to say",
    (f, { mine, held }) =>
      Effect.andThen(f.end(mine), f.answer(held.reference, " \n", { reason: "cancelled" })),
    cutLine,
  ],
  [
    "no right to say it",
    (f, { mine, held }) =>
      Effect.gen(function* () {
        yield* f.end(mine);
        yield* f.grant(f.shared.room, "agentWriter", f.subject, "Delete");
        yield* f.answer(held.reference, "words");
        yield* f.grant(f.shared.room, "agentWriter", f.subject);
        // What was saved first stays.
        yield* f.answer(held.reference, "later");
      }),
    cutLine,
  ],
  [
    "stopped before it was posted",
    (f, { mine }) => Effect.andThen(f.end(mine), f.scout.exit),
    cutLine,
  ],
];
// Plants: call an answer that was not posted answered; wait for an agent that was stopped.
it.effect.prop(
  "Q8 a turn that brings no answer says whether it may have cost money, and one that can never start says it did not",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      for (const [how, go, line] of failures) {
        const f = yield* talk(draw);
        const turn = yield* f.ask("hi" + draw.text);
        yield* f.admit(turn.mine);
        yield* go(f, turn);
        expect(yield* lines(f), how).toEqual([line]);
        expect(said((yield* (yield* f.reader()).pull("history", f.shared.path)).rows)).toEqual([]);
      }
      const f = yield* talk(draw);
      yield* f.ask("hi" + draw.text);
      yield* f.scout.exit;
      expect(yield* lines(f)).toEqual([unpaidLine]);
    }).pipe(Effect.scoped),
  slow,
);

/** A line as somebody reads it who may use the agent and not read its room. */
const unnamed = (line: string) => line.replace("@scout", "Mention 1");
const held: readonly (readonly [string, Step, string])[] = [
  ["the budget holds it", () => Effect.void, heldLine],
  [
    "an earlier one is not finished",
    (f, turn) =>
      Effect.gen(function* () {
        f.money.budget = 30;
        yield* f.admit(turn.mine);
        const next = yield* f.ask("next", undefined, [f.host]);
        yield* f.admit(next.mine);
      }).pipe(Effect.scoped),
    "@scout received. It answers your earlier message first.",
  ],
  ["the agent was stopped", (f) => f.scout.exit, unpaidLine],
  [
    "the agent is not signed in",
    (f, { held: { reference } }) =>
      Effect.andThen(
        f.turns.signedOut(reference),
        f.end({ reference, turn: reference, attempt: reference }, "refused"),
      ),
    "@scout is not signed in, so it did not start. Nothing was paid.",
  ],
];
// Plants: give somebody who may not read the agent's room no state; give them the whole entry.
it.effect.prop(
  "Q8 somebody who may use an agent but not read its room reads the same states of their own mention, and nothing that names the agent or its room",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      /** Noor's last mention, as she reads it now, and as she reads it when she may also read the agent's room. */
      const reads = Effect.fnUntraced(function* (f: Talk, line: string | undefined, how: string) {
        const { rows } = yield* (yield* f.reader([f.host])).pull("history", f.shared.path);
        expect(linesOf(rows).slice(-1), how).toEqual(line ? [unnamed(line)] : []);
        const entries = rows.flatMap((row) => (row._tag === "posted" ? (row.mentions ?? []) : []));
        for (const entry of entries)
          expect(
            Object.keys(entry).filter((key) => !["send", "state", "turn"].includes(key)),
          ).toEqual([]);
        const old = yield* (yield* f.reader([f.host])).pull("history", f.shared.path, false);
        expect(JSON.stringify(old)).not.toContain('"turn"');
        yield* f.grant(f.home.room, "reader", f.me, "Write", f.guest);
        expect((yield* lines(f, [f.host])).slice(-1), how).toEqual(line ? [line] : []);
        yield* f.grant(f.home.room, "reader", f.me, "Delete", f.guest);
      });
      const f = yield* talk(draw);
      const turn = yield* f.ask("hi" + draw.text, f.shared, [f.host]);
      for (const [point, go, line] of trace) {
        yield* go(f, turn);
        yield* reads(f, line[0], point);
      }
      for (const [how, go, line] of failures) {
        const f = yield* talk(draw);
        const turn = yield* f.ask("hi" + draw.text, f.shared, [f.host]);
        yield* f.admit(turn.mine);
        yield* go(f, turn);
        yield* reads(f, line, how);
      }
      for (const [how, go, line] of held) {
        const f = yield* talk(draw);
        f.money.budget = 0;
        const turn = yield* f.ask("hi" + draw.text, f.shared, [f.host]);
        yield* go(f, turn);
        yield* reads(f, line, how);
      }
    }).pipe(Effect.provideService(ReadsSignedOut, true), Effect.scoped),
  slow,
);

const withheldLine =
  "@scout cannot show its answer, because you may no longer use this agent. It may have cost money.";
// Plants: call a turn whose answer is kept back working; keep saying so once the right is back; say it of a turn that was cut.
it.effect.prop(
  "Q8 a person who loses the use of an agent while its turn runs reads that its answer is not shown and may have cost money, and gets the answer once when their use is back",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      // Noor loses the agent's own room, without and with its name to read. Ada loses the room of the post.
      for (const who of ["Noor", "Noor, a reader", "Ada"]) {
        const f = yield* talk(draw);
        const chain = who === "Ada" ? ([f.guest] as const) : ([f.host] as const);
        const as = who === "Noor" ? unnamed : (line: string) => line;
        if (who === "Noor, a reader") yield* f.grant(f.home.room, "reader", f.me, "Write", f.guest);
        const use = (type: "Write" | "Delete") =>
          who === "Ada"
            ? f.grant(f.shared.room, "user", f.them, type)
            : f.grant(f.home.room, "user", f.me, type, f.guest);
        const reads = lines(f, [...chain]);
        const turn = yield* f.ask("hi" + draw.text, f.shared, [...chain]);
        yield* f.admit(turn.mine);
        yield* use("Delete");
        expect(yield* reads, who).toEqual([as(withheldLine)]);
        yield* f.end(turn.mine);
        yield* f.cost(turn.mine, 1);
        expect(yield* reads, who).toEqual([as(withheldLine)]);
        yield* use("Write");
        expect(yield* reads, who).toEqual([as("@scout is working")]);
        for (const words of ["there", "again"]) yield* f.answer(turn.held.reference, words);
        expect(yield* reads, who).toEqual([]);
        const { rows } = yield* (yield* f.reader([...chain])).pull("history", f.shared.path);
        expect(said(rows), who).toEqual(["there"]);
        // An answer that is there stays, and a turn that was cut has none to keep back.
        const cut = yield* f.ask("then" + draw.text, f.shared, [...chain]);
        yield* f.admit(cut.mine);
        yield* use("Delete");
        yield* f.end(cut.mine, "stuck");
        expect(yield* reads, who).toEqual([as(cutLine)]);
      }
    }).pipe(Effect.scoped),
  slow,
);

// Plant: look at `unknown` also once the turn has its end.
it.effect.prop(
  "Q8 a turn that nobody knew of for a while and that then ended waits for its answer like any other, and never tells its person to ask again",
  { ...inputs, late: Schema.Boolean },
  ({ late, ...draw }: Draw & { readonly late: boolean }) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const reads = lines(f, [f.host]);
      const { mine, held } = yield* f.ask("hi" + draw.text, f.shared, [f.host]);
      const use = (type: "Write" | "Delete") => f.grant(f.home.room, "user", f.me, type, f.guest);
      yield* f.admit(mine);
      // The two reports can come in either order.
      for (const how of late ? ["ended", "unknown"] : ["unknown", "ended"]) yield* f.end(mine, how);
      expect(yield* reads).toEqual([unnamed("@scout is working")]);
      yield* use("Delete");
      expect(yield* reads).toEqual([unnamed(withheldLine)]);
      yield* use("Write");
      yield* f.answer(held.reference, "there");
      expect(yield* reads).toEqual([]);
    }).pipe(Effect.scoped),
  slow,
);

/** How the turns stand under the posts that somebody reads, whatever words that has. */
const standing = (f: Talk, chain: Parameters<Talk["reader"]>[0]) =>
  Effect.gen(function* () {
    const { rows } = yield* (yield* f.reader(chain)).pull("history", f.shared.path);
    return rows
      .flatMap((row) => (row._tag === "posted" ? (row.mentions ?? []) : []))
      .map(({ turn }) => turn);
  });
// Plant: ask for the first person alone.
it.effect.prop(
  "Q8 an answer is also kept back while a second person behind the post may not use the agent: the first one alone reads so, and it is shown once that right is back",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      for (const from of ["the agent's own room", "the room of the post"]) {
        const f = yield* talk(draw);
        // Ada is first behind the post, and Noor second.
        const [chain, first, second] = [[f.guest, f.host], [f.guest], [f.host]] as const;
        const own = from === "the agent's own room";
        // Noor owns the room of the post, so there Noor is the first and Ada the second.
        const [asked, asker, other] = own
          ? [chain, first, second]
          : [[f.host, f.guest], second, first];
        const use = (type: "Write" | "Delete") =>
          own
            ? f.grant(f.home.room, "user", f.me, type, f.guest)
            : f.grant(f.shared.room, "user", f.them, type);
        const { mine, held } = yield* f.ask("hi" + draw.text, f.shared, [...asked] as never);
        yield* f.admit(mine);
        yield* f.end(mine);
        expect(yield* standing(f, [...asker]), from).toEqual(["working"]);
        yield* use("Delete");
        expect(yield* standing(f, [...asker]), from).toEqual(["withheld"]);
        expect(yield* standing(f, [...other]), from).toEqual([]);
        yield* use("Write");
        yield* f.answer(held.reference, "there");
        expect(yield* standing(f, [...asker]), from).toEqual(["answered"]);
      }
    }).pipe(Effect.scoped),
  slow,
);

// Plants: leave a mention without a turn as received; say it of any process; say it when the turns cannot be read; ask by the name alone.
it.effect.prop(
  "Q8 a mention whose agent was stopped before its step ran could not start, also once another one has its name, and one whose agent may come back still waits",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      yield* f.ask("first" + draw.text, f.elsewhere);
      const other = yield* f.start("other");
      const { request } = yield* f.say("and @other" + draw.text);
      yield* f.settle(request);
      const both = (line: string) => [line, "@other received"];
      expect(yield* lines(f)).toEqual(both("@scout received"));
      yield* f.scout.down;
      expect(yield* lines(f)).toEqual(both("@scout received"));
      yield* f.scout.exit;
      yield* other.exit;
      expect(yield* lines(f)).toEqual(both(unpaidLine));
      // Nobody can tell now whether a turn was paid.
      const { mentions } = request;
      const { target, send } = mentions[0]!;
      if (target._tag !== "found") return expect.fail("no agent");
      const told = f
        .broken("os/turns")
        .transaction((tx) => ({ said: f.turns.states(tx)(send, target.to) }));
      expect((yield* told).said).toBeUndefined();
      yield* f.again;
      expect(yield* lines(f)).toEqual(both(unpaidLine));
    }).pipe(Effect.scoped),
  slow,
);

// Plant: ask by the name alone, in the request and in the look.
it.effect.prop(
  "Q1 an agent that is started again under a name that was free gets nothing of the old one's mentions, and turns of its own",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const asked = yield* f.ask("one" + draw.text);
      const quiet = yield* f.say("two" + draw.text);
      yield* f.settle(quiet.request);
      const mail = yield* f.heldOf(quiet);
      yield* f.scout.exit;
      const next = yield* f.again;
      const before = yield* f.decided;
      expect(yield* Effect.flip(f.on(f.calls.ask(mail)))).toMatchObject(refused("denied"));
      expect(yield* f.decided).toEqual(before);
      expect(yield* f.admit(asked.mine)).toEqual(no("ended"));
      const turn = yield* f.ask("three" + draw.text);
      expect(turn.origin.start).toBe(next.to.id);
      expect(turn.origin.start).not.toBe(asked.origin.start);
      expect(yield* f.admit(turn.mine)).toEqual(yes);
      expect(yield* lines(f)).toEqual([unpaidLine, unpaidLine, "@scout is working"]);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: today's filter, which gives a prompt that has not joined its own person's posts alone; give it every agent's post.
it.effect.prop(
  "Q8 an answer comes to the one who asked before they join, and to anybody else only after",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      yield* f.run("mine" + draw.text);
      yield* f.run("hers" + draw.text, 1, f.shared, [f.host]);
      const [mine, hers] = ["said mine" + draw.text, "said hers" + draw.text];
      const all = Effect.fnUntraced(function* (
        who: Reader,
        kind: "history" | "personal",
        answers = true,
      ) {
        const rows: Rows[number][] = [];
        for (let after = 0; ;) {
          const page = yield* who.pull(kind, f.shared.path, answers, after);
          rows.push(...page.rows);
          after = page.through;
          if (after === page.head) return said(rows);
        }
      });
      for (const pageRows of [undefined, 1]) {
        const me = yield* f.reader([f.guest], pageRows);
        const them = yield* f.reader([f.host], pageRows);
        expect(yield* all(me, "personal")).toEqual([mine]);
        expect(yield* all(them, "personal")).toEqual([hers]);
        expect(yield* all(me, "personal", false)).toEqual([]);
        for (const who of [me, them]) expect(yield* all(who, "history")).toEqual([mine, hers]);
      }
      // The one who asked is told of the answer at once, and nobody is told of a post that is not theirs.
      const me = yield* f.reader();
      const them = yield* f.reader([f.host]);
      const { room } = f.shared;
      const [toMe, toThem] = (yield* f.answers).map(({ request }) => keyOf(request.send));
      expect(yield* me.hears(room, [toMe!])).toBe(true);
      expect(yield* me.hears(room, [toThem!])).toBe(false);
      expect(yield* them.hears(room, [toMe!, toThem!])).toBe(true);
      expect(yield* me.hears(room, [])).toBe(false);
      const pin = yield* me.run(me.client.open(f.shared.path));
      const { state } = yield* me.run(me.client.change(join(pin, 1)));
      if (!("join" in state)) return expect.fail("joined");
      yield* f.run("next" + draw.text, 1, f.shared, [f.host]);
      const pull = { _tag: "updates", read: pin, join: state.join, after: state.start } as const;
      const page = yield* me.run(me.client.page({ ...pull, answers: true }));
      expect(said(page.rows)).toEqual(["said next" + draw.text]);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: tell a laptop of posts only once it joined; leave the states out of what the project answers a laptop.
it.effect.prop(
  "Q8 a laptop that did not join is told of the answer to its own person, and reads it and each state through the project",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const host = yield* projectHost(
        f.ledger,
        f.computer,
        f.root,
        f.programs,
        { rooms: f.rooms, options: f.options, states: f.turns.states },
        f.content,
      );
      const { home, ledger } = yield* laptop(f.member);
      const prepared = yield* home.prepare(f.project, f.member, f.other);
      const binding = yield* host.register(prepared);
      const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
      const { posts } = routing({
        ledger,
        computer: { project: f.project, place },
        root: binding.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
        outgoingOnly: true,
      }).remote(link);
      const read = Effect.gen(function* () {
        const pin = yield* posts.open(f.shared.path);
        const { rows } = yield* posts.page({
          _tag: "personal",
          read: pin,
          after: Revision.make(0),
          answers: true,
        });
        return [linesOf(rows), said(rows)];
      });
      const woken: string[] = [];
      yield* host.wakes(binding).pipe(
        Stream.runForEach((room) => Effect.sync(() => woken.push(room))),
        Effect.forkScoped,
      );
      const settled = Effect.repeat(Effect.yieldNow, { times: 500 });
      yield* settled;
      const turn = yield* f.ask("hi" + draw.text);
      yield* f.run("hers" + draw.text, 1, f.shared, [f.host]);
      expect(yield* f.admit(turn.mine)).toEqual(yes);
      yield* settled;
      expect(woken).toEqual([]);
      expect(yield* read).toEqual([["@scout is working"], []]);
      yield* f.end(turn.mine);
      yield* f.answer(turn.held.reference, "there" + draw.text);
      yield* settled;
      expect(woken).toEqual([f.shared.room]);
      expect(yield* read).toEqual([[], ["there" + draw.text]]);
    }).pipe(Effect.scoped),
  slow,
);

/** The one place of these laws that has the sentence. */
const awayLine = "@scout received. The agent is away. This goes on by itself once it is back.";
const queuedLine = "@scout received. It answers your earlier message first.";
/** Each thing a mention can wait for or come to, its line with an agent that is there, and with one that is away. */
const table: readonly (readonly [string, Step, string | undefined, string | undefined])[] = [
  ["nothing holds it", () => Effect.void, "@scout received", awayLine],
  [
    "an earlier one runs",
    (f, first) => Effect.andThen(f.admit(first.mine), f.ask("next")).pipe(Effect.scoped),
    queuedLine,
    awayLine,
  ],
  [
    "nobody knows how an earlier one ended",
    (f, first) =>
      Effect.gen(function* () {
        yield* f.admit(first.mine);
        yield* f.end(first.mine, "unknown");
        yield* f.ask("next");
      }).pipe(Effect.scoped),
    queuedLine,
    awayLine,
  ],
  ["no budget", (f) => Effect.sync(() => void (f.money.budget = undefined)), heldLine, heldLine],
  ["a budget of $0", (f) => Effect.sync(() => void (f.money.budget = 0)), heldLine, heldLine],
  [
    "the budget is spent",
    (f, { mine }) =>
      Effect.gen(function* () {
        yield* f.admit(mine);
        yield* f.end(mine);
        yield* f.cost(mine, 30);
        yield* f.ask("next");
      }).pipe(Effect.scoped),
    heldLine,
    heldLine,
  ],
  ["it is paused", (f) => f.pause, "@scout received", "@scout received"],
  ["its own process restarts", (f) => f.scout.down, "@scout received", "@scout received"],
  ["it was stopped", (f) => f.scout.exit, unpaidLine, unpaidLine],
  [
    "the asker may not use it any more",
    (f) => f.grant(f.shared.room, "user", f.them, "Delete"),
    unpaidLine,
    unpaidLine,
  ],
  ["it had its yes", (f, { mine }) => f.admit(mine), "@scout is working", "@scout is working"],
  [
    "it was cut",
    (f, { mine }) => Effect.andThen(f.admit(mine), f.end(mine, "stuck")),
    cutLine,
    cutLine,
  ],
  [
    "it was answered",
    (f, { mine, held }) =>
      Effect.gen(function* () {
        yield* f.admit(mine);
        yield* f.end(mine);
        yield* f.answer(held.reference, "done");
      }),
    undefined,
    undefined,
  ],
];
// Plants: ask whether it is away before anything else; say it after a yes.
it.effect.prop(
  "W3 a mention says that its agent is away only while nothing else holds it but an earlier one, and it had no yes",
  { ...inputs, away: Schema.Boolean },
  ({ away, ...draw }: Draw & { readonly away: boolean }) =>
    Effect.gen(function* () {
      for (const [what, go, here, gone] of table) {
        const f = yield* talk(draw);
        const turn = yield* f.ask("hi" + draw.text);
        f.link.away = away;
        yield* go(f, turn);
        const line = away ? gone : here;
        expect((yield* lines(f)).slice(-1), what).toEqual(line ? [line] : []);
      }
      // A mention whose step did not ask yet has no turn to speak of.
      const f = yield* talk(draw);
      f.link.away = away;
      const { request } = yield* f.say("hi" + draw.text);
      yield* f.settle(request);
      expect(yield* lines(f)).toEqual(["@scout received"]);
    }).pipe(Effect.scoped),
  slow,
);

// Plant: say it once for each mention.
it.effect.prop(
  "W5 an agent that goes away, comes back and goes away again says so under both open questions each time, and saves nothing",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      for (const text of ["one", "two"]) yield* f.ask(text + draw.text);
      const me = yield* f.reader();
      // The agent's own process writes its takes and its journal whenever it gets to them.
      const saved = Effect.map(f.everything, (rows) =>
        rows.filter(({ stream }) => !/^(?:journal\/|os\/takes$)/u.test(stream)),
      );
      const before = yield* saved;
      for (const away of [true, true, false, true, false]) {
        f.link.away = away;
        const line = away ? awayLine : "@scout received";
        const { rows } = yield* me.pull("history", f.shared.path);
        expect(linesOf(rows)).toEqual([line, line]);
      }
      expect(yield* saved).toEqual(before);
    }).pipe(Effect.scoped),
  slow,
);

// Plant: show the state to everybody who reads the post.
it.effect.prop(
  "W6 only the one who asked reads that the agent is away, in one sentence that says nothing else of it",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      yield* f.ask("mine" + draw.text);
      yield* f.ask("hers" + draw.text, f.shared, [f.host]);
      const page = Effect.fnUntraced(function* (chain: Parameters<Talk["reader"]>[0]) {
        return (yield* (yield* f.reader(chain)).pull("history", f.shared.path)).rows;
      });
      const [ada, noor] = [yield* page([f.guest]), yield* page([f.host])];
      f.link.away = true;
      const away = [yield* page([f.guest]), yield* page([f.host])] as const;
      // Each has a question of their own, and is a bystander of the other's.
      expect(linesOf(away[0])).toEqual([awayLine]);
      expect(linesOf(away[1])).toEqual([unnamed(awayLine)]);
      // One word crosses, and nothing else is new.
      const without = (rows: Rows) => JSON.stringify(rows).replaceAll(',"turn":"away"', "");
      expect(away.map(without)).toEqual([ada, noor].map((rows) => JSON.stringify(rows)));
      yield* f.grant(f.shared.room, "user", f.them, "Delete");
      expect(yield* lines(f)).toEqual([unpaidLine]);
      yield* f.grant(f.shared.room, "reader", f.them, "Delete");
      expect(yield* Effect.flip(page([f.guest]))).toMatchObject({ reason: "denied" });
    }).pipe(Effect.scoped),
  slow,
);

// Plant: send it to every computer.
it.effect.prop(
  "W7 a computer that does not ask for the states gets the same page, whether the agent is away or not",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      yield* f.ask("hi" + draw.text);
      const me = yield* f.reader();
      const old = Effect.map(me.pull("history", f.shared.path, false), (page) =>
        JSON.stringify(page),
      );
      const before = yield* old;
      f.link.away = true;
      expect(yield* old).toBe(before);
      expect(before).not.toContain('"turn"');
      expect(yield* lines(f)).toEqual([awayLine]);
    }).pipe(Effect.scoped),
  slow,
);

/** One prompt in the shared room, with the turns of the project behind its rows. */
const tab = Effect.fnUntraced(function* (f: Talk, chain?: Parameters<Talk["reader"]>[0]) {
  const made = yield* f.reader(chain);
  const { prompt } = made.p.fabsh(f.options);
  const { page, membership, change } = made.client;
  const shell = {
    prompt: (path: string) =>
      Effect.map(prompt(path), (opened) => ({
        ...opened,
        display: Effect.map(opened.display, (display) => ({
          ...display,
          page,
          membership,
          change,
        })),
      })),
  };
  return yield* screen(made, shell, f.shared.path);
});
type Tab = Effect.Success<ReturnType<typeof tab>>;
const joinRoom = Effect.fnUntraced(function* (s: Tab) {
  yield* s.send(key("pageup"));
  yield* s.see("Join for updates");
  yield* s.send(key("j", "j"));
  yield* s.see("Joined for updates");
  yield* s.send(key("escape"));
  yield* s.see("> ");
});
const close = (s: Tab) => Effect.andThen(s.end, Fiber.join(s.fiber));
/** How often a prompt printed these words. The look-back is a screen of its own, painted again at each change, and shows them once at most. */
const count = (s: Tab, words: string) => {
  const times = (text: string) => text.split(words).length - 1;
  const [first = "", ...opened] = s.output.join("").split("\u001b[?1049h");
  let printed = first;
  for (const part of opened) {
    const [screen = "", ...after] = part.split("\u001b[?1049l");
    for (const frame of screen.split("\u001b[H\u001b[J")) expect(times(frame)).toBeLessThan(2);
    printed += after.join("");
  }
  return times(printed);
};

// Plants: today's pull, which asks for no answers; keep today's filter, where an answer waits for a join.
it.effect.prop(
  "Q8 the answer shows once in each prompt of the asker, before and after they join: one that stays open, and one opened after another was closed in the wait",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const step = TestClock.adjust("11 seconds");
      const closed = yield* tab(f);
      const stays = yield* tab(f);
      const stranger = yield* tab(f, [f.host]);
      const words = "that" + draw.id;
      const turn = yield* f.ask("which" + draw.id);
      yield* step;
      yield* stays.see("@scout received");
      yield* f.admit(turn.mine);
      yield* step;
      yield* stays.see("@scout is working");
      yield* close(closed);
      yield* f.end(turn.mine);
      yield* f.cost(turn.mine, 1);
      yield* f.answer(turn.held.reference, words);
      const later = yield* tab(f);
      yield* later.see(words);
      yield* step;
      yield* stays.see(words);
      // Everything that reads the room again: a join, which counts for each prompt of this person, the whole history and quiet looks.
      yield* joinRoom(stays);
      yield* later.send(key("pageup"));
      yield* later.see("h Read history");
      yield* later.send(key("h", "h"), key("escape"));
      yield* step;
      yield* f.run("again" + draw.id);
      const next = "said again" + draw.id;
      yield* step;
      for (const s of [stays, later]) yield* s.see(next);
      yield* step;
      for (const s of [stays, later, stranger]) yield* s.latest;
      for (const s of [stays, later, stranger]) yield* close(s);
      for (const s of [stays, later])
        for (const said of [words, next]) expect(count(s, said)).toBe(1);
      expect(count(stays, "@scout is working")).toBe(1);
      expect(count(later, "@scout is working")).toBe(0);
      for (const s of [closed, stranger])
        for (const said of [words, next]) expect(count(s, said)).toBe(0);
    }).pipe(Effect.scoped),
  slow,
);

// Plant: look the names of an answer up, as for a person's post.
it.effect.prop(
  "Q10 an answer is plain text that wakes nobody, whatever names and characters are in it",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const other = yield* f.start("other");
      const turn = yield* f.ask("hi" + draw.text);
      yield* f.admit(turn.mine);
      yield* f.end(turn.mine);
      const mails = (yield* read(f.ledger)).length;
      const words = "@scout @other @nobody \u001b[2J\u0007" + draw.text;
      yield* f.answer(turn.held.reference, words);
      expect(yield* f.answers).toMatchObject([
        {
          decision: { _tag: "posted" },
          request: { mentions: [], senders: [f.agent], answers: { post: turn.request.send } },
        },
      ]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(f.worker().watch);
          yield* TestClock.adjust("11 seconds");
        }),
      );
      expect(yield* read(f.ledger)).toHaveLength(mails);
      expect(yield* read(f.ledger, other.inbox)).toEqual([]);
      expect(yield* read(f.ledger, f.scout.inbox)).toHaveLength(1);
      const { rows } = yield* (yield* f.reader()).pull("history", f.shared.path);
      expect(said(rows)).toEqual([words]);
      const shown = yield* tab(f);
      yield* shown.see("@nobody");
      yield* close(shown);
      expect(shown.log.find((line) => line.includes("@nobody"))).toContain("\\u001b[2J\\u0007");
    }).pipe(Effect.scoped),
  slow,
);

// Plants: post a long answer as it is; say nothing of a part that is missing.
it.effect.prop(
  "Q10 an answer that is too long or not whole is one post that says so",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const note = "\n(The rest is missing.)";
      const long = "👋é\u0000".repeat(600);
      const cases = [
        ["short" + draw.text, { whole: false }],
        ["short" + draw.text, { reason: "max_tokens" }],
        [long, {}],
      ] as const;
      for (const [text, more] of cases) {
        const { mine, held } = yield* f.ask("hi" + draw.text);
        yield* f.admit(mine);
        yield* f.end(mine);
        yield* f.cost(mine, 1);
        yield* f.answer(held.reference, text, more);
        const { rows } = yield* (yield* f.reader()).pull("history", f.shared.path);
        const shown = said(rows).at(-1)!;
        const part = shown.slice(0, -note.length);
        expect(shown).toBe(part + note);
        if (text !== long) expect(part).toBe(text);
        else {
          expect(long.startsWith(part)).toBe(true);
          expect(Buffer.from(part).toString()).toBe(part);
          const size = Buffer.byteLength(JSON.stringify(shown));
          expect([size <= f.place.limit!, size > f.place.limit! - 20]).toEqual([true, true]);
        }
      }
    }).pipe(Effect.scoped),
  slow,
);

// Plant: take anybody's post of that id for the answer.
it.effect.prop(
  "Q10 a person who took the id of an answer for a post of their own did not answer, and the agent does not overwrite it",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const { mine, held } = yield* f.ask("hi" + draw.text);
      yield* f.admit(mine);
      yield* f.end(mine);
      const by = yield* f.session([f.guest]);
      yield* by.post("mine", f.shared.path, Program.DeliveryId.make("answer:" + held.reference));
      const before = yield* f.decided;
      expect(yield* Effect.flip(f.answer(held.reference, "x"))).toMatchObject(refused("changed"));
      expect(yield* f.decided).toEqual(before);
      // That no is final, so the line does not wait for more.
      expect(yield* lines(f)).toEqual([cutLine]);
    }).pipe(Effect.scoped),
  slow,
);
