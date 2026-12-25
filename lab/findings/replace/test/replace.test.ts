/**
 * One caller, three designs, and Notes replaced under it.
 *
 * - `control`: the joined kernel's three programs as they are. Brief keeps its own copy of the notes, from the last full search.
 * - `join`: a connection hears the scan, reads the active notes, and hands both to Brief. The reading is saved by the connection.
 * - `ask`: Brief hears the scan and asks for the active notes itself. The reading is saved by Brief.
 *
 * The caller's lines are in `../caller.ts` and never change. Each test's name says what it pins.
 */
import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { archive, scan, start, undo } from "../caller.ts";
import { Notes, notesCardsLayer, NotesWordsLayer } from "../programs/Notes.ts";
import { gate, rows, World } from "./world.ts";

const both = ["join", "ask"] as const;
const save = start[1];
const begun = async (world: World) => {
  for (const line of start) expect(await world.line(line)).toMatch(/^(started|ok)$/);
  return world;
};
const words = [Notes, () => NotesWordsLayer] as const;
const cards = (lines: boolean) => [Notes, () => notesCardsLayer({ lines })] as const;

describe("the control: the joined kernel's programs as they are", () => {
  it("FIRST BREAK: Brief is connected late and an explicit scan tells it nothing. Watch says `scanned`, and Brief takes `changed`", async () => {
    const w = await begun(new World("control"));
    await w.settled("tree", 1); // the timer's first look, made at the start, before anybody listens
    await w.wire();
    expect(await w.line(scan)).toBe("ok");
    await w.settled("tree", 2);
    await w.quiet();
    expect(w.heard("tree")).toEqual(["changed", "scanned"]);
    expect(w.heard("today")).toEqual([]);
    await w.kill();
  });

  it("SECOND BREAK, a wrong answer: given the timer's event with no search before, Brief says no note is about a path that has one", async () => {
    const w = await begun(new World("control"));
    w.since = "first";
    await w.wire();
    expect(await w.settled("today", 1)).toEqual(["unmatched src/cart.ts"]);
    await w.kill();
  });

  it("healthy only with what the trace forbids: a search before, and the timer's event from the first", async () => {
    const w = await begun(new World("control"));
    w.since = "first";
    await w.line(`@mine find --text ""`);
    await w.wire();
    expect(await w.settled("today", 1)).toEqual(["matched src/cart.ts [1]"]);
    await w.kill();
  });
});

describe.each(both)("healthy, with no search and no timer: %s", (design) => {
  it("a scan matches, the same scan again is a repeat, another path has no note, and a new change is told again", async () => {
    const w = await begun(new World(design));
    await w.wire();
    await w.line(scan);
    expect(await w.settled("today", 1)).toEqual(["matched src/cart.ts [1]"]);
    await w.line(scan);
    expect(await w.settled("today", 2)).toEqual([
      "matched src/cart.ts [1]",
      "repeated src/cart.ts",
    ]);
    w.git = [
      { path: "src/cart.ts", change: "c2" },
      { path: "README.md", change: "c2" },
    ];
    await w.line(scan);
    expect((await w.settled("today", 4)).slice(2)).toEqual([
      "matched src/cart.ts [1]",
      "unmatched README.md",
    ]);
    await w.kill();
  });
});

