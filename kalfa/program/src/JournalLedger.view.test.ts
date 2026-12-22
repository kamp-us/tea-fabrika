// J13 to J18: a life keeps the engine's own view of its log, so a message costs the same however long the log is (3648), and nothing else about
// the life changes. J13 counts records, never time: the records the journal gives the engine to decode, and the reads of the Ledger. J14 runs
// one drawn script twice, with the view and without it, and compares all a caller can see. J15 pins the one moment a view in memory could be
// wrong. J16 watches the installed tea, which exports no name for its view.
import { DatabaseSync } from "node:sqlite";

import { isLoggedStore } from "@demlik/tea";
import { it, expect } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Arbitrary, Context, Effect, Layer, Schema } from "effect";

import { lifeOn, logOf, memoryText, onceMore, openOn, viewOn } from "./internal/journal.ts";
import { openLedgerJournal } from "./internal/ledger.ts";
import { logKey } from "./internal/owned.ts";
import type { Opened } from "./Journal.ts";
import { memoryLedger, standIn, takenOverOf } from "./JournalLedger.test-support.ts";
import { ProgramUnavailable } from "./JournalLedger.ts";
import {
  between,
  Count,
  counting,
  cut,
  defectOf,
  draws,
  kept,
  later,
  live,
  makeWorld,
  type Move,
  pick,
  refusals,
  runsOf,
  SEED,
  subject,
} from "./laws/support.test-support.ts";
import * as Program from "./Program.ts";
import { deliver, DeliveryId } from "./Step.ts";
import * as Tool from "./Tool.ts";

type Text = ReturnType<typeof memoryText>;
type Laws = NonNullable<Parameters<ReturnType<typeof logOf>["over"]>[1]>;

const KINDS = ["memory", "ledger", "sqlite"] as const;

/** One empty journal of a kind: how to open it under an open's id, and how many reads its Ledger has served. */
const journalOf = Effect.fnUntraced(function* (kind: (typeof KINDS)[number]) {
  if (kind === "memory") {
    const text = memoryText();

    return {
      open: (id: string) => openOn(text, "journal/viewed", "viewed", onceMore("viewed"), id),
      reads: () => 0,
    };
  }

  const ledger =
    kind === "ledger"
      ? yield* memoryLedger()
      : Context.get(
          yield* Layer.build(
            Sqlite.layer(Sqlite.fromNodeSqlite(new DatabaseSync(":memory:"))),
          ).pipe(Effect.orDie),
          RemoteLedger,
        );
  const stand = standIn(ledger);

  return {
    open: (id: string) =>
      openLedgerJournal(
        stand.service,
        "viewed",
        id,
        5,
        (reason) => new ProgramUnavailable({ reason }),
      ),
    reads: () => stand.calls.filter((call) => call.kind === "read").length,
  };
});

/** The same place with a law's asks, and its text journal wrapped when the law wants to act between two calls. */
const asking = (opened: Opened, laws: Laws, wrap: (text: Text) => Text = (text) => text) => {
  const log = logOf(opened);

  return log.over(wrap(log.journal), laws);
};

/** Every record of the log, as text, with the times and the ids the engine makes up replaced by their order. */
const recordsOf = (opened: Opened) =>
  Effect.promise(async () => {
    const log = logOf(opened);
    const read = await log.journal.read(logKey(log.key), 0);
    const ids = new Map<string, string>();

    return (read._tag === "read" ? read.entries : []).map((entry) =>
      entry.record
        .replaceAll(/"at":\d+/gu, '"at":0')
        .replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu, (id) => {
          const made = ids.get(id) ?? `made ${ids.size}`;
          ids.set(id, made);

          return made;
        }),
    );
  });

// ---- J13

