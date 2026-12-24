// What a person reads of a change in the queue: before a stop or a kill, and after it, to the end of the entry.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Arbitrary, Effect, Schema } from "effect";
import { CliOutput } from "effect/cli";

import { actions } from "./Confirmation.test-support.ts";
import {
  type Action,
  c6,
  commitOf,
  delivery,
  deliveries,
  desk,
  type End,
  replaced,
} from "./DeliveryRows.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Desk = Effect.Success<ReturnType<typeof desk>>;
type Rows = ReturnType<typeof delivery>;
const mayMerge = "It may still merge.";
/** The lines about a change, among all that is said of a job. */
const about = (lines: readonly string[]) =>
  lines.filter((text) => /change \d|tries to take it out|leaves it there/iu.test(text));
const ask = (f: Desk, to: Parameters<Desk["ask"]>[0], action: Action) =>
  Effect.map(f.ask(to, action), ({ details }) => about(details));
const end = Effect.fnUntraced(function* (f: Desk, to: Parameters<Desk["ask"]>[0], action: Action) {
  const { ask: yes, reply } = yield* f.yes(to, action);
  expect(reply._tag).toBe("ending");
  return {
    now: about("risks" in reply ? (reply.risks ?? []) : []),
    later: Effect.map(f.after(yes), about),
  };
});

const queued = (d: Rows) => [d.asked(), d.answered(1, "QueueEntry", true)];
const unanswered = (d: Rows) => [d.asked()];
const followed = (d: Rows) => [d.saw(1, "by hand")];
type Waits = (d: Rows) => readonly Effect.Effect<string>[];
const says = "Change 14 (c6c6c6c) is queued.";
const cantTell = "Can't tell if change 14 (c6c6c6c) is queued. " + mayMerge;
const taking = "Taking change 14 (c6c6c6c) out of the queue. " + mayMerge;
/** Every line, written by hand: what waits, what is asked before a stop or a kill, and what is said right after it. */
const before: readonly (readonly [
  string,
  Waits,
  Record<Action, { readonly asked: readonly string[]; readonly ended: string }>,
])[] = [
  [
    "its own entry",
    queued,
    {
      stop: { asked: [says, "Stop tries to take it out. " + mayMerge], ended: taking },
      kill: {
        asked: [says, "Kill leaves it there. " + mayMerge],
        ended: `${says} Kill leaves it there. ${mayMerge}`,
      },
    },
  ],
  [
    "a request with no answer",
    unanswered,
    {
      stop: { asked: [cantTell], ended: taking },
      kill: { asked: [cantTell], ended: cantTell },
    },
  ],
  [
    "a person's entry",
    followed,
    {
      stop: {
        asked: [says, "Stop leaves it there. " + mayMerge],
        ended: `${says} Stop leaves it there. ${mayMerge}`,
      },
      kill: {
        asked: [says, "Kill leaves it there. " + mayMerge],
        ended: `${says} Kill leaves it there. ${mayMerge}`,
      },
    },
  ],
  [
    "on its way out",
    (d) => [...queued(d), d.leaving(replaced, [d.own])],
    {
      stop: { asked: [taking], ended: taking },
      kill: { asked: [taking], ended: taking },
    },
  ],
];
/** What became of it, once the job is over. The end that is saved, or the merge. */
const after: readonly (readonly [string, End | "merged", Record<Action, string>])[] = [
  [
    "taken out",
    { _tag: "stopped" },
    {
      stop: "Change 14 (c6c6c6c) is out of the queue. It did not merge.",
      kill: "Change 14 (c6c6c6c) is out of the queue. It did not merge.",
    },
  ],
  [
    "taken out by somebody",
    { _tag: "withdrawn", account: "octocat" },
    {
      stop: "octocat took change 14 (c6c6c6c) out of the queue.",
      kill: "octocat took change 14 (c6c6c6c) out of the queue.",
    },
  ],
  [
    "taken out by nobody known",
    { _tag: "withdrawn", account: null },
    {
      stop: "Someone took change 14 (c6c6c6c) out of the queue.",
      kill: "Someone took change 14 (c6c6c6c) out of the queue.",
    },
  ],
  [
    "it can no longer merge",
    { _tag: "over" },
    {
      stop: "Change 14 (c6c6c6c) did not merge.",
      kill: "Change 14 (c6c6c6c) did not merge.",
    },
  ],
  [
    "it merged",
    "merged",
    {
      stop: "Change 14 (c6c6c6c) merged first, as a1a1a1a.",
      kill: "Change 14 (c6c6c6c) merged as a1a1a1a.",
    },
  ],
];