describe("the trace: stop with the scan and the reading saved, archive, reopen, and the hand-over is tried again", () => {
  /** Runs the trace on the join design. At the reopen, Notes is what `replaced` says. */
  const trace = async (replaced?: readonly [any, any]) => {
    const w = await begun(new World("join"));
    await w.wire();
    const door = gate();
    w.hold = { before: async () => (door.reach(), door.wait) };
    await w.line(scan);
    await door.reached; // the join has saved the scan and its reading, and Brief has nothing
    expect(w.heard("today")).toEqual([]);
    expect(await w.line(archive)).toBe("ok");
    w.hold = {};
    const opened = await w.reopen(replaced === undefined ? {} : { notes: replaced as never });
    return { w, opened };
  };

  it.each([
    ["the same Notes", undefined],
    ["Notes with another search", words],
  ] as const)("join, %s: the three predictions hold", async (_, replaced) => {
    const { w } = await trace(replaced);
    // 1. The hand-over that is tried again has the reading that was saved, though the note is archived now.
    expect(await w.settled("today", 1)).toEqual(["matched src/cart.ts [1]"]);
    // 2. A fresh scan of the same change reads again, and misses.
    await w.line(scan);
    expect(await w.settled("today", 2)).toEqual([
      "matched src/cart.ts [1]",
      "unmatched src/cart.ts",
    ]);
    // 3. After undo, a fresh scan matches again, under the same id.
    expect(await w.line(undo)).toBe("ok");
    await w.line(scan);
    expect((await w.settled("today", 3)).at(-1)).toBe("matched src/cart.ts [1]");
    // A reply that was lost: the same line again under its id runs nothing.
    expect(await w.line(archive, "line-5")).toBe("ok");
    expect(w.heard("mine").filter((said) => said === "archived")).toHaveLength(1);
    expect(await w.line(save, "line-1")).toBe("ok");
    expect(w.heard("mine").filter((said) => said === "saved")).toHaveLength(1);
    await w.kill();
  });

  it("join, with one assumption taken away: when the join itself was down at the scan, the reading is taken after the archive, and the first telling misses", async () => {
    const w = await begun(new World("join"));
    await w.wire();
    await w.kill("join");
    await w.line(scan);
    await w.settled("tree", 1);
    await w.line(archive);
    await w.reopen();
    expect(await w.settled("today", 1)).toEqual(["unmatched src/cart.ts"]);
    await w.kill();
  });

  it("ask: the stop cannot be made. The reading and what Brief says are one step, so there is no saved reading that Brief has not got", async () => {
    const w = await begun(new World("ask"));
    await w.wire();
    await w.line(scan);
    await w.settled("today", 1);
    const steps = rows(w.dir, "steps/today").map(({ body }) => ({
      events: (body.events ?? []).length,
      answer: JSON.stringify(body).includes("the total is wrong"),
    }));
    // One step holds the answer with the notes in it and the event. No step holds the one without the other.
    expect(steps.filter(({ answer }) => answer)).toEqual([{ events: 1, answer: true }]);
    await w.kill();
  });

  it("ask, the nearest stop: Brief is down at the scan. It reads when it comes back, after the archive, and misses. Then the same as join", async () => {
    const w = await begun(new World("ask"));
    await w.wire();
    await w.kill("today");
    await w.line(scan);
    await w.settled("tree", 1);
    await w.line(archive);
    await w.reopen();
    expect(await w.settled("today", 1)).toEqual(["unmatched src/cart.ts"]);
    await w.line(scan);
    expect(await w.settled("today", 2)).toEqual(["unmatched src/cart.ts", "repeated src/cart.ts"]);
    await w.line(undo);
    await w.line(scan);
    expect((await w.settled("today", 3)).at(-1)).toBe("matched src/cart.ts [1]");
    await w.kill();
  });
});

describe("one acknowledgment is lost", () => {
  it("join: Brief has the hand-over and the join never hears so. It hands over twice, Brief keeps one message and says one thing", async () => {
    const w = await begun(new World("join"));
    await w.wire();
    const door = gate();
    w.hold = { after: async () => (door.reach(), door.wait) }; // Brief has answered, and the answer goes nowhere
    await w.line(scan);
    await door.reached;
    await w.kill("join");
    w.hold = {};
    await w.reopen();
    await w.settled("today", 1);
    await w.quiet();
    expect(w.count.handed).toBe(2);
    expect(rows(w.dir, "inbox/today")).toHaveLength(1);
    expect(w.heard("today")).toEqual(["matched src/cart.ts [1]"]);
    await w.kill();
  });

  it("ask: the answer to Brief's read is lost with its copy. It reads twice and says one thing", async () => {
    const w = await begun(new World("ask"));
    await w.wire();
    const door = gate();
    w.hold = { read: async () => (door.reach(), door.wait) };
    await w.line(scan);
    await door.reached;
    await w.kill("today");
    w.hold = {};
    await w.reopen();
    await w.settled("today", 1);
    await w.quiet();
    expect(w.count.reads).toBe(2);
    expect(w.heard("today")).toEqual(["matched src/cart.ts [1]"]);
    await w.kill();
  });
});

