import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

import {
  answered,
  away,
  cross,
  deadlines,
  each,
  every,
  fragile,
  kinds,
  limit,
  reopen,
  saved,
  type Scene,
  scene,
  stop,
  times,
  until,
  ways,
  whose,
} from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

// B1. Plant: save the send after the call instead of before it, and the provider finds no row.
it.effect.prop(
  "B1 property: when a call reaches its provider, a saved row already names that provider, for every way a step can ask",
  draws,
  (draw) =>
    each(kinds, (kind) =>
      Effect.gen(function* () {
        let seen: Effect.Success<ReturnType<typeof saved>> = [];
        const s: Scene = yield* scene(draw, kind, {
          onCall: () =>
            Effect.orDie(
              Effect.map(saved(s.f), (rows) => {
                seen = rows;
              }),
            ),
        });
        yield* s.ask();
        expect(yield* answered(s.f, 1), kind).toBe("called");
        yield* still;
        expect(whose(s), kind).toEqual(["first"]);
        const { name, id } = s.provider;
        expect(
          seen.map(({ type, body }) => ({ type, to: body["to"], input: body["input"] })),
          kind,
        ).toEqual([
          { type: "sent", to: { name, id, room: "public", computer: s.f.computer }, input: 1 },
        ]);
      }),
    ),
  times,
);

// B2. Plant: do not read the saved send, and the replacement gets the call again.
it.effect.prop(
  "B2 property: a call that was saved before a crash goes to its first provider or to nobody, and one that was not goes to the process that serves then, after none, one or two replacements",
  draws,
  (draw) =>
    each(
      cross(
        [
          ...cross(ways, ["before", "inside"] as const),
          // Only a deferred tool sends its request again after its provider took it.
          ["deferred", "after"] as const,
        ],
        [0, 1, 2],
      ),
      ([[way, cut], replaced]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ way, cut, replaced });
          const point = yield* stop;
          const s = yield* scene(draw, way, {
            onCall: () => (cut === "inside" ? point.here : Effect.void),
          });
          if (cut === "before") s.before(() => point.here);
          yield* s.ask();
          if (cut === "after") expect(yield* answered(s.f, 1), why).toBe("called");
          else yield* point.reached;
          yield* still;
          let now = s.provider.id;
          for (let i = 0; i < replaced; i++) {
            yield* s.leave;
            now = (yield* s.come()).id;
          }
          expect(yield* reopen(s.f), why).toBe("open");
          yield* until(every + 1000);
          const lost = cut !== "before" && replaced > 0;
          expect(
            { calls: s.f.calls.map((call) => call.id), reasons: yield* s.reasons },
            why,
          ).toEqual(
            cut === "before"
              ? { calls: [now], reasons: [] }
              : lost
                ? { calls: [now].map(() => s.provider.id), reasons: ["BindingLost"] }
                : { calls: [now, now], reasons: [] },
          );
        }),
    ),
  times,
);

// B3. Plant: treat a provider that ended for good as one that is away, and the job never says why.
it.effect.prop(
  "B3 property: a provider that ends for good while its call is in flight, or in the call sent again after a crash, ends the wait with BindingLost, and its replacement gets nothing",
  draws,
  (draw) =>
    each(
      [...kinds.map((kind) => [kind, false] as const), ...ways.map((way) => [way, true] as const)],
      ([kind, again]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ kind, again });
          const s = yield* scene(draw, kind, { onCall: () => Effect.never });
          yield* s.ask();
          expect(yield* answered(s.f, 1), why).toBe("called");
          if (again) {
            expect(yield* reopen(s.f), why).toBe("open");
            expect(yield* answered(s.f, 2), why).toBe("called");
          }
          yield* still;
          yield* s.leave;
          if (kind !== "own") yield* s.come();
          yield* until(every + 1000);
          expect(yield* s.reasons, why).toEqual(["BindingLost"]);
          expect(whose(s), why).toEqual(again ? ["first", "first"] : ["first"]);
        }),
    ),
  times,
);