// Plants: swap stop and kill; show the full commit; say `Stop tries` of a person's entry; forget who took it out.
it.effect.prop(
  "CW1 each line, for stop and kill: before it, right after it, and once the entry is over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const [name, rows, lines] of before)
        for (const [what, how, last] of after)
          for (const action of actions) {
            const label = `${action}, ${name}, ${what}`;
            const { to } = yield* f.job();
            const d = delivery(f, to);
            for (const row of [d.found, ...rows(d)]) yield* row;
            expect(yield* ask(f, to, action), label).toEqual(lines[action].asked);
            const over = yield* end(f, to, action);
            expect(over.now, label).toEqual([lines[action].ended]);
            expect(yield* over.later, label).toEqual([lines[action].ended]);
            if (how === "merged") yield* d.landed(commitOf("a1"));
            else {
              // The one that is on its way out has its end saved already.
              if (name === "on its way out") {
                if (what !== "taken out") continue;
              } else yield* d.leaving(how, how._tag === "stopped" ? [d.own] : []);
              yield* d.left;
            }
            const isTheirs = rows === followed;
            expect(yield* over.later, label).toEqual([
              // Nobody tried to take that one out, so no merge came first.
              isTheirs && how === "merged" ? last.kill : last[action],
            ]);
          }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plants: keep a question's line in one piece; show the full commit.
it.effect.prop(
  "CW1 a question about any change is drawn in full on a pane of 80 columns, so a yes can be given there",
  {
    ...draws,
    digits: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  },
  ({ digits, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const change of [99_999, 10 ** (digits + 3) - 1])
        for (const [name, rows] of before)
          for (const action of actions) {
            const { to } = yield* f.job();
            const d = delivery(f, to, { change });
            for (const row of [d.found, ...rows(d)]) yield* row;
            const lines = yield* ask(f, to, action);
            expect(lines.join(" "), name).toContain(`${change} (c6c6c6c)`);
            // The prompt draws a line with no margin, and one as wide as the pane does not count as drawn.
            for (const text of lines) expect(CliOutput.displayWidth(text), text).toBeLessThan(80);
          }
    }).pipe(Effect.scoped),
  depth,
);

const moves = ["ask", "accept", "refuse", "see", "leave", "end", "look"] as const;
type Move = (typeof moves)[number];
const path = Arbitrary.array(Arbitrary.schema(Schema.Literals(moves)), {
  minLength: 1,
  maxLength: 8,
});
/** Each kind of row at each side of the end, whatever is drawn. */
const paths: readonly (readonly [readonly Move[], readonly Move[]])[] = [
  [["ask"], ["accept", "leave", "end"]],
  [["ask"], ["refuse", "leave", "end"]],
  [
    ["ask", "accept"],
    ["look", "leave", "end"],
  ],
  [["ask", "accept"], ["end"]],
  [
    ["ask", "accept", "leave"],
    ["look", "end"],
  ],
  [["see"], ["leave", "end"]],
  [["ask", "refuse"], ["end"]],
];