describe("a reply is lost: `@mine find --text cart` is sent, its reply never arrives, the note is archived, everything reopens, and the line is sent again", () => {
  const find = `@mine find --text cart`;
  const lost = async () => {
    const w = await begun(new World("ask"));
    const first = (await w.ask(find, "q-1")) as ReadonlyArray<{ id: number }>;
    expect(first.map(({ id }) => id)).toEqual([1]); // the reply that the sender never saw
    await w.line(archive);
    return w;
  };

  it.each([
    ["the same Notes", undefined],
    ["Notes with another search", words],
    ["Notes with another layout and its lines", cards(true)],
  ] as const)(
    "in place, %s: the reply on record comes back, though it is not true now, and nothing runs",
    async (_, entry) => {
      const w = await lost();
      await w.reopen(entry === undefined ? {} : { notes: entry as never });
      expect(
        ((await w.ask(find, "q-1")) as ReadonlyArray<{ id: number }>).map(({ id }) => id),
      ).toEqual([1]);
      expect(w.heard("mine").filter((said) => said === "found")).toHaveLength(1);
      // A new question gets today's answer.
      expect(await w.ask(find, "q-2")).toEqual([]);
      await w.kill();
    },
  );

  it("a fresh process under the same name: the same message gets another reply, and runs a second time", async () => {
    const w = await lost();
    await w.moveTo("mine", cards(false) as never);
    expect(await w.ask(find, "q-1")).toEqual([]);
    expect(w.heard("mine")).toEqual(["found"]); // said by the new process, which has no saved note
    await w.kill();
  });
});

describe.each(both)("Notes replaced in place by another layout of saved data: %s", (design) => {
  /** Save, scan, archive, then reopen with the pack's `notes` changed. */
  const replacedBy = async (entry: readonly [any, any]) => {
    const w = await begun(new World(design));
    await w.wire();
    await w.line(scan);
    await w.settled("today", 1);
    await w.line(archive);
    return { w, opened: await w.reopen({ notes: entry as never }) };
  };

  it("with its lines: the data, the ids and the replies on record hold. Undo of an edit made before is REFUSED, so the scan after undo does not match", async () => {
    const { opened, w } = await replacedBy(cards(true));
    expect(opened["mine"]).toBe("started");
    await w.line(scan);
    expect(await w.settled("today", 2)).toEqual([
      "matched src/cart.ts [1]",
      "unmatched src/cart.ts",
    ]);
    // The same lines again under their ids: nothing runs.
    expect(await w.line(archive, "line-5")).toBe("ok");
    expect(await w.line(save, "line-1")).toBe("ok");
    expect(w.heard("mine")).toEqual(["saved", "archived"]);
    // Undo is in the contract. What it can take back is in a private history, written for the old layout.
    expect(await w.line(undo)).toBe("ok");
    expect(w.last("mine")).toMatchObject({ cannotUndo: { of: "archive" } });
    await w.line(scan);
    expect((await w.settled("today", 3)).at(-1)).toBe("repeated src/cart.ts");
    // An edit made after the replacement goes back as before.
    await w.line(`@mine save --text "also src/cart.ts"`);
    await w.line(undo);
    expect(w.last("mine")).toMatchObject({ undone: { of: "save" } });
    await w.kill();
  });

  it("without its lines: the start is REFUSED and names the lines. The caller is told that @mine does not run, and Brief says `unavailable`, not `unmatched`", async () => {
    const { opened, w } = await replacedBy(cards(false));
    expect(opened["mine"]).toContain(`Write renamedFrom: ["notes"] in the options of "cards"`);
    await w.line(scan);
    expect(await w.settled("today", 2)).toEqual([
      "matched src/cart.ts [1]",
      "unavailable src/cart.ts",
    ]);
    expect(await w.line(undo)).toBe("refused: @mine is not running");
    // Declining is free: the Notes from before opens the same data and goes on, undo too.
    expect((await w.reopen({ notes: [Notes, () => NotesWordsLayer] }))["mine"]).toBe("started");
    expect(await w.line(undo)).toBe("ok");
    expect(w.last("mine")).toMatchObject({ undone: { of: "archive" } });
    // The note is back, and Brief said nothing new while Notes was down, so what it told last still stands.
    await w.line(scan);
    expect((await w.settled("today", 3)).at(-1)).toBe("repeated src/cart.ts");
    await w.kill();
  });
});