// B4. Plant: treat a provider that is restarting or held as ended for good, and the job is lost with it.
it.effect.prop(
  "B4 property: a provider that restarts, or that this host has not opened yet, gets the call once it is back, the same process for a call saved before; one held after its last restart is waited for until the limit",
  draws,
  (draw) =>
    each(
      cross(["restarting", "held", "unopened"] as const, ["before", "inside"] as const).flatMap(
        ([state, when], i) =>
          [i, i + 2].map((at) => ({ state, when, way: ways[(at + (draw.order ? 1 : 0)) % 5]! })),
      ),
      ({ state, when, way }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ state, when, way });
          const back = 12_000;
          let open = true;
          let first = true;
          const s: Scene = yield* scene(draw, way, {
            ...fragile(state === "restarting" ? [back] : []),
            supplied: () => open,
            onCall: () =>
              Effect.suspend(() => {
                if (!first || when === "before") return Effect.void;
                first = false;
                return Effect.andThen(Effect.orDie(leaves), away);
              }),
          });
          const leaves: Effect.Effect<unknown, unknown> =
            state === "unopened"
              ? Effect.sync(() => {
                  open = false;
                })
              : s.die;
          if (when === "before") s.before(() => leaves);
          yield* s.ask();
          yield* still;
          const early = when === "before" ? 0 : 1;
          yield* until(back - 1000);
          expect(s.f.calls.length, why).toBe(early);
          yield* until(back);
          open = true;
          yield* until(back + every);
          if (state !== "held") {
            expect(whose(s), why).toEqual(Array.from({ length: early + 1 }, () => "first"));
            yield* until(limit * 2);
            expect(yield* s.reasons, why).toEqual([]);
          } else {
            // The first miss was at the first look, or at the one a recheck after the call that failed.
            const over = (when === "before" ? 0 : every) + limit;
            yield* until(over - 1);
            expect(yield* s.reasons, why).toEqual([]);
            yield* until(over);
            expect(yield* s.reasons, why).toEqual(["BindingExpired"]);
          }
          expect(whose(s), why).toEqual(
            Array.from({ length: early + (state === "held" ? 0 : 1) }, () => "first"),
          );
        }),
    ),
  times,
);

// B12. Plant: let a first look without access wait, and one sender ends the job for everyone. A refused message stays set aside for good. A
// refused timer may come back once its sender may use the room again (ticket 4174), so for a timer the law only says when, and how often.
it.effect.prop(
  "B12 property: a sender who may not use the job's room or the provider's when the call first looks loses that one input and no more: no call, no wait and no deadline, and the next sender is answered. After a restart with access back a refused message still makes none, and a refused timer makes one at most",
  draws,
  (draw) =>
    each(
      cross(["job", "provider"] as const, ["call", "quick", "deferred", "timer"] as const),
      ([room, way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ room, way });
          const s = yield* scene(draw, way, { far: room === "provider" });
          s.before(() => (room === "job" ? s.f.revoke : s.lose));
          yield* s.ask();
          yield* still;
          yield* until(every + 1000);
          expect(
            {
              calls: s.f.calls,
              rows: yield* saved(s.f),
              limits: yield* deadlines(s.f),
              reasons: yield* s.reasons,
            },
            why,
          ).toEqual({ calls: [], rows: [], limits: [], reasons: [] });
          yield* s.ask(2, "owner");
          expect(yield* answered(s.f, 1), why).toBe("called");
          expect(
            s.f.calls.map((call) => call.n),
            why,
          ).toEqual([2]);
          if (room === "job") return;
          // A host that opens while the access is still gone makes no call for it either.
          const none = Effect.gen(function* () {
            expect({ limits: yield* deadlines(s.f), reasons: yield* s.reasons }, why).toEqual({
              limits: [],
              reasons: [],
            });
            const rows = yield* saved(s.f);
            expect(new Set(rows.map((row) => row.type)), why).toEqual(new Set(["sent"]));
            return rows;
          });
          expect(yield* reopen(s.f), why).toBe("open");
          yield* until(every * 3);
          // A deferred request of the second sender has no later answer yet, so each opening sends it again.
          const again = way === "deferred" ? [2, 2] : [2];
          expect(
            s.f.calls.map((call) => call.n),
            why,
          ).toEqual(again);
          yield* none;
          yield* s.regain;
          expect(yield* reopen(s.f), why).toBe("open");
          yield* until(every * 5);
          const calls = s.f.calls.slice(again.length);
          const rows = yield* none;
          if (way !== "timer") {
            expect(new Set(calls.map((call) => call.n)), why).toEqual(
              new Set(way === "deferred" ? [2] : []),
            );
            expect(rows, why).toHaveLength(1);
            return;
          }
          // The refused timer may come back, once. The leaf then asks for the number it holds by now, and for the sender who set the timer.
          expect(calls.length, why).toBeLessThanOrEqual(1);
          expect(
            rows.slice(1).map((row) => JSON.stringify(row.body["sender"])),
            why,
          ).toEqual(calls.map(() => expect.stringContaining(JSON.stringify(s.f.guest))));
        }),
    ),
  times,
);