// Plants: let a saved end show its last state; let a refused request keep its line in a question; let it read as an end after one; show no line for a request with no answer.
it.effect.prop(
  "CW1 a line says that a change may still merge exactly while the saved rows leave a merge possible, to every reader, before a stop or a kill and after it",
  { ...draws, drawn: Arbitrary.array(Arbitrary.all([path, path]), { minLength: 3, maxLength: 5 }) },
  ({ drawn, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      const second = yield* f.by(f.host);
      const seen = new Set<string>();
      for (const [first, then] of [...paths, ...drawn])
        for (const action of actions) {
          const { to } = yield* f.job();
          const d = delivery(f, to);
          yield* d.found;
          let [open, queued, saw, leaving, over, tries] = [false, false, false, false, false, 0];
          let wasAsked = false;
          /** One row, if a delivery can save it now. After the end no process asks any more. */
          const go = Effect.fnUntraced(function* (move: Move, isEnded: boolean) {
            const isOpen = !leaving && !over;
            if (move === "ask" && isOpen && !saw && !isEnded) {
              yield* d.asked(++tries);
              open = true;
            } else if (move === "accept" && open) {
              yield* d.answered(tries, "QueueEntry", true);
              [open, queued] = [false, true];
            } else if (move === "refuse" && open) {
              yield* d.answered(tries, leaving ? "EntryWithdrawn" : "NotReady", true);
              open = false;
            } else if (move === "see" && isOpen && !saw && !queued && !open && !isEnded) {
              yield* d.saw(1, "by hand");
              saw = true;
            } else if (move === "leave" && isOpen) {
              yield* d.leaving(
                isEnded ? { _tag: action === "stop" ? "stopped" : "over" } : replaced,
                tries > 0 && action === "stop" ? [d.own] : [],
              );
              leaving = true;
            } else if (move === "end" && !over) {
              yield* leaving ? d.left : d.landed(commitOf("a1"));
              over = true;
            }
          });
          /**
           * By the rows alone: a request may be there or an entry is, and no last row is saved. A refusal says that this request made no entry. It does
           * not say what became of the change, so for a person who was told of it nothing but the last row is an end.
           */
          const may = () => !over && (open || queued || saw || wasAsked);
          for (const move of first) yield* go(move, false);
          const label = `${action}: ${first.join(", ")} | ${then.join(", ")}`;
          const lines = yield* ask(f, to, action);
          const hasLine = (all: readonly string[]) => all.some((text) => text.includes(mayMerge));
          expect(hasLine(lines), label).toBe(may());
          // A delivery that is over says nothing in a question.
          if (over) expect(lines, label).toEqual([]);
          wasAsked = lines.length > 0;
          const ended = yield* end(f, to, action);
          for (const move of ["look", ...then] as const) {
            yield* go(move, true);
            const told = yield* ended.later;
            const others = about(
              yield* f.ledger.transaction((tx) => second.driver.consequences(tx).risks(to.id)),
            );
            expect(others, label).toEqual(told);
            // Exactly one line of each entry that the question named, to its end, and none of any other.
            expect(told, label).toHaveLength(wasAsked ? 1 : 0);
            expect(hasLine(told), `${label} at ${move}`).toBe(wasAsked && may());
            seen.add(`${action}, ${over ? "over" : may() ? "may merge" : "never told"}`);
          }
        }
      for (const action of actions)
        for (const what of ["over", "may merge", "never told"])
          expect([...seen]).toContain(`${action}, ${what}`);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plant: leave out the check of the room.
it.effect.prop(
  "CW1 a step in a room that the person may not read gives no line, before the end or after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      const { to } = yield* f.job();
      const step = yield* f.fake(f.nameOf("step-" + draw.id), f.room, to);
      const [starting] = yield* read(f.ledger, "processes/" + step.to.name);
      yield* f.runner.append("os/children", EntryId.make(step.to.id), {
        type: "child",
        body: {
          name: step.to.name,
          id: step.to.id,
          parent: to.id,
          position: starting!.position,
        },
      });
      const d = delivery(f, step.to);
      for (const row of [d.found, ...queued(d)]) yield* row;
      const { details, facts } = yield* f.ask(to);
      expect(facts).toMatchObject([{ id: d.own, room: f.room }]);
      expect(JSON.stringify(details)).not.toContain(c6.slice(0, 7));
      const ended = yield* end(f, to, "stop");
      expect([ended.now, yield* ended.later]).toEqual([[], []]);
      // It is owed all the same, and whoever may read that room is told.
      expect((yield* read(f.ledger, "os/endings")).at(-1)?.body).toMatchObject({
        withdraw: [d.own],
      });
      const second = yield* f.by(f.host);
      const told = yield* f.ledger.transaction((tx) => second.driver.consequences(tx).risks(to.id));
      expect(told).toEqual([taking]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take `revision` from the newest row, and each poll asks again.
it.effect.prop(
  "CW1 a question whose queue changed asks again with the new lines, and one that was only polled takes the yes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const action of actions) {
        const { to } = yield* f.job();
        const d = delivery(f, to);
        for (const row of [d.found, d.asked()]) yield* row;
        expect(yield* ask(f, to, action)).toEqual([cantTell]);
        // Two more looks that sent it again and heard nothing.
        for (const nth of [2, 3]) yield* d.asked(nth);
        yield* d.answered(3, "QueueEntry", true);
        const { reply } = yield* f.yes(to, action);
        expect(reply).toMatchObject({ _tag: "confirmationRequired" });
        expect(JSON.stringify(reply)).toContain(says);
        const other = yield* f.job();
        const theirs = delivery(f, other.to);
        for (const row of [theirs.found, theirs.asked(), d.asked(4)]) yield* row;
        const kept = (yield* read(f.ledger, deliveries)).length;
        const last = yield* f.yes(to, action);
        expect(last.reply._tag).toBe("ending");
        expect(yield* read(f.ledger, deliveries)).toHaveLength(kept);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take the row of the newest poll.
it.effect.prop(
  "CW1 a second delivery that first sees the entry costs at most one more question, and no look after that costs any",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const action of actions) {
        const { to } = yield* f.job();
        const [first, second] = [delivery(f, to), delivery(f, to)];
        for (const row of [first.found, second.found, second.asked(), first.saw(1, "by hand")])
          yield* row;
        const { details } = yield* f.ask(to, action);
        expect(about(details)[0]).toBe(says);
        yield* second.saw(1, "by hand");
        // Each look sends its request again and hears nothing.
        yield* second.asked(2);
        const { reply } = yield* f.yes(to, action);
        if (reply._tag !== "ending") {
          expect(reply._tag).toBe("confirmationRequired");
          for (const nth of [3, 4]) yield* second.asked(nth);
          expect((yield* f.yes(to, action)).reply._tag).toBe("ending");
        }
      }
    }).pipe(Effect.scoped),
  depth,
);
