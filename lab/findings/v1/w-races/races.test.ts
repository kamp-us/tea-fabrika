/** What happens when things happen at once, on candidate 2's pages. Run from `lab/`: `npx vitest run findings/v1/w-races/`. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Program, State } from "../candidate2/kalfa.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, open, rows, said } from "../test/kit.ts";

/** A small seeded random number maker. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const start = async (dir: string, id = "p") => {
  const p = await open(dir, Notes, notesLayer(), id);
  return {
    ...p,
    find: (word: string) => p.run((p.p.view as any)("read:find", { word })) as Promise<number[]>,
  };
};
const ids = (list: ReadonlyArray<{ id: number }>) => list.map(({ id }) => id);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

// ---- a page whose handler writes two states, with something slow between ----
const how = { between: "nothing" as "nothing" | "sleep" | "spin" };
const Pair = Program.make("pair", {
  inputs: RpcGroup.make(Rpc.make("both", { payload: {}, success: Schema.Int })),
  outputs: { pair: Schema.Array(Schema.Int) },
});
const pairLayer = Pair.toLayer(
  Effect.gen(function* () {
    const a = yield* State.make("a", { schema: Schema.Int, defaultValue: () => 0 });
    const b = yield* State.make("b", { schema: Schema.Int, defaultValue: () => 0 });
    return {
      outputs: { pair: Effect.all([State.get(a), State.get(b)]) },
      inputs: {
        both: Effect.fnUntraced(function* () {
          yield* State.update(a, (n) => n + 1);
          if (how.between === "sleep") yield* Effect.sleep("2 millis");
          if (how.between === "spin") for (const end = Date.now() + 2; Date.now() < end;);
          yield* State.update(b, (n) => n + 1);
          return yield* State.get(b);
        }),
      },
    };
  }) as never,
);

describe("1. a read during a step", () => {
  it("a handler that waits between two writes is not allowed: the step does not run half", async () => {
    how.between = "sleep";
    const p = await open(folder(), Pair, pairLayer as never);
    const ended = await p.how("both");
    how.between = "nothing";
    console.log("1a sleep handler:", ended.slice(0, 300));
    expect(ended).not.toContain(`"Success"`);
    const read = await p.tryRead("pair");
    console.log("1a read after:", flat(read).slice(0, 200));
    if (Array.isArray(read)) expect(read[0]).toBe(read[1]);
    await p.kill();
  });

  it("a handler that spins between two writes: 2,000 reads at seeded moments never see one write alone", async () => {
    how.between = "spin";
    let reads = 0;
    for (let seed = 0; seed < 20; seed++) {
      const random = rng(seed);
      const p = await open(folder(), Pair, pairLayer as never);
      const work: Array<Promise<unknown>> = [];
      for (let i = 0; i < 10; i++) work.push(p.ask("both"));
      for (let i = 0; i < 100; i++)
        work.push(
          sleep(random() * 25).then(async () => {
            const [a, b] = await p.read("pair");
            reads++;
            expect(a, `seed ${seed}`).toBe(b);
          }),
        );
      await Promise.all(work);
      expect(await p.read("pair")).toEqual([10, 10]);
      await p.kill();
    }
    how.between = "nothing";
    expect(reads).toBe(2000);
  }, 120_000);

  it("Notes with the folds: `find` after `active` never shows fewer notes, and both are whole runs of ids", async () => {
    let reads = 0;
    for (let seed = 0; seed < 30; seed++) {
      const random = rng(seed);
      const p = await start(folder());
      const work: Array<Promise<unknown>> = [];
      for (let i = 0; i < 20; i++)
        work.push(sleep(random() * 10).then(() => p.ask("save", { text: `milk ${i}` })));
      for (let i = 0; i < 60; i++)
        work.push(
          sleep(random() * 15).then(async () => {
            const active = ids(await p.read("active"));
            const found = await p.find("milk");
            const undo = await p.read("nextUndo");
            const trail = (await p.read("trail")).lines.length;
            reads++;
            expect(active, `seed ${seed}`).toEqual(upTo(active.length));
            expect(found, `seed ${seed}`).toEqual(upTo(found.length));
            expect(found.length).toBeGreaterThanOrEqual(active.length);
            expect(trail).toBeGreaterThanOrEqual(found.length);
            if (found.length > 0) expect(undo._tag).toBe("Ready");
          }),
        );
      await Promise.all(work);
      expect(await p.find("milk")).toEqual(upTo(20));
      await p.kill();
    }
    expect(reads).toBe(1800);
  }, 120_000);
});

describe("2. two callers at once", () => {
  it("50 saves from two callers, 20 seeds: each id once, each answer its own, events in the record's order", async () => {
    for (let seed = 0; seed < 20; seed++) {
      const random = rng(seed);
      const dir = folder();
      const p = await start(dir);
      const answers = await Promise.all(
        upTo(50).map(async (i) => {
          const who = i % 2 === 0 ? "a" : "b";
          if (random() < 0.5) await tick();
          const note = await p.ask("save", { text: `${who} ${i}` }, `${who}-${i}`);
          expect(note.text, `seed ${seed}`).toBe(`${who} ${i}`);
          return note.id as number;
        }),
      );
      expect(answers.toSorted((x, y) => x - y)).toEqual(upTo(50));
      expect(said(dir).map((event: any) => event.saved.id)).toEqual(upTo(50));
      const kept = await p.read("active");
      for (const note of kept) expect(answers[Number(note.text.split(" ")[1]) - 1]).toBe(note.id);
      await p.kill();
    }
  }, 120_000);

  it("two clicks on one Undo button under two message ids, 300 times: never two `undone`", async () => {
    const seen: Record<string, number> = {};
    const p = await start(folder());
    for (let round = 0; round < 300; round++) {
      await p.ask("save", { text: `n ${round}` });
      const before = (await p.read("active")).length;
      const button = await p.read("nextUndo");
      const both = await Promise.all([
        p.ask("undo", { edit: button.edit }, `x-${round}`),
        p.ask("undo", { edit: button.edit }, `y-${round}`),
      ]);
      const key = both.toSorted().join("+");
      seen[key] = (seen[key] ?? 0) + 1;
      expect(both.filter((answer) => answer === "undone").length, `round ${round}`).toBe(1);
      expect((await p.read("active")).length).toBe(before - 1);
    }
    console.log("2b double undo:", flat(seen));
    await p.kill();
  }, 120_000);

  it("Undo racing a save, 300 times in both orders: the answer and the list always agree", async () => {
    const seen: Record<string, number> = {};
    const p = await start(folder());
    for (let round = 0; round < 300; round++) {
      const first = await p.ask("save", { text: `first ${round}` });
      const button = await p.read("nextUndo");
      const undo = () => p.ask("undo", { edit: button.edit });
      const save = () => p.ask("save", { text: `second ${round}` });
      const [answer, second] =
        round % 2 === 0
          ? await Promise.all([undo(), save()])
          : await Promise.all([save(), undo()]).then(([s, u]) => [u, s]);
      const order = `${round % 2 === 0 ? "undo first" : "save first"}: ${answer}`;
      seen[order] = (seen[order] ?? 0) + 1;
      const now = ids(await p.read("active"));
      expect(now).toContain(second.id);
      expect(now.includes(first.id), `round ${round} ${order}`).toBe(answer !== "undone");
      expect(new Set(now).size).toBe(now.length);
    }
    console.log("2c undo against save:", flat(seen));
    await p.kill();
  }, 120_000);
});

describe("3. two copies of one process on one record", () => {
  it("40 rounds: one answer for one message id through both copies, nothing kept twice", async () => {
    const dir = folder();
    const one = await start(dir);
    const two = await start(dir);
    const seen: Record<string, number> = {};
    let saved = 0;
    for (let round = 0; round < 40; round++) {
      const [a, b] = await Promise.all([
        one.how("save", { text: `same ${round}` }, `same-${round}`),
        two.how("save", { text: `same ${round}` }, `same-${round}`),
      ]);
      const key = a === b ? "same answer" : `${a.slice(0, 120)} | ${b.slice(0, 120)}`;
      seen[key] = (seen[key] ?? 0) + 1;
      saved += 1;
      const [c, d] = await Promise.all([
        one.how("save", { text: `one ${round}` }, `one-${round}`),
        two.how("save", { text: `two ${round}` }, `two-${round}`),
      ]);
      for (const answer of [c, d]) {
        const key = answer.includes(`"Success"`) ? "own save: answered" : answer.slice(0, 160);
        seen[key] = (seen[key] ?? 0) + 1;
        if (answer.includes(`"Success"`)) saved += 1;
      }
    }
    console.log("3 two copies:", flat(seen));
    const readOne = await one.tryRead("active");
    const readTwo = await two.tryRead("active");
    console.log(
      "3 reads:",
      Array.isArray(readOne) ? `one sees ${readOne.length}` : readOne,
      "|",
      Array.isArray(readTwo) ? `two sees ${readTwo.length}` : readTwo,
    );
    const events = said(dir).map((event: any) => event.saved.id);
    expect(events).toEqual(upTo(events.length));
    console.log("3 notes kept:", events.length, "answered saves:", saved);
    expect(events.length).toBe(saved);
    for (const read of [readOne, readTwo])
      if (Array.isArray(read)) {
        expect(ids(read)).toEqual(upTo(events.length));
        expect(new Set(read.map((note: any) => note.text)).size).toBe(read.length);
      }
    const steps = rows(dir, "steps/p").map(({ id }) => id);
    expect(new Set(steps).size).toBe(steps.length);
    await one.kill();
    await two.kill();
  }, 120_000);
});

describe("4. a kill at every point of a save on the Notes page", () => {
  const sweep = async (grain: "commit" | "statement", points: number) => {
    const odd: Array<string> = [];
    let fired = 0;
    for (let point = 1; point <= points; point++) {
      const dir = folder();
      let p = await open(dir, Notes, notesLayer(), "p");
      await p.kill();
      const copy = await (
        await import("../../../candidates/joined/test/support.ts")
      ).one(dir, Notes.program, notesLayer() as never, { grain });
      await copy.tell("save", { text: "first milk" }, "m0");
      copy.disk.killAt(point);
      const sent = copy.exit("save", { text: "second milk" }, "m1").catch(() => "lost");
      await Promise.race([sent, copy.disk.died, sleep(300)]);
      if (copy.disk.dead()) fired++;
      await copy.kill();
      p = await open(dir, Notes, notesLayer(), "p");
      const again = await p.how("save", { text: "second milk" }, "m1");
      const state = {
        answer: again,
        notes: ids(await p.read("active")),
        events: said(dir).length,
        trail: (await p.read("trail")).lines.length,
        find: await p.run((p.p.view as any)("read:find", { word: "milk" })),
        undo: (await p.read("nextUndo"))._tag,
        behind: await p.read("behind"),
      };
      const undone = await p.ask("undo", { edit: (await p.read("nextUndo")).edit });
      const left = ids(await p.read("active"));
      const want = {
        answer: flat({
          _id: "Exit",
          _tag: "Success",
          value: { id: 2, text: "second milk", archived: false },
        }),
        notes: [1, 2],
        events: 2,
        trail: 2,
        find: [1, 2],
        undo: "Ready",
        behind: [],
      };
      if (flat(state) !== flat(want) || undone !== "undone" || flat(left) !== "[1]")
        odd.push(`${grain} ${point}: ${flat(state)} then undo ${undone} left ${flat(left)}`);
      await p.kill();
    }
    return { odd, fired };
  };
  it("committed writes 1 to 8", async () => {
    const { fired, odd } = await sweep("commit", 8);
    console.log("4 commit kills fired:", fired);
    expect(odd).toEqual([]);
    expect(fired).toBeGreaterThan(0);
  }, 120_000);
  it("statements 1 to 60", async () => {
    const { fired, odd } = await sweep("statement", 60);
    console.log("4 statement kills fired:", fired);
    expect(odd).toEqual([]);
    expect(fired).toBeGreaterThan(0);
  }, 240_000);
});

describe("6. starvation", () => {
  it("one message behind 1,000 waits for them all, and a read does not", async () => {
    const p = await start(folder());
    const began = Date.now();
    const many = upTo(1000).map((i) => p.ask("save", { text: `bulk ${i}` }));
    const one = p
      .ask("save", { text: "the one" })
      .then((note) => ({ note, ms: Date.now() - began }));
    const read = p.read("active").then((list) => ({ seen: list.length, ms: Date.now() - began }));
    const [single, early] = await Promise.all([one, read]);
    await Promise.all(many);
    const all = Date.now() - began;
    console.log(
      `6 starvation: 1,000 saves took ${all} ms; the one waited ${single.ms} ms and got id ${single.note.id}; a read sent with them came back in ${early.ms} ms and saw ${early.seen} notes`,
    );
    expect(single.note.id).toBe(1001);
    expect(early.ms).toBeLessThan(single.ms);
  }, 240_000);
});