// B13. Plant: skip the access check for a saved send, and the provider gets the call while the sender may not use it.
it.effect.prop(
  "B13 property: a sender who loses access while the call waits, or before it is sent again after a crash, gets no call while it is gone: one call if it is back in time, else the job ends at the limit",
  draws,
  (draw) =>
    each(cross(cross(["wait", "replay"] as const, [true, false]), ways), ([[stage, back], way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ stage, back, way });
        const point = yield* stop;
        const s = yield* scene(draw, way, {
          far: true,
          onCall: () => (stage === "replay" ? point.here : Effect.void),
        });
        const early = stage === "replay" ? 1 : 0;
        if (stage === "wait") {
          s.before(() => s.leave);
          yield* s.ask();
          yield* still;
          yield* s.lose;
          yield* s.come();
        } else {
          yield* s.ask();
          yield* point.reached;
          yield* s.lose;
          expect(yield* reopen(s.f), why).toBe("open");
        }
        yield* until(20_000);
        const seen = { calls: s.f.calls.length, reasons: yield* s.reasons };
        expect(seen, why).toEqual({ calls: early, reasons: [] });
        // The runner still waits for its init, so it runs its own first check again. That sets its sender's message aside, and ends the init (O52).
        if (stage === "replay" && way === "init") {
          yield* s.regain;
          yield* until(limit + 1000);
          expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, why).toEqual(seen);
          return;
        }
        if (back) yield* s.regain;
        yield* until(limit + 1000);
        expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, why).toEqual(
          back ? { calls: early + 1, reasons: [] } : { calls: early, reasons: ["BindingExpired"] },
        );
        if (stage === "replay") expect(new Set(whose(s)), why).toEqual(new Set(["first"]));
      }),
    ),
  times,
);

// B14, moved from 3966 as O36. Plant: run a saved hand-off again without the delivery it belongs to, and the call finds no sender.
it.effect.prop(
  "B14 property: a deferred hand-off sent again after a restart reaches the same provider, for the same delivery and the same sender",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const from: unknown[] = [];
      const s = yield* scene(draw, "deferred", {
        onCall: () =>
          Effect.map(ProcessLedger.currentDelivery, (delivery) => {
            from.push(delivery);
          }),
      });
      yield* s.ask(draw.word);
      expect(yield* answered(s.f, 1)).toBe("called");
      yield* still;
      expect(yield* reopen(s.f)).toBe("open");
      expect(yield* answered(s.f, 2)).toBe("called");
      yield* still;
      expect(whose(s)).toEqual(["first", "first"]);
      expect(s.f.calls.map((call) => call.n)).toEqual([draw.word, draw.word]);
      expect(from[0]).toMatchObject({ name: s.leaf() });
      expect(from[1]).toEqual(from[0]);
      expect(JSON.stringify(from[0])).toContain(JSON.stringify(s.f.guest));
    }).pipe(Effect.scoped),
  times,
);