// J13. Plant: leave the view off (`viewed: false`, or drop it in `guarded`), and every step is given the whole log again: red.
it.effect.prop(
  "J13 property: a message costs the same however long the log is: on the memory journal, a memory Ledger and a SQLite Ledger, over 20 to 130 messages whose steps each use a tool, in one life and in the next on the same open, no step after a life's first is given a record it already had, and each costs the same number of Ledger reads",
  { kind: pick(KINDS), messages: between(20, 130), again: between(3, 20) },
  ({ kind, messages, again }) =>
    Effect.gen(function* () {
      const journal = yield* journalOf(kind);
      let handed = 0;
      const seen: Array<{ readonly handed: number; readonly reads: number }> = [];
      const double = Tool.make("double", {
        parameters: Schema.Int,
        success: Schema.Int,
        execute: (n) => Effect.succeed(n * 2),
      });
      const program = Program.make("viewed").pipe(
        Program.inputs(Schema.Int, function* (n) {
          seen.push({ handed, reads: journal.reads() });
          const got = yield* double(n);
          yield* Count.update((count) => count + got);
        }),
      );

      for (const count of [messages, again]) {
        handed = 0;
        seen.length = 0;
        const place = asking(yield* journal.open("only"), {
          handed: (records) => {
            handed += records;
          },
        });
        const { exit } = yield* live(
          program(),
          place,
          Array.from({ length: count }, (_, n) => n),
        );

        expect(exit._tag).toBe("Success");
        expect(seen.length).toBe(count);
        const costs = seen.slice(1).map((now, index) => ({
          handed: now.handed - seen[index]!.handed,
          reads: now.reads - seen[index]!.reads,
        }));
        expect(new Set(costs.map((cost) => cost.handed)), "records given again").toEqual(
          new Set([0]),
        );
        // The first step also pays the store's one load, so the reads are compared from the second on.
        const reads = costs.slice(1).map((cost) => cost.reads);
        expect(new Set(reads).size, "one cost in reads").toBe(1);
        expect(reads[0], "no more reads than before 3648").toBeLessThanOrEqual(4);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12, seed: SEED } },
);

// ---- J14

/** One life of a script: the open it runs on, how its last step ends, and whether a newer open runs a life of its own inside it. */
const scripts = Arbitrary.array(
  Arbitrary.all({
    on: pick(["new", "same", "old"] as const),
    ending: pick(["ok", "wait", "failOnce", "dieOnce"] as const),
    inside: pick(["no", "message", "applied", "read"] as const),
  }),
  { minLength: 2, maxLength: 5 },
);

type Script = typeof scripts extends Arbitrary.Arbitrary<infer A> ? A : never;
type Draw = typeof draws extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Runs a script on a new journal and gives all a caller can see of it. */
const played = Effect.fnUntraced(function* (
  kind: (typeof KINDS)[number],
  viewed: boolean,
  draw: Draw,
  prelude: number,
  script: Script,
) {
  const journal = yield* journalOf(kind);
  const world = yield* makeWorld;
  const program = counting(world)();
  const context = yield* Effect.context<never>();
  const opens: Array<Opened> = [];
  const saw: Array<unknown> = [];
  let id = 0;

  const open = Effect.gen(function* () {
    const opened = yield* journal.open(`open-${opens.length}`);
    opens.push(opened);

    return opened;
  });
  const sent = (moves: ReadonlyArray<Move>) =>
    moves.map((move) => deliver(move, { id: DeliveryId.make(`d-${move.id}`) }));
  const next = (ending: Script[number]["ending"]) => {
    const moves = later(draw, id);
    id += moves.length + 1;

    return [...moves, subject(draw, id - 1, ending)];
  };
  const note = (life: Effect.Success<ReturnType<typeof live>>) => {
    saw.push([life.outputs, refusals(life.heard), takenOverOf(life.exit)]);
  };

  for (const at of [{ on: "new", ending: "ok", inside: "no" } as const, ...script]) {
    const place = at.on === "new" ? yield* open : at.on === "same" ? opens.at(-1)! : opens[0]!;
    const moves =
      at.on === "new" && saw.length === 0
        ? Array.from({ length: prelude }, () => next("ok")[0]!)
        : next(at.ending);
    let due = at.inside !== "no";
    let owes = false;
    const takeover = () => {
      due = false;

      return Effect.runPromiseWith(context)(
        Effect.gen(function* () {
          note(yield* live(program, asking(yield* open, { viewed }), sent(next("ok"))));
        }),
      );
    };
    // A newer open takes the log over right after this life kept a message, right after it kept that it owes the message's step, or after the
    // read that says the step is still owed, whose answer is by then too old.
    const wrap = (text: Text): Text => ({
      ...text,
      read: async (stream, after, limit) => {
        const answer = await text.read(stream, after, limit);
        if (due && owes && at.inside === "read") await takeover();

        return answer;
      },
      appendFenced: async (stream, records, expected) => {
        const answer = await text.appendFenced(stream, records, expected);
        if (answer._tag !== "appended") return answer;
        owes ||= records[0].includes('"_tag":"applied"');
        if (due && records[0].includes(`"_tag":"${at.inside}"`)) await takeover();

        return answer;
      },
    });
    const here = asking(place, { viewed }, wrap);

    if (at.ending === "wait" && at.inside === "no") {
      const life = yield* cut(program, world, here, sent(moves));
      saw.push([life.outputs, refusals(life.heard)]);
    } else {
      note(yield* live(program, here, sent(moves)));
    }
  }

  return {
    saw,
    runs: [...world.runs],
    kept: yield* kept(opens.at(-1)!),
    records: yield* recordsOf(opens.at(-1)!),
  };
});

// J14. Both runs use the installed tea, so an update whose view answers differently is red here. Plant: answer from the view without reading the journal's end first, and a step the newer owner finished runs again: red.
it.effect.prop(
  "J14 property: the view changes nothing a caller sees: for every script of 2 to 5 lives after a prelude that may cross a checkpoint, each on a new open, the newest one again or the first one, each ending well, cut inside a step, on a typed error or on a defect, with or without a newer open that takes over after a saved message, after the record that owes its step, or after the read that finds the step still owed, a run with the view and a run without it show the same outputs, reported errors and endings, run each body as often, and keep the same values and records",
  { kind: pick(KINDS), draw: draws, prelude: pick([0, 1, 55]), script: scripts },
  ({ kind, draw, prelude, script }) =>
    Effect.gen(function* () {
      const [on, off] = yield* Effect.all([
        played(kind, true, draw, prelude, script),
        played(kind, false, draw, prelude, script),
      ]);

      expect(on).toEqual(off);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 60, seed: SEED } },
);

// ---- J15

// J15. What it does not claim: a newer open can still land after the read that finds the step owed and before the step starts, and then the step
// runs in both places. That window is as wide as it was when the engine read the whole log there, no wider; J14 draws it. Plant: as J14's, and the older copy runs the step a second time: red.
it.effect.prop(
  "J15 property: a copy taken over between the record that owes a step and the step never runs a step the newer owner finished: after 0 to 60 messages, a newer open lands there and its life runs the step; the older copy runs no body, writes nothing more, and its next message ends it with TakenOver",
  { kind: pick(KINDS), draw: draws, prior: between(0, 60), more: between(1, 3) },
  ({ kind, draw, prior, more }) =>
    Effect.gen(function* () {
      const journal = yield* journalOf(kind);
      const world = yield* makeWorld;
      const program = counting(world)();
      const context = yield* Effect.context<never>();
      const older = yield* journal.open("older");
      const messages = Array.from({ length: prior + 1 + more }, (_, id) => subject(draw, id, "ok"));
      const target = `"id":${prior},"ops"`;
      let after: ReadonlyArray<string> = [];
      let newer: Opened | undefined;
      const here = asking(older, {}, (text) => ({
        ...text,
        appendFenced: async (stream, records, expected) => {
          const answer = await text.appendFenced(stream, records, expected);
          if (
            newer === undefined &&
            records[0].includes('"_tag":"applied"') &&
            records[0].includes(target)
          ) {
            await Effect.runPromiseWith(context)(
              Effect.gen(function* () {
                newer = yield* journal.open("newer");
                const { exit } = yield* live(program, newer, []);
                expect(exit._tag, "the newer life ends well").toBe("Success");
                after = yield* recordsOf(newer);
              }),
            );
          }

          return answer;
        },
      }));
      const { exit } = yield* live(program, here, messages);

      expect(runsOf(world, "counting", prior), "the step ran once, in the newer life").toBe(1);
      expect(
        messages.slice(prior + 1).map(({ id }) => runsOf(world, "counting", id)),
        "the older copy ran nothing after it",
      ).toEqual(Array.from({ length: more }, () => 0));
      expect(takenOverOf(exit), "the older copy ends taken over").toEqual({ open: 1, newest: 2 });
      expect(yield* recordsOf(older), "and wrote nothing more").toEqual(after);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 30, seed: SEED } },
);

// ---- J17

/** A text journal that gives back the record numbered `at` damaged. */
const damaged = (text: Text, at: number, how: "cut short" | "unknown tag"): Text => ({
  ...text,
  read: async (stream, after, limit) => {
    const answer = await text.read(stream, after, limit);
    if (answer._tag !== "read") return answer;

    return {
      ...answer,
      entries: answer.entries.map((entry) =>
        entry.seq === at
          ? {
              ...entry,
              record:
                how === "cut short"
                  ? entry.record.slice(0, -5)
                  : entry.record.replace(/"_tag":"[a-z]+"/u, '"_tag":"unknown"'),
            }
          : entry,
      ),
    };
  },
});

// J17. Plant: drop `whole.readLog()` in `guarded`, and the life starts from the checkpoint and never sees the damage: red.
it.effect.prop(
  "J17 property: a boot checks every record, not only those after the newest checkpoint: after 55 to 70 messages, more than a checkpoint takes, one early record comes back cut short or with a tag nobody knows, and the next life ends with a defect, runs no step and shows nothing",
  {
    draw: draws,
    messages: between(55, 70),
    at: between(2, 60),
    how: pick(["cut short", "unknown tag"] as const),
  },
  ({ draw, messages, at, how }) =>
    Effect.gen(function* () {
      const text = memoryText();
      const open = (journal: Text, id: string) =>
        openOn(journal, "journal/viewed", "viewed", onceMore("viewed"), id);
      const world = yield* makeWorld;
      const program = counting(world)();
      const moves = Array.from({ length: messages }, (_, id) => subject(draw, id, "ok"));
      const first = yield* live(program, yield* open(text, "first"), moves);
      expect(first.exit._tag).toBe("Success");
      const read = yield* Effect.promise(() => text.read(logKey("journal/viewed"), 0));
      expect(
        read._tag === "read" &&
          read.entries.findIndex(({ record }) => record.includes('"anchor":{')) > at,
        "a checkpoint sits after the damaged record",
      ).toBe(true);

      const next = yield* live(program, yield* open(damaged(text, at, how), "next"), [
        subject(draw, messages, "ok"),
      ]);

      expect(defectOf(next.exit), "the life ends with a defect").toBeInstanceOf(Error);
      expect(runsOf(world, "counting", messages), "no step ran").toBe(0);
      expect(next.outputs, "and it shows nothing").toEqual([]);
    }),
  { arbitrary: { runs: 15, seed: SEED } },
);

// ---- J18

// J18. Plant: call the guard at once in `alone`, with no queue, and a save's own record is taken in twice: red.
it.effect.prop(
  "J18 property: a question and a save made together never cross: on one life's store over a journal whose reads take a while, for every run of questions and saves made in one go, each is answered, and the next save and a read of the whole log find each save once",
  {
    calls: Arbitrary.array(pick(["ask", "save"] as const), { minLength: 1, maxLength: 6 }),
    turns: between(1, 20),
  },
  ({ calls, turns }) =>
    Effect.gen(function* () {
      const text = memoryText();
      const opened = yield* openOn(text, "journal/viewed", "viewed", onceMore("viewed"), "only");
      const world = yield* makeWorld;
      expect((yield* live(counting(world)(), opened, [])).exit._tag).toBe("Success");
      const slow = asking(opened, {}, (inner) => ({
        ...inner,
        read: async (stream, after, limit) => {
          const answer = await inner.read(stream, after, limit);
          for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();

          return answer;
        },
      }));
      const { store } = lifeOn(slow);
      const owes = viewOn(store)?.view["owes"];
      if (!isLoggedStore(store) || owes === undefined) throw new Error("no log, or no view");
      let saves = 0;
      const save = () => {
        const id = `s-${saves++}`;

        return store.appendMessage({
          _tag: "message",
          id,
          at: 0,
          msg: { _tag: "input", message: null, id: DeliveryId.make(id), metadata: {} },
        });
      };

      yield* Effect.promise(async () => {
        await save();
        await Promise.all(
          ["ask", ...calls, "save"].map((call) => (call === "ask" ? owes(1) : save())),
        );
        await save();
        const { records } = await store.readLog();
        expect(
          records.flatMap(({ record }) => (record._tag === "message" ? [record.id] : [])),
        ).toEqual(Array.from({ length: saves }, (_, n) => `s-${n}`));
      });
    }),
  { arbitrary: { runs: 40, seed: SEED } },
);

// ---- J16

// J16. Plant: ask for another description in `viewOn`, as a tea that renames or drops its view would make it, and it is red.
it.effect(
  "J16 scenario: the installed tea keeps a view of its log on the store it builds, under the symbol this package looks for, with every question its engine asks, and a life's store passes the same ones on",
  () =>
    // scenario: one installed version, one store; there is nothing to draw.
    Effect.gen(function* () {
      const opened = yield* (yield* journalOf("memory")).open("only");
      const passed = viewOn(lifeOn(opened).store);

      expect(passed?.at.description).toBe("tea.durableView");
      expect(Object.keys(passed?.view ?? {}).toSorted()).toEqual([
        "admitted",
        "answer",
        "owes",
        "pending",
        "recover",
      ]);
      expect(viewOn(lifeOn(asking(opened, { viewed: false })).store)).toBeUndefined();
    }),
);
