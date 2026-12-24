// What the saved rows of a delivery say of its place in the queue, as the question before a stop saves it.
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import { c6, commitOf, delivery, desk, deliveries, replaced } from "./DeliveryRows.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { standingOf } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Rows = ReturnType<typeof delivery>;
type State = "unknown" | "queued" | "withdrawing";
/**
 * A fact as the table names it: the state, the row that showed the entry, and whose request it is. One on its way out keeps its row, so that
 * the entry seen last can be told. Null: the question says nothing.
 */
type Told = readonly [State, row: number, entry: "own" | string] | null;
type Case = readonly [string, (d: Rows) => readonly Effect.Effect<string>[], Told];

/** Written by hand: each mix of rows, and what they say. A row is counted from 1. */
const table: readonly Case[] = [
  ["no request yet", (d) => [d.found], null],
  ["a request with no answer", (d) => [d.found, d.asked()], ["unknown", 2, "own"]],
  ["sent again, and no answer yet", (d) => [d.found, d.asked(), d.asked(2)], ["unknown", 2, "own"]],
  [
    "in the queue",
    (d) => [d.found, d.asked(), d.answered(1, "QueueEntry", true)],
    ["queued", 3, "own"],
  ],
  [
    "in the queue by the second try",
    (d) => [d.found, d.asked(), d.asked(2), d.answered(2, "QueueEntry", true)],
    ["queued", 4, "own"],
  ],
  [
    "in the queue, and asked once more",
    (d) => [d.found, d.asked(), d.answered(1, "QueueEntry", true), d.asked(2)],
    ["queued", 3, "own"],
  ],
  ["refused", (d) => [d.found, d.asked(), d.answered(1, "NotReady", true)], null],
  [
    "refused, with no word on others",
    (d) => [d.asked(), d.answered(1, "HostRefused", false)],
    null,
  ],
  [
    "the first with no answer, the second refused with no word on the first",
    (d) => [d.found, d.asked(), d.asked(2), d.answered(2, "HostRefused", false)],
    ["unknown", 2, "own"],
  ],
  [
    // The host keeps nothing of a refusal, so the first is judged anew when it arrives.
    "the first with no answer, the second refused",
    (d) => [d.found, d.asked(), d.asked(2), d.answered(2, "NotReady", true)],
    ["unknown", 2, "own"],
  ],
  [
    "the first with no answer, the second finds that its entry is out",
    (d) => [d.found, d.asked(), d.asked(2), d.answered(2, "EntryWithdrawn", true)],
    null,
  ],
  [
    "refused, and asked again",
    (d) => [d.found, d.asked(), d.answered(1, "NotReady", true), d.asked(2)],
    ["unknown", 4, "own"],
  ],
  ["another's entry", (d) => [d.found, d.saw(1, "x")], ["queued", 2, "x"]],
  ["another's, as an older version saved it", (d) => [d.found, d.saw(1, "x", true)], null],
  ["another's, and then the next one", (d) => [d.saw(1, "x"), d.saw(2, "y")], ["queued", 2, "y"]],
  [
    "beaten by another's entry",
    (d) => [d.asked(), d.saw(1, "x"), d.answered(1, "AlreadyQueued", true)],
    ["queued", 2, "x"],
  ],
  [
    "being taken out",
    (d) => [d.asked(), d.answered(1, "QueueEntry", true), d.leaving(replaced, [d.own])],
    ["withdrawing", 2, "own"],
  ],
  [
    "being taken out, and never answered",
    (d) => [d.asked(), d.leaving({ _tag: "failed", why: "conflict" }, [d.own])],
    ["withdrawing", 1, "own"],
  ],
  [
    "on its way out, and the host says that it is out",
    (d) => [d.asked(), d.leaving(replaced, [d.own]), d.answered(1, "EntryWithdrawn", true)],
    null,
  ],
  [
    "on its way out after another's entry beat it, which stays there",
    (d) => [
      d.asked(),
      d.saw(1, "x"),
      d.answered(1, "AlreadyQueued", true),
      d.leaving(replaced, [d.own]),
    ],
    ["queued", 2, "x"],
  ],
  [
    "it ends, and another's entry stays",
    (d) => [d.saw(1, "x"), d.leaving(replaced, [])],
    ["queued", 1, "x"],
  ],
  [
    "it left",
    (d) => [d.asked(), d.leaving({ _tag: "withdrawn", account: "octocat" }, [d.own]), d.left],
    null,
  ],
  [
    "it merged",
    (d) => [d.asked(), d.answered(1, "QueueEntry", true), d.landed(commitOf("a1"))],
    null,
  ],
];