// B17. Plant: give an init no authority, and no call leaves for the sender who started the job.
it.effect.prop(
  "B17 property: an init asks for the sender whose message started its step, with the access of now: with it one call, also after a wait or a crash, without it none, and at the limit the job says why",
  draws,
  (draw) =>
    each(["there", "crash", "back", "gone", "denied", "denied, then a crash"] as const, (what) =>
      Effect.gen(function* () {
        const point = yield* stop;
        const s = yield* scene(draw, "init", {
          far: true,
          onCall: () => (what === "crash" ? point.here : Effect.void),
        });
        if (what === "back" || what === "gone") s.before(() => s.leave);
        if (what.startsWith("denied")) s.before(() => s.lose);
        yield* s.ask();
        if (what === "crash") yield* point.reached;
        yield* still;
        if (what !== "there" && what !== "denied") expect(yield* reopen(s.f), what).toBe("open");
        yield* until(3000);
        if (what === "denied, then a crash") {
          // The runner runs its first check again. That sets its sender's message aside, and ends the init (O52).
          yield* until(limit + 1000);
          expect({ calls: s.f.calls, reasons: yield* s.reasons }).toEqual({
            calls: [],
            reasons: [],
          });
          return;
        }
        if (what === "back") yield* s.come();
        yield* until(limit - 1);
        expect(yield* s.reasons, what).toEqual([]);
        yield* until(limit + 1000);
        expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, what).toEqual(
          what === "gone" || what === "denied"
            ? { calls: 0, reasons: ["BindingExpired"] }
            : { calls: what === "crash" ? 2 : 1, reasons: [] },
        );
        if (what === "there") {
          const [row] = yield* saved(s.f);
          expect(JSON.stringify(row?.body["sender"])).toContain(JSON.stringify(s.f.guest));
        }
      }),
    ),
  times,
);

const hows = [
  "plain",
  "replaced between",
  "crash after the first",
  "crash in the second",
  "crash after the first, replaced",
  "together",
  "together, crash in the second",
] as const;
/**
 * The calls each way makes when a step asks twice for the same thing, `|` where the host went down: a plain call asks again for all of it, a
 * quick tool only for what has no answer, a deferred one sends every request again that has no later answer. `lost` ends the job.
 */
const twice: Record<
  "call" | "init" | "quick" | "deferred",
  Record<(typeof hows)[number], string>
> = (() => {
  const plain = {
    plain: "FF",
    "replaced between": "FN",
    "crash after the first": "F|FF",
    "crash in the second": "FF|FF",
    "crash after the first, replaced": "F|lost",
    together: "FF",
    "together, crash in the second": "FF|FF",
  };
  return {
    call: plain,
    init: plain,
    quick: {
      ...plain,
      "crash after the first": "F|F",
      "crash in the second": "FF|F",
      "crash after the first, replaced": "F|N",
      "together, crash in the second": "FF|F",
    },
    deferred: { ...plain, "crash after the first, replaced": "F|Nlost" },
  };
})();

// B21. Plants: leave the call's own part out of its key, and the second call goes to the first one's provider; or count tool uses in place of
// their own keys, and after a crash the second use takes the first one's row.
it.effect.prop(
  "B21 property: a step that asks twice for the same thing is answered twice, each request with its own provider, one after the other or at once, with a crash or a replacement between them",
  draws,
  (draw) =>
    each(cross(["call", "quick", "deferred", "init"] as const, hows), ([way, how]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ way, how });
        const point = yield* stop;
        const swap = Effect.suspend(() => s.outside(Effect.andThen(s.leave, s.come())));
        const from: Array<string | undefined> = [];
        const between = how.startsWith("crash after")
          ? point.here
          : how === "replaced between"
            ? swap
            : Effect.void;
        const s: Scene = yield* scene(draw, way, {
          asks: { way, twice: how.startsWith("together") ? "together" : Effect.asVoid(between) },
          onCall: Effect.fnUntraced(function* () {
            const nth = from.push((yield* ProcessLedger.currentDelivery)?.id);
            if (how.endsWith("in the second") && nth === 2) yield* point.here;
          }),
        });
        yield* s.ask();
        const calls = () => whose(s).map((who) => (who === "first" ? "F" : "N"));
        let seen = "";
        if (how.includes("crash")) {
          yield* point.reached;
          yield* still;
          seen = calls().join("") + "|";
          if (how.endsWith("replaced")) yield* swap;
          expect(yield* reopen(s.f), why).toBe("open");
        } else expect(yield* answered(s.f, 2), why).toBe("called");
        yield* until(every + 1000);
        const lost = (yield* s.reasons).map(() => "lost");
        const total = calls().slice(seen === "" ? 0 : seen.length - 1);
        expect(seen + total.join("") + lost.join(""), why).toBe(twice[way][how]);
        // Both requests carry the one delivery of their step, so a provider that keeps its receipt by it does the work once.
        expect(new Set(from).size, why).toBe(1);
        if (way !== "deferred" && !how.includes("crash"))
          expect(s.f.answers.toSorted(), why).toEqual([1, 2]);
      }),
    ),
  times,
);