describe.each(both)(
  "Notes replaced by a fresh process under the same name, filled from what the old one shows: %s",
  (design) => {
    const moved = async (
      lines: ReadonlyArray<string> = [],
      options?: { readonly copy?: boolean },
    ) => {
      const w = await begun(new World(design));
      await w.wire();
      for (const line of lines) await w.line(line);
      await w.line(scan);
      await w.settled("today", 1);
      await w.line(archive);
      expect(await w.moveTo("mine", cards(false) as never, options)).toBe("started");
      return w;
    };

    it("SMALLEST COUNTEREXAMPLE, a silent wrong write: the first save is sent again under its id, and the archived note is active again", async () => {
      const w = await moved();
      await w.line(scan);
      expect((await w.settled("today", 2)).at(-1)).toBe("unmatched src/cart.ts");
      // The reply to line-1 was lost long ago, and its sender tries again. The new process has never seen that id.
      expect(await w.line(save, "line-1")).toBe("ok");
      await w.line(scan);
      expect((await w.settled("today", 3)).at(-1)).toBe("matched src/cart.ts [1]");
      await w.kill();
    });

    it("one message gets two answers: the archive sent again under its id says `missing` now", async () => {
      const w = await moved();
      expect(await w.line(archive, "line-5")).toBe("ok");
      expect(w.last("mine")).toEqual({ missing: { id: 1 } });
      await w.kill();
    });

    it("undo has nothing to take back, and says so. The scan after undo does not match", async () => {
      const w = await moved();
      await w.line(scan);
      await w.settled("today", 2);
      expect(await w.line(undo)).toBe("ok");
      expect(w.last("mine")).toEqual({ nothingToUndo: {} });
      await w.line(scan);
      expect((await w.settled("today", 3)).at(-1)).toBe("repeated src/cart.ts");
      await w.kill();
    });

    it("the ids are new: one change and one unchanged note are told twice, and the caller's `--id 2` finds nothing", async () => {
      // Two notes. The first is archived, and the second is about the path. After the move the second has id 1.
      const w = new World(design);
      await w.line("notes as mine");
      await w.line(`@mine save --text "buy oat milk"`);
      await w.line(`@mine save --text "the total is wrong in src/cart.ts"`);
      await w.line("watch --folder repo as tree");
      await w.line("brief as today");
      await w.wire();
      await w.line(scan);
      expect(await w.settled("today", 1)).toEqual(["matched src/cart.ts [2]"]);
      await w.line(archive);
      await w.moveTo("mine", cards(false) as never);
      await w.line(scan);
      expect(await w.settled("today", 2)).toEqual([
        "matched src/cart.ts [2]",
        "matched src/cart.ts [1]",
      ]);
      await w.line("@mine archive --id 2");
      expect(w.last("mine")).toEqual({ missing: { id: 2 } });
      await w.kill();
    });

    it("NOT TOLD APART: a fresh notebook that is not filled yet reads as an empty one, and Brief says `unmatched` of a path that has a note", async () => {
      const w = await begun(new World(design));
      await w.wire();
      await w.moveTo("mine", cards(false) as never, { copy: false });
      await w.line(scan);
      expect(await w.settled("today", 1)).toEqual(["unmatched src/cart.ts"]);
      await w.kill();
    });
  },
);

describe("what each design keeps for one scan", () => {
  it("rows and bytes", async () => {
    const table: Record<string, { rows: number; bytes: number; notes: number }> = {};
    for (const design of both) {
      const w = await begun(new World(design));
      await w.wire();
      await w.line(scan);
      await w.settled("today", 1);
      await w.quiet();
      const before = rows(w.dir, "");
      const inbox = rows(w.dir, "inbox/mine").length;
      w.git = [{ path: "src/cart.ts", change: "c2" }];
      await w.line(scan);
      await w.settled("today", 2);
      await w.quiet();
      const after = rows(w.dir, "");
      table[design] = {
        rows: after.length - before.length,
        bytes:
          after.reduce((sum, row) => sum + row.size, 0) -
          before.reduce((sum, row) => sum + row.size, 0),
        notes: rows(w.dir, "inbox/mine").length - inbox,
      };
      await w.kill();
    }
    writeFileSync(
      new URL("../results/cost.json", import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
    // A read of a view leaves nothing with Notes, in both.
    expect(table["join"]!.notes).toBe(0);
    expect(table["ask"]!.notes).toBe(0);
    expect(table["join"]!.rows).toBeGreaterThan(table["ask"]!.rows);
  }, 30000);
});