// Plants: leave a request with no answer out; show a refused request; take the newest row for the one that set the state.
it.effect.prop(
  "DW3 each mix of saved rows gives the state written by hand, and never one of a delivery that is over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const [name, rows, told] of table) {
        const { to } = yield* f.job();
        const d = delivery(f, to);
        // It finds its change before it does anything else.
        yield* d.found;
        const saved = [];
        for (const row of rows(d)) saved.push(yield* row);
        const { facts } = yield* f.ask(to);
        if (!told) {
          expect(facts, name).toEqual([]);
          continue;
        }
        const [state, at, entry] = told;
        expect(facts, name).toEqual([
          {
            _tag: "queue",
            id: entry === "own" ? d.own : entry,
            revision: saved[at - 1],
            room: "public",
            change: "14",
            head: c6,
            state,
            // Nobody saved who made it, so a person did.
            ...(entry === "own" ? {} : { theirs: true }),
          },
        ]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: owe a request of a live job; read `held` as `gone`; say one entry twice.
it.effect.prop(
  "DW3 an entry that another job made is its own to take out until that job is over, one of the same job is told once, and one by hand is never ours",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const how of ["live", "held", "released", "same job", "by hand"] as const) {
        const maker = yield* f.job();
        const { to } = yield* f.job();
        const made = delivery(f, how === "same job" ? to : maker.to);
        yield* made.asked();
        yield* made.answered(1, "QueueEntry", true);
        const d = delivery(f, to);
        yield* d.found;
        const entry = how === "by hand" ? "hand" : made.own;
        yield* d.saw(1, entry);
        const { name: process, id: over } = maker.to;
        const pid = (yield* read(f.ledger, "processes/" + process)).at(-1)?.body;
        const { pid: last } = Schema.decodeUnknownSync(Schema.Struct({ pid: Schema.String }))(pid);
        if (how === "held" || how === "released")
          yield* maker.fact({ _tag: "exited", pid: last, reason: { _tag: "normal" } });
        if (how === "released") yield* maker.fact({ _tag: "released", process, id: over });
        const theirs = how === "live" || how === "held" || how === "by hand";
        const { facts } = yield* f.ask(to);
        expect(facts, how).toHaveLength(1);
        expect(facts[0], how).toMatchObject({ id: entry, state: "queued" });
        expect(facts[0]?.["theirs"], how).toBe(theirs ? true : undefined);
        expect((yield* f.yes(to)).reply._tag, how).toBe("ending");
        const ending = (yield* read(f.ledger, "os/endings")).at(-1)?.body;
        expect(ending, how).toMatchObject({ withdraw: theirs ? [] : [entry] });
      }
    }).pipe(Effect.scoped),
  depth,
);

const moves = ["ask", "accept", "refuse", "refuse alone", "see", "leave", "end", "look"] as const;
type Move = (typeof moves)[number];
// Asking again is what a delivery does most, and it is where a fact could change for ever.
const move = Arbitrary.schema(Schema.Literals(["ask", "ask", "ask", ...moves]));
/** The ways through that a draw may miss. */
const paths: readonly (readonly Move[])[] = [
  ["ask", "ask", "refuse alone", "ask", "accept", "ask", "look", "leave", "accept", "end"],
  ["see", "see", "leave", "look", "end"],
  ["ask", "refuse", "see", "ask", "end"],
];
const rank = (state: unknown) =>
  ["unknown", "queued", "withdrawing"].indexOf(String(state ?? "")) + 1;