/** What went wrong around a call, and whether its provider comes back as the same process. */
const troubles = [
  ...cross(["restarting", "replaced"] as const, ["before", "leaving", "inside"] as const),
  ["storage", "before"] as const,
  ["a death nobody listed", "before"] as const,
];

// B22. Plants: let the call's failure end the step, and the caller is gone with its provider; or take the host's services out from behind the
// border (`behind`), and a look that dies of an error nobody listed ends the caller.
it.effect.prop(
  "B22 property: a provider that goes down, restarts or is replaced around a call, or storage that fails or dies in its look, never ends the caller: it is answered, or the job ends for a reason it names, and the caller takes its next input",
  draws,
  (draw) =>
    each(cross(troubles, kinds.slice(0, 5)), ([[trouble, when], kind]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ trouble, when, kind });
        let first = true;
        // The client sees its provider go, and fails as it does for a process that is not up.
        const fails = Effect.suspend(() => {
          if (!first) return Effect.void;
          first = false;
          return Effect.andThen(s.outside(goes), away);
        });
        const s: Scene = yield* scene(draw, kind, {
          ...fragile([5000]),
          leaving: () => (when === "leaving" ? fails : Effect.void),
          onCall: () => (when === "inside" ? fails : Effect.void),
        });
        const leaf = () => s.f.rows(s.leaf());
        const goes: Effect.Effect<unknown, unknown> =
          trouble === "restarting"
            ? s.die
            : trouble === "replaced"
              ? Effect.andThen(s.leave, s.come())
              : Effect.gen(function* () {
                  const [start] = yield* leaf();
                  yield* s.f.fail((start!.body as { id: string }).id, 0, trouble !== "storage");
                });
        if (when === "before") s.before(() => goes);
        yield* s.ask();
        yield* still;
        const ended = Effect.map(leaf(), (rows) =>
          rows
            .map((row) => row.type)
            .filter((type) => /exited|ended|released|answered/u.test(type)),
        );
        if (trouble === "storage" || trouble === "a death nobody listed") {
          expect({ ended: yield* ended, calls: s.f.calls }, why).toEqual({ ended: [], calls: [] });
          expect(yield* reopen(s.f), why).toBe("open");
        }
        yield* until(every * 2 + 1000);
        // Saved for a process that was then replaced: the one trouble that ends the job, and the reason says so.
        const lost = trouble === "replaced" && when !== "before";
        const calls = [
          ...(when === "inside" ? ["first"] : []),
          ...(lost ? [] : [trouble === "replaced" ? "another" : "first"]),
        ];
        expect({ calls: whose(s), reasons: yield* s.reasons }, why).toEqual({
          calls,
          reasons: lost ? ["BindingLost"] : [],
        });
        if (lost) return;
        expect(yield* ended, why).toEqual([]);
        yield* s.ask(2);
        yield* answered(s.f, calls.length + 1);
        expect(s.f.calls.at(-1)?.n, why).toBe(2);
      }),
    ),
  times,
);