// Plants: take the newest try for the row that set the state; let a second request that has no answer hide the entry of the first.
it.effect.prop(
  "DW3 over every history a delivery only moves forward: a look that learns nothing changes no fact, and the facts are its own request while that may wait and the newest entry it saw",
  {
    ...draws,
    drawn: Arbitrary.array(Arbitrary.array(move, { minLength: 6, maxLength: 20 }), {
      minLength: 2,
      maxLength: 4,
    }),
    byUs: Arbitrary.schema(Schema.Boolean),
  },
  ({ drawn, byUs, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      const other = yield* f.job();
      for (const history of [...paths, ...drawn]) {
        const { to } = yield* f.job();
        const d = delivery(f, to);
        yield* d.found;
        let tries = 0;
        const open = new Set<number>();
        let [seen, queued, leaving, over] = [0, false, false, false];
        let before: Effect.Success<ReturnType<typeof f.ask>>["facts"] = [];
        for (const [at, next] of history.entries()) {
          const name = history.slice(0, at + 1).join(", ");
          /** Whether this row says something new of an entry that the delivery waits for. */
          let isNews = false;
          const last = Math.max(0, ...open);
          const isOpen = !leaving && !over;
          // It asks for itself only while nothing else waits, and an entry it followed ends it when that one is gone.
          if (next === "ask" && isOpen && seen === 0) {
            yield* d.asked(++tries);
            isNews = open.size === 0 && !queued;
            open.add(tries);
          } else if (next === "accept" && last > 0) {
            yield* d.answered(last, "QueueEntry", true);
            isNews = !queued && (isOpen || seen > 0);
            queued = true;
            open.clear();
          } else if ((next === "refuse" || next === "refuse alone") && last > 0) {
            const isAll = next === "refuse";
            yield* d.answered(last, isAll ? "NotReady" : "HostRefused", isAll);
            // The host keeps nothing of a refusal, so an earlier try may still arrive and be judged anew.
            open.delete(last);
            isNews = open.size === 0 && !queued && !over;
          } else if (next === "see" && !queued && !over) {
            yield* d.saw(++seen, "x" + seen);
            isNews = true;
          } else if (next === "leave" && isOpen) {
            yield* d.leaving(byUs ? { _tag: "stopped" } : replaced, tries > 0 ? [d.own] : []);
            leaving = true;
            isNews = tries > 0;
          } else if (next === "end" && !over) {
            yield* leaving ? d.left : d.landed(commitOf("a1"));
            over = true;
            isNews = true;
          } else {
            // A look that learns nothing saves nothing, and what other jobs save is none of its business.
            const theirs = delivery(f, other.to);
            yield* theirs.asked();
            yield* theirs.answered(1, "QueueEntry", true);
          }
          const now = (yield* f.ask(to)).facts;
          if (!isNews) expect(now, name).toEqual(before);
          // Its own request, while the host may hold an entry of it, and the newest that it saw, until its own is in the queue.
          const own = leaving ? 3 : queued ? 2 : 1;
          expect(
            now.map(({ id: entry, state }) => [entry, rank(state)]),
            name,
          ).toEqual([
            ...(!over && (queued || open.size > 0) ? [[d.own, own]] : []),
            ...(!over && !queued && seen > 0 ? [["x" + seen, 2]] : []),
          ]);
          before = now;
        }
        // The first yes meets the older questions of this very test, and asks again. The next one ends the job.
        yield* f.yes(to);
        expect((yield* f.yes(to)).reply._tag).toBe("ending");
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

const lives = ["exit", "rise", "close", "stop", "release"] as const;
// Plant: let a new process of the same name bring the old one back.
it.effect.prop(
  "DW5 over every history of a process, one that is gone stays gone, and one that is only down is not gone",
  {
    ...draws,
    drawn: Arbitrary.array(Arbitrary.schema(Schema.Literals(lives)), {
      minLength: 4,
      maxLength: 12,
    }),
  },
  ({ drawn, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      const { to, fact } = yield* f.job();
      const { name: process, id: job } = to;
      const [first] = (yield* read(f.ledger, "processes/" + process)).slice(-1);
      const started = Schema.decodeUnknownSync(Schema.JsonObject)(first!.body);
      const standing = f.ledger.transaction((tx) =>
        standingOf(Result.getOrThrow(ProcessLedger.registration(tx, process, job)), job),
      );
      let pid = started["pid"]!;
      let [isLive, isGone, isReleased] = [true, false, false];
      // Its name is free once it is released, and the next process of that name is another one.
      for (const next of [...drawn, "exit", "release"] as const) {
        if (isReleased) break;
        if (next === "exit" && isLive) {
          yield* fact({ _tag: "exited", pid, reason: { _tag: "normal" } });
          isLive = false;
        } else if (next === "rise" && !isLive && !isGone) {
          pid = crypto.randomUUID();
          yield* fact({ ...started, _tag: "started", pid });
          isLive = true;
        } else if (next === "close" && !isGone) {
          yield* fact({ _tag: "closing", process, id: job });
          isGone = true;
        } else if (next === "stop" && !isGone) {
          expect((yield* f.yes(to)).reply._tag).toBe("ending");
          isGone = true;
        } else if (next === "release" && !isLive) {
          yield* fact({ _tag: "released", process, id: job });
          [isGone, isReleased] = [true, true];
        }
        expect(yield* standing).toBe(isGone ? "gone" : isLive ? "live" : "held");
      }
      yield* f.fake(process);
      expect(yield* standing).toBe("gone");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: make a new field of the queue fact required; owe something for an ending that saved nothing to take out.
it.effect.prop(
  "format: a question and an ending as main saved them before this, word for word, still open, answer again and owe nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw, () => [
        { _tag: "handoff", id: "admitted", revision: "1", room: "public" },
        {
          _tag: "turn",
          id: "turn",
          revision: "2",
          room: "public",
          payer: "payer",
          active: true,
          amount: null,
        },
        {
          _tag: "queue",
          id: "q",
          revision: "3",
          room: "public",
          change: "14",
          head: c6,
          state: "merged",
        },
      ]);
      const { to } = yield* f.job();
      const ask = job(to, "stop", id(), { _tag: "ask" });
      const asked = yield* f.send(line(ask), "prompt", ask);
      const { ask: yes, reply } = yield* f.yes(to);
      expect(reply._tag).toBe("ending");
      const [question, confirmed] = yield* read(f.ledger, "os/confirmations");
      const [ending] = yield* read(f.ledger, "os/endings");
      const position = (yield* read(f.ledger, "processes/" + to.name))[0]!.position;
      const person = { _tag: "human", id: f.guest.actsFor };
      const { since } = sinceOf(question!.body);
      const place = { project: f.project, computer: f.computer, room: "public" };
      const reads = { ...place, route: ["root", "public"], readers: [person], since };
      const old = (request: typeof ask) => ({
        claim: {
          issuer: f.root,
          project: f.project,
          computer: f.computer,
          senders: [{ _tag: "command", key: f.guest.key, actsFor: f.guest.actsFor }],
          request: {
            _tag: "job",
            name: to.name,
            to: { name: to.name, id: to.id, room: "public", computer: f.computer },
            local: request.local,
            action: "stop",
            choice: { ...request.choice },
          },
        },
        readers: [person],
        read: reads,
        starter: person,
        target: {
          name: to.name,
          id: to.id,
          parent: f.root,
          position,
          room: "public",
          shutdown: 1,
        },
        owned: [],
        generation: position,
        waiting: [],
        journals: [0],
        outside: [
          { _tag: "handoff", id: "admitted", revision: "1", room: "public" },
          {
            _tag: "turn",
            id: "turn",
            revision: "2",
            room: "public",
            payer: "payer",
            active: true,
            amount: null,
          },
          {
            _tag: "queue",
            id: "q",
            revision: "3",
            room: "public",
            change: "14",
            head: c6,
            state: "merged",
          },
        ],
        visible: [reads],
        rules: {
          room: "public",
          project: "neutral",
          everyone: "neutral",
          roles: [],
          individuals: [],
        },
        policy: { _tag: "typed", revision: "default" },
      });
      // What is saved now is what was saved then, so opening these rows opens the old ones.
      expect(question!.body).toEqual(old(ask));
      expect(confirmed!.body).toEqual(old(yes));
      expect(ending!.body).toMatchObject({
        choice: old(yes),
        receipt: confirmed!.id,
        proof: { _tag: "typed" },
        withdraw: [],
      });
      const driver = yield* controls({ project: f.project, place: f.computer }, [f.guest], {
        ...f.book.authority,
        outside: () => [],
      });
      const send = driver.forRunner(f.runner, f.root);
      expect(yield* send(line(yes), "prompt", yes)).toMatchObject({ _tag: "ending" });
      // The question went with the job that it was about.
      expect(asked._tag).toBe("confirmationRequired");
      expect((yield* send(line(ask), "prompt", ask))._tag).toBe("refused");
      expect(yield* read(f.ledger, deliveries)).toEqual([]);
      expect(ending!.id).toBe(to.id);
    }).pipe(Effect.scoped),
  depth,
);
function sinceOf(body: unknown) {
  const Read = Schema.Struct({ read: Schema.Struct({ since: Schema.Finite }) });
  return Schema.decodeUnknownSync(Read)(body).read;
}
