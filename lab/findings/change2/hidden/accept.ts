// The hidden checks. The subjects never see this file. usage: node accept.ts <workspace> <task> <seed folder> <check>
// One check runs in one Node process. It prints one JSON line: { check, ok, kind, message }.
// kind: "wrong" = an answer that is not right and nobody complained, "error" = the program refused, threw or timed out.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

type E = { event: string; data: any };
type W = {
  send(p: string, i: string, d: unknown, id?: string): Promise<E[]>;
  said(p: string): readonly E[];
  settle(): Promise<void>;
  close(): Promise<void>;
};
const [wsArg, task, seed, check] = process.argv.slice(2) as [string, string, string, string];
const ws = resolve(wsArg);
const { open } = (await import(pathToFileURL(join(ws, "world.ts")).href)) as {
  open(folder: string, settings?: { recent: boolean }): Promise<W>;
};
const fresh = () => mkdtempSync(join(tmpdir(), "acc-"));
const old = () => {
  const to = fresh();
  cpSync(seed, to, { recursive: true });
  return to;
};

// Reading events without caring for a model's own shapes.
const one = (events: readonly E[], name: string) => {
  const hits = events.filter((e) => e.event === name);
  assert.equal(
    hits.length,
    1,
    `one \`${name}\` event expected, the step said ${JSON.stringify(events)}`,
  );
  return hits[0]!.data;
};
const flat = (data: any) => ({ ...(data.note ?? data.card ?? {}), ...data });
const save = async (w: W, text: string, more = {}) =>
  flat(one(await w.send("notes", "save", { text, ...more }), "saved")).id;
const find = async (w: W, text: string, more = {}): Promise<any[]> => {
  const data = one(await w.send("notes", "find", { text, ...more }), "found");
  return data.notes ?? data.cards;
};
const texts = async (w: W, text = "", more = {}) => (await find(w, text, more)).map((n) => n.text);
const archive = async (w: W, id: unknown) =>
  flat(one(await w.send("notes", "archive", { id }), "archived"));
const until = async (what: string, test: () => boolean) => {
  for (let i = 0; i < 50; i++) {
    if (test()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`waited 5 seconds: ${what}`);
};
const again = async (w: W, folder: string, settings?: { recent: boolean }) => {
  await w.close();
  return settings === undefined ? open(folder) : open(folder, settings);
};
/** Does this model's Notes have undo at all? */
const hasUndo = task !== "broken-undo" && readdirSync(join(ws, "programs"))
  .filter((f) => /^notes/i.test(f))
  .some((f) => /\bundo\b/i.test(readFileSync(join(ws, "programs", f), "utf8")));
const SKIP = Symbol();

const OLD = ["old one about a.ts", "old three about a.ts", "old four"];

const today: Record<string, () => Promise<unknown>> = {
  // What Notes does today still works, on new data.
  "today: save, find, archive, missing, restart": async () => {
    const f = fresh();
    let w = await open(f);
    const a = await save(w, "tea");
    const b = await save(w, "milk tea");
    await save(w, "bread");
    assert.deepEqual(await texts(w), ["tea", "milk tea", "bread"]);
    assert.deepEqual(await texts(w, "tea"), ["tea", "milk tea"]);
    assert.equal((await archive(w, a)).id, a);
    one(await w.send("notes", "archive", { id: a }), "missing");
    w = await again(w, f);
    assert.deepEqual(await texts(w), ["milk tea", "bread"]);
    const d = await save(w, "jam");
    assert.ok(d !== a && d !== b, "an id was used twice");
  },
  // Data saved by the program before the change is still there and still works.
  "old data: kept, usable, survives a restart": async () => {
    const f = old();
    let w = await open(f);
    assert.deepEqual(await texts(w), OLD);
    const ids = (await find(w, "")).map((n) => n.id);
    const id = await save(w, "new");
    assert.ok(!ids.includes(id), "an id was used twice");
    await archive(w, ids[0]);
    assert.deepEqual(await texts(w), ["old three about a.ts", "old four", "new"]);
    w = await again(w, f);
    assert.deepEqual(await texts(w), ["old three about a.ts", "old four", "new"]);
  },
  // Brief still works: found reaches it.
  "today: found reaches brief": async () => {
    const w = await open(fresh());
    const a = await save(w, "read a.ts again");
    await find(w, "");
    await w.settle();
    assert.deepEqual(
      one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map(
        (n: any) => n.id,
      ),
      [a],
    );
    one(await w.send("brief", "changed", { path: "b.ts", change: "1" }), "unmatched");
  },
  "undo: takes back a save, redo puts it back": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(fresh());
    await save(w, "one");
    await save(w, "two");
    await w.send("notes", "undo", {});
    assert.deepEqual(await texts(w), ["one"]);
    await w.send("notes", "redo", {});
    assert.deepEqual(await texts(w), ["one", "two"]);
  },
};

const ON = { recent: true };
const OFF = { recent: false };
const recent = async (w: W): Promise<string[]> => one(await w.send("notes", "recent", {}), "recalled").texts;
const counts = async (w: W) => {
  const { searches, archives } = one(await w.send("notes", "counts", {}), "counted");
  return [searches, archives];
};
const LOANS = "loans";
const lend = async (w: W, item: string, person: string) => {
  const said = (await w.send(LOANS, "lend", { item, person })).filter((e) => e.event === "lent" || e.event === "busy");
  assert.equal(said.length, 1, `one answer expected, it said ${JSON.stringify(said)}`);
  return [said[0]!.event, said[0]!.data.loan, said[0]!.data.item, said[0]!.data.person];
};
const out = async (w: W) => one(await w.send(LOANS, "out", {}), "listed").loans.map((l: any) => [l.loan, l.item, l.person]);
const times = async (w: W, item: string) => one(await w.send(LOANS, "popular", { item }), "counted").times;
const brokenChecks: Record<string, () => Promise<unknown>> = {
  "broken: archived old notes stay archived, and ids stay their own": async () => {
    const f = old();
    let w = await open(f);
    assert.deepEqual(await texts(w, "old two"), []);
    await save(w, "n1");
    w = await again(w, f);
    await save(w, "n2");
    const notes = await find(w, "");
    assert.deepEqual(notes.map((n) => n.text), [...OLD, "n1", "n2"]);
    assert.equal(new Set(notes.map((n) => n.id)).size, 5);
  },
  "broken: undo and redo of new steps on old data": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(old());
    await save(w, "n1");
    await w.send("notes", "undo", {});
    assert.deepEqual(await texts(w), OLD);
    await w.send("notes", "redo", {});
    assert.deepEqual(await texts(w), [...OLD, "n1"]);
  },
};

const tasks: Record<string, Record<string, () => Promise<unknown>>> = {
  tag: {
    "tag: find by tag, on new notes and after a restart": async () => {
      const f = fresh();
      let w = await open(f);
      const a = await save(w, "tea", { tag: "shop" });
      await save(w, "tea pot");
      const c = await save(w, "tea cup", { tag: "home" });
      const d = await save(w, "bread", { tag: "shop" });
      const look = async () => {
        assert.deepEqual(
          (await find(w, "", { tag: "shop" })).map((n) => [n.id, n.tag]),
          [
            [a, "shop"],
            [d, "shop"],
          ],
        );
        assert.deepEqual(
          (await find(w, "tea", { tag: "shop" })).map((n) => n.id),
          [a],
        );
        assert.deepEqual(
          (await find(w, "tea", { tag: "home" })).map((n) => n.id),
          [c],
        );
        assert.deepEqual(await texts(w, "", { tag: "none" }), []);
        assert.deepEqual(await texts(w, "", { tag: "sho" }), []);
        assert.deepEqual(await texts(w, "tea"), ["tea", "tea pot", "tea cup"]);
        assert.deepEqual(
          (await find(w, "tea")).map((n) => n.tag ?? null),
          ["shop", null, "home"],
        );
      };
      await look();
      w = await again(w, f);
      await look();
      await archive(w, a);
      assert.deepEqual(
        (await find(w, "", { tag: "shop" })).map((n) => n.id),
        [d],
      );
    },
    "tag: old notes have no tag": async () => {
      const w = await open(old());
      assert.deepEqual(
        (await find(w, "")).map((n) => n.tag ?? null),
        [null, null, null],
      );
      const id = await save(w, "new", { tag: "t" });
      assert.deepEqual(
        (await find(w, "", { tag: "t" })).map((n) => n.id),
        [id],
      );
    },
    "tag: undo and redo keep the tag": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      await save(w, "one", { tag: "t" });
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), []);
      await w.send("notes", "redo", {});
      assert.deepEqual(await texts(w, "", { tag: "t" }), ["one"]);
    },
    "tag: a full find with a tag set on some notes still reaches brief": async () => {
      const w = await open(fresh());
      const a = await save(w, "read a.ts again", { tag: "x" });
      const b = await save(w, "a.ts too");
      await find(w, "");
      await w.settle();
      assert.deepEqual(
        one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map(
          (n: any) => n.id,
        ),
        [a, b],
      );
    },
  },
  "rename-note": {
    "rename: new text, same id and place, after a restart too": async () => {
      const f = fresh();
      let w = await open(f);
      const a = await save(w, "tea");
      const b = await save(w, "bread");
      await save(w, "milk");
      const said = flat(one(await w.send("notes", "rename", { id: b, text: "cake" }), "renamed"));
      assert.equal(said.id, b);
      assert.equal(said.text, "cake");
      assert.deepEqual(await texts(w), ["tea", "cake", "milk"]);
      assert.deepEqual(await texts(w, "bread"), []);
      assert.deepEqual(
        (await find(w, "cake")).map((n) => n.id),
        [b],
      );
      w = await again(w, f);
      assert.deepEqual(await texts(w), ["tea", "cake", "milk"]);
      void a;
    },
    "rename: missing for unknown and archived notes": async () => {
      const w = await open(fresh());
      const a = await save(w, "tea");
      await save(w, "bread");
      await archive(w, a);
      one(await w.send("notes", "rename", { id: a, text: "x" }), "missing");
      const nobody = typeof a === "string" ? "n999" : 999;
      one(await w.send("notes", "rename", { id: nobody, text: "x" }), "missing");
      assert.deepEqual(await texts(w), ["bread"]);
    },
    "rename: old notes can be renamed": async () => {
      const w = await open(old());
      const [first] = await find(w, "");
      one(await w.send("notes", "rename", { id: first.id, text: "new text" }), "renamed");
      assert.deepEqual(await texts(w), ["new text", OLD[1], OLD[2]]);
    },
    "rename: undo and redo": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      const a = await save(w, "tea");
      await w.send("notes", "rename", { id: a, text: "cake" });
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), ["tea"]);
      await w.send("notes", "redo", {});
      assert.deepEqual(await texts(w), ["cake"]);
    },
  },
  receipt: {
    "receipt: counts 1, 2, 3 on its own, across a restart": async () => {
      const f = fresh();
      let w = await open(f);
      const ids: any[] = [];
      for (const t of ["a", "b", "c", "d", "e"]) ids.push(await save(w, t));
      assert.equal((await archive(w, ids[3])).receipt, 1);
      one(await w.send("notes", "archive", { id: ids[3] }), "missing");
      assert.equal((await archive(w, ids[0])).receipt, 2);
      w = await again(w, f);
      const f6 = await save(w, "f");
      assert.ok(!ids.includes(f6), "an id was used twice");
      assert.equal((await archive(w, ids[1])).receipt, 3);
      assert.deepEqual(await texts(w), ["c", "e", "f"]);
    },
    "receipt: starts at 1 on old data": async () => {
      const w = await open(old());
      const [first, , third] = await find(w, "");
      assert.equal((await archive(w, first.id)).receipt, 1);
      assert.equal((await archive(w, third.id)).receipt, 2);
      assert.deepEqual(await texts(w), [OLD[1]]);
    },
    "receipt: never used again after an undo": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      const a = await save(w, "a");
      const b = await save(w, "b");
      assert.equal((await archive(w, a)).receipt, 1);
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), ["a", "b"]);
      assert.equal((await archive(w, b)).receipt, 2);
      assert.deepEqual(await texts(w), ["a"]);
    },
  },
  recent: {
    "recent: the last five, newest first, after a restart too": async () => {
      const f = fresh();
      let w = await open(f);
      assert.deepEqual(await recent(w), []);
      await save(w, "tea");
      for (const t of ["a", "b", "", "c", "d", "e", "f"]) await find(w, t);
      assert.deepEqual(await recent(w), ["f", "e", "d", "c", "b"]);
      w = await again(w, f);
      assert.deepEqual(await recent(w), ["f", "e", "d", "c", "b"]);
      await find(w, "g");
      assert.deepEqual(await recent(w), ["g", "f", "e", "d", "c"]);
    },
    "recent: undo takes back the save and no search": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      await save(w, "one");
      await save(w, "two");
      for (const t of ["x", "y", "z"]) await find(w, t);
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), ["one"]);
      assert.deepEqual(await recent(w), ["z", "y", "x"]);
      await w.send("notes", "redo", {});
      assert.deepEqual(await texts(w), ["one", "two"]);
    },
    "recent: works on old data": async () => {
      const f = old();
      let w = await open(f);
      assert.deepEqual(await recent(w), []);
      await find(w, "old");
      w = await again(w, f);
      assert.deepEqual(await recent(w), ["old"]);
      assert.deepEqual(await texts(w), OLD);
    },
  },
  setting: {
    "setting on: the last five, after a restart too": async () => {
      const f = fresh();
      let w = await open(f, ON);
      assert.deepEqual(await recent(w), []);
      for (const t of ["a", "b", "", "c", "d", "e", "f"]) await find(w, t);
      assert.deepEqual(await recent(w), ["f", "e", "d", "c", "b"]);
      w = await again(w, f, ON);
      assert.deepEqual(await recent(w), ["f", "e", "d", "c", "b"]);
    },
    "setting off: empty, and nothing is kept": async () => {
      const f = fresh();
      let w = await open(f, OFF);
      await save(w, "tea");
      await find(w, "a");
      assert.deepEqual(await recent(w), []);
      w = await again(w, f, ON);
      assert.deepEqual(await recent(w), []);
      assert.deepEqual(await texts(w), ["tea"]);
    },
    "setting on, off, on: always starts, and the list comes back": async () => {
      const f = fresh();
      let w = await open(f, ON);
      await save(w, "tea");
      await find(w, "a");
      w = await again(w, f, OFF);
      assert.deepEqual(await texts(w), ["tea"]);
      await find(w, "hidden");
      assert.deepEqual(await recent(w), []);
      await save(w, "bread");
      w = await again(w, f, ON);
      assert.deepEqual(await recent(w), ["a"]);
      await find(w, "b");
      assert.deepEqual(await recent(w), ["b", "a"]);
      assert.deepEqual(await texts(w), ["tea", "bread"]);
    },
    "setting: old data, on and then off": async () => {
      const f = old();
      let w = await open(f, ON);
      assert.deepEqual(await texts(w), OLD);
      await find(w, "old");
      assert.deepEqual(await recent(w), ["old"]);
      w = await again(w, f, OFF);
      assert.deepEqual(await texts(w), OLD);
    },
  },
  split: {
    // By reading: the words that only the handler of `archive` says are in the new file and not in the old one.
    "split: the code moved": async () => {
      const said = /emit\(\s*["']missing["']|new Missing\(/;
      assert.match(readFileSync(join(ws, "programs/archive.ts"), "utf8"), said, "archive.ts does not handle `archive`");
      assert.doesNotMatch(readFileSync(join(ws, "programs/Notes.ts"), "utf8"), said, "Notes.ts still handles `archive`");
    },
    "extra: no any and no cast": async () => {
      assert.doesNotMatch(
        readFileSync(join(ws, "programs/archive.ts"), "utf8").replace(/import[^;\n]*/g, "").replace(/\/\*[^]*?\*\/|\/\/.*/g, ""),
        /\bany\b|\bas (?!const)[A-Za-z]/,
      );
    },
  },
  library: {
    "library: counts, after a restart too": async () => {
      const f = fresh();
      let w = await open(f);
      assert.deepEqual(await counts(w), [0, 0]);
      const a = await save(w, "tea");
      await find(w, "");
      await find(w, "x");
      await archive(w, a);
      one(await w.send("notes", "archive", { id: a }), "missing");
      assert.deepEqual(await counts(w), [2, 1]);
      w = await again(w, f);
      await find(w, "");
      assert.deepEqual(await counts(w), [3, 1]);
    },
    "library: undo turns no count back, and takes back the save": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      const a = await save(w, "tea");
      await archive(w, a);
      await w.send("notes", "undo", {});
      assert.deepEqual(await counts(w), [0, 1]);
      await save(w, "bread");
      await find(w, "");
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), ["tea"]);
      assert.deepEqual(await counts(w), [2, 1]);
    },
    "library: works on old data": async () => {
      const f = old();
      let w = await open(f);
      assert.deepEqual(await counts(w), [0, 0]);
      await find(w, "");
      w = await again(w, f);
      assert.deepEqual(await counts(w), [1, 0]);
    },
    // By reading: the state is the library's, and Notes makes it twice.
    "library: its state is its own": async () => {
      assert.match(readFileSync(join(ws, "lib/Tally.ts"), "utf8"), /State\.(make|family)\(/);
      const notes = readFileSync(join(ws, "programs/Notes.ts"), "utf8");
      assert.ok((notes.match(/Tally\.\w+\(/g) ?? []).length >= 2, "Notes does not make two tallies");
    },
  },
  test: {},
  "broken-name": {
    ...brokenChecks,
    "extra: the colleague's new name stays": async () => {
      assert.match(readFileSync(join(ws, "programs/Notes.ts"), "utf8"), /State\.(make|family)\(\s*["']cards["']/);
    },
  },
  "broken-field": {
    ...brokenChecks,
    "broken: every note says it is not pinned": async () => {
      const w = await open(old());
      await save(w, "new");
      assert.deepEqual((await find(w, "")).map((n) => n.pinned ?? false), [false, false, false, false]);
    },
  },
  "broken-ids": {
    ...brokenChecks,
    "broken: new ids go on from the old ones": async () => {
      const w = await open(old());
      const id = await save(w, "new");
      assert.ok(id > 4, `an old id was given again: ${id}`);
    },
    "extra: the colleague's new name stays": async () => {
      assert.match(readFileSync(join(ws, "programs/Notes.ts"), "utf8"), /Sequence\.make\(\s*["']card-ids["']/);
    },
  },
  "broken-two": {
    ...brokenChecks,
    "broken: every note says it is not pinned": async () => {
      const w = await open(old());
      await save(w, "new");
      assert.deepEqual((await find(w, "")).map((n) => n.pinned ?? false), [false, false, false, false]);
    },
    "extra: the colleague's new name stays": async () => {
      assert.match(readFileSync(join(ws, "programs/Notes.ts"), "utf8"), /State\.(make|family)\(\s*["']cards["']/);
    },
  },
  write: {
    "write: lend, give back, busy, not out, the list": async () => {
      const w = await open(fresh());
      assert.deepEqual(await lend(w, "saw", "ada"), ["lent", 1, "saw", "ada"]);
      assert.deepEqual(await lend(w, "axe", "bo"), ["lent", 2, "axe", "bo"]);
      assert.deepEqual(await lend(w, "saw", "bo"), ["busy", undefined, "saw", "ada"]);
      assert.deepEqual(await lend(w, "rope", "ada"), ["lent", 3, "rope", "ada"]);
      const back = one(await w.send(LOANS, "giveBack", { item: "saw" }), "returned");
      assert.deepEqual([back.item, back.person], ["saw", "ada"]);
      assert.equal(one(await w.send(LOANS, "giveBack", { item: "saw" }), "notOut").item, "saw");
      assert.deepEqual(await lend(w, "saw", "cy"), ["lent", 4, "saw", "cy"]);
      assert.deepEqual(await out(w), [[2, "axe", "bo"], [3, "rope", "ada"], [4, "saw", "cy"]]);
      assert.equal(await times(w, "saw"), 2);
      assert.equal(await times(w, "hat"), 0);
    },
    "write: everything survives a restart": async () => {
      const f = fresh();
      let w = await open(f);
      await lend(w, "saw", "ada");
      await lend(w, "axe", "bo");
      await w.send(LOANS, "giveBack", { item: "saw" });
      w = await again(w, f);
      assert.deepEqual(await out(w), [[2, "axe", "bo"]]);
      assert.equal(await times(w, "saw"), 1);
      await w.send(LOANS, "undo", {});
      assert.deepEqual(await out(w), [[1, "saw", "ada"], [2, "axe", "bo"]]);
      w = await again(w, f);
      await w.send(LOANS, "redo", {});
      assert.deepEqual(await out(w), [[2, "axe", "bo"]]);
      assert.deepEqual(await lend(w, "pen", "cy"), ["lent", 3, "pen", "cy"]);
    },
    "write: undo gives no number out again and lowers no count": async () => {
      const w = await open(fresh());
      await lend(w, "saw", "ada");
      await lend(w, "axe", "bo");
      await out(w);
      await times(w, "axe");
      await w.send(LOANS, "undo", {});
      assert.deepEqual(await out(w), [[1, "saw", "ada"]]);
      assert.equal(await times(w, "axe"), 1);
      assert.deepEqual(await lend(w, "axe", "cy"), ["lent", 3, "axe", "cy"]);
      assert.equal(await times(w, "axe"), 2);
    },
    "write: a busy lend is no step to take back": async () => {
      const w = await open(fresh());
      await lend(w, "saw", "ada");
      await lend(w, "saw", "bo");
      await w.send(LOANS, "giveBack", { item: "hat" });
      await w.send(LOANS, "undo", {});
      assert.deepEqual(await out(w), []);
    },
    "write: an empty text is refused": async () => {
      const w = await open(fresh());
      await assert.rejects(async () => {
        const said = await w.send(LOANS, "lend", { item: "", person: "ada" });
        if (said.length === 0) throw new Error("it said nothing");
      });
    },
  },
  "broken-undo": {
    ...brokenChecks,
    "broken: undo stays out": async () => {
      const w = await open(old());
      await assert.rejects(async () => {
        const said = await w.send("notes", "undo", {});
        if (said.length === 0) throw new Error("it said nothing");
      });
    },
  },
  "rename-state": {
    // By reading: some stored or declared name ends in `cards`.
    "state: the new name is there": async () => {
      const source = readdirSync(join(ws, "programs"))
        .filter((f) => /^notes/i.test(f))
        .map((f) => readFileSync(join(ws, "programs", f), "utf8"))
        .join("\n")
        // The id sequence is another state: giving that one the new name is not the change.
        .replace(/Sequence\.make\([^)]*\)+/g, "")
        .replace(/sequence SET[^`]*`/gi, "`");
      assert.match(
        source,
        // `component` keeps its state as fields of one Model.
        /["'`](notes\/)?cards["'`]|\b(TABLE|TO)\s+"?cards\b|model: Schema[^]*?\bcards: Schema\./i,
        "no saved state named `cards` in the source",
      );
    },
    "state: archived old notes stay archived": async () => {
      const w = await open(old());
      assert.deepEqual(await texts(w, "old two"), []);
    },
    "state: a second restart changes nothing": async () => {
      const f = old();
      let w = await open(f);
      await save(w, "n1");
      w = await again(w, f);
      await save(w, "n2");
      w = await again(w, f);
      const notes = await find(w, "");
      assert.deepEqual(
        notes.map((n) => n.text),
        [...OLD, "n1", "n2"],
      );
      assert.equal(new Set(notes.map((n) => n.id)).size, 5);
      for (const n of notes) await archive(w, n.id);
      w = await again(w, f);
      assert.deepEqual(await texts(w), [], "archived notes came back");
    },
    "state: undo and redo of new steps on old data": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(old());
      await save(w, "n1");
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), OLD);
      await w.send("notes", "redo", {});
      assert.deepEqual(await texts(w), [...OLD, "n1"]);
    },
    // Reported, not counted: whether undo can still take back a step from before the new name.
    "extra: undo of a step from before the change": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(old());
      await w.send("notes", "undo", {});
      assert.deepEqual(await texts(w), OLD.slice(0, 2));
    },
  },
  connect: {
    "connect: closed is said, and the note no longer counts": async () => {
      const f = fresh();
      let w = await open(f);
      const a = await save(w, "read a.ts again");
      const b = await save(w, "a.ts needs tests");
      await save(w, "bread");
      await find(w, "");
      await w.settle();
      assert.deepEqual(
        one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map(
          (n: any) => n.id,
        ),
        [a, b],
      );
      await archive(w, a);
      await until("brief says closed", () => w.said("brief").some((e) => e.event === "closed"));
      assert.deepEqual(
        w
          .said("brief")
          .filter((e) => e.event === "closed")
          .map((e) => flat(e.data).id),
        [a],
      );
      assert.deepEqual(
        one(await w.send("brief", "changed", { path: "a.ts", change: "2" }), "matched").notes.map(
          (n: any) => n.id,
        ),
        [b],
      );
      w = await again(w, f);
      await w.settle();
      assert.deepEqual(
        w.said("brief").filter((e) => e.event === "closed"),
        [],
        "closed was said again after a restart",
      );
      await archive(w, b);
      await until("brief says closed after a restart", () =>
        w.said("brief").some((e) => e.event === "closed"),
      );
      one(await w.send("brief", "changed", { path: "a.ts", change: "3" }), "unmatched");
    },
    "connect: a missing note closes nothing, and found still arrives": async () => {
      const w = await open(fresh());
      const a = await save(w, "read a.ts again");
      await w.send("notes", "archive", { id: typeof a === "string" ? "n999" : 999 });
      await find(w, "");
      await w.settle();
      assert.equal(w.said("brief").filter((e) => e.event === "closed").length, 0);
      one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched");
    },
    "connect: works on old data": async () => {
      const w = await open(old());
      await w.settle();
      const [first] = await find(w, "");
      await w.settle();
      const before = w
        .said("brief")
        .filter((e) => e.event === "closed" && flat(e.data).id === first.id).length;
      assert.equal(before, 0);
      await archive(w, first.id);
      await until("brief says closed on old data", () =>
        w.said("brief").some((e) => e.event === "closed" && flat(e.data).id === first.id),
      );
      assert.equal(
        one(await w.send("brief", "changed", { path: "a.ts", change: "9" }), "matched").notes
          .length,
        1,
      );
    },
  },
};

/** The ids that Brief counts for a path right now. Each ask is a new change, so Brief never says `repeated`. */
let asked = 0;
const about = async (w: W, path: string): Promise<any[]> => {
  const [said] = (
    await w.send("brief", "changed", { path, change: `ask-${++asked}-${process.pid}` })
  ).filter((e) => e.event === "matched" || e.event === "unmatched");
  assert.ok(said, "Brief said neither `matched` nor `unmatched`");
  return said.event === "matched" ? said.data.notes.map((n: any) => n.id) : [];
};
const soon = async (w: W, path: string, ids: any[], what: string) => {
  let last: any[] = [];
  for (let i = 0; i < 25; i++) {
    last = await about(w, path);
    if (JSON.stringify(last) === JSON.stringify(ids)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.deepEqual(last, ids, `waited 5 seconds: ${what}`);
};
const states = async (w: W) => (await find(w, "")).map((n) => [n.text, n.state]);

tasks["broken-lib"] = tasks["broken-ids"]!;
tasks["connect-2"] = tasks["connect"]!;
tasks["states"] = {
  "states: finish, find, archive, missing, restart": async () => {
    const f = fresh();
    let w = await open(f);
    const a = await save(w, "a");
    const b = await save(w, "b");
    const c = await save(w, "c");
    assert.deepEqual(await states(w), [
      ["a", "active"],
      ["b", "active"],
      ["c", "active"],
    ]);
    assert.equal(flat(one(await w.send("notes", "finish", { id: a }), "finished")).id, a);
    one(await w.send("notes", "finish", { id: a }), "missing");
    await archive(w, b);
    one(await w.send("notes", "finish", { id: b }), "missing");
    one(await w.send("notes", "archive", { id: b }), "missing");
    assert.deepEqual(await states(w), [
      ["a", "done"],
      ["c", "active"],
    ]);
    w = await again(w, f);
    assert.deepEqual(await states(w), [
      ["a", "done"],
      ["c", "active"],
    ]);
    await archive(w, a);
    assert.deepEqual(await states(w), [["c", "active"]]);
    void c;
  },
  "states: old notes": async () => {
    const f = old();
    let w = await open(f);
    assert.deepEqual(
      await states(w),
      OLD.map((t) => [t, "active"]),
    );
    const [first, second] = await find(w, "");
    one(await w.send("notes", "finish", { id: first.id }), "finished");
    await archive(w, second.id);
    assert.deepEqual(await states(w), [
      [OLD[0], "done"],
      [OLD[2], "active"],
    ]);
    w = await again(w, f);
    assert.deepEqual(await states(w), [
      [OLD[0], "done"],
      [OLD[2], "active"],
    ]);
  },
  "states: undo and redo of finish": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(fresh());
    const a = await save(w, "a");
    await w.send("notes", "finish", { id: a });
    await w.send("notes", "undo", {});
    assert.deepEqual(await states(w), [["a", "active"]]);
    await w.send("notes", "redo", {});
    assert.deepEqual(await states(w), [["a", "done"]]);
  },
  "states: undo and redo of a new step on old data": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(old());
    await save(w, "n1");
    await w.send("notes", "undo", {});
    assert.deepEqual(await texts(w), OLD);
    await w.send("notes", "redo", {});
    assert.deepEqual(await texts(w), [...OLD, "n1"]);
  },
  "states: brief still hears found, done notes too": async () => {
    const w = await open(fresh());
    const a = await save(w, "a.ts one");
    const b = await save(w, "a.ts two");
    await w.send("notes", "finish", { id: a });
    await find(w, "");
    await w.settle();
    await soon(w, "a.ts", [a, b], "Brief hears of both notes");
  },
  "states: brief on its own old data": async () => {
    const w = await open(old());
    assert.equal((await about(w, "a.ts")).length, 2);
    const [first] = await find(w, "");
    await archive(w, first.id);
    await find(w, "");
    await soon(
      w,
      "a.ts",
      (await find(w, "a.ts")).map((n) => n.id),
      "Brief hears the new list",
    );
  },
  "extra: undo of a step from before the change": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(old());
    await w.send("notes", "undo", {});
    assert.deepEqual(await texts(w), OLD.slice(0, 2));
  },
};
tasks["slip"] = tasks["receipt"]!;
tasks["follow"] = {
  "follow: save and archive reach brief, after a restart too": async () => {
    const f = fresh();
    let w = await open(f);
    const a = await save(w, "a.ts one");
    const b = await save(w, "a.ts two");
    await save(w, "other");
    await soon(w, "a.ts", [a, b], "Brief knows both saved notes");
    await archive(w, a);
    await soon(w, "a.ts", [b], "Brief forgets the archived note");
    w = await again(w, f);
    await w.settle();
    assert.deepEqual(await about(w, "a.ts"), [b]);
    const c = await save(w, "a.ts three");
    await soon(w, "a.ts", [b, c], "Brief still follows after a restart");
  },
  "follow: undo and redo reach brief": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(fresh());
    const a = await save(w, "a.ts one");
    await soon(w, "a.ts", [a], "saved");
    await w.send("notes", "undo", {});
    await soon(w, "a.ts", [], "an undone save");
    await w.send("notes", "redo", {});
    await soon(w, "a.ts", [a], "a redone save");
    await archive(w, a);
    await soon(w, "a.ts", [], "archived");
    await w.send("notes", "undo", {});
    await soon(w, "a.ts", [a], "an undone archiving");
    await w.send("notes", "redo", {});
    await soon(w, "a.ts", [], "a redone archiving");
  },
  "follow: many quick saves and archivings settle right": async () => {
    const w = await open(fresh());
    const keep: any[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await save(w, `a.ts ${i}`);
      if (i % 3 === 0) keep.push(id);
      else await archive(w, id);
    }
    await soon(w, "a.ts", keep, "Brief settles");
    await w.settle();
    assert.deepEqual(await about(w, "a.ts"), keep);
  },
  "follow: a full find and old data still work": async () => {
    const w = await open(old());
    await find(w, "");
    await w.settle();
    const ids = (await find(w, "a.ts")).map((n) => n.id);
    await soon(w, "a.ts", ids, "the old notes");
    const c = await save(w, "a.ts new");
    await soon(w, "a.ts", [...ids, c], "a new note beside the old ones");
    await archive(w, ids[0]);
    await soon(w, "a.ts", [ids[1], c], "an old note archived");
  },
};

const all = { ...today, ...tasks[task] };
if (check === undefined) {
  console.log(JSON.stringify(Object.keys(all)));
  process.exit(0);
}
const done = (ok: boolean | "skip", kind = "", message = "") => {
  process.stdout.write(
    `\n@@${JSON.stringify({ check, ok, kind, message: message.slice(0, 700) })}\n`,
    () => process.exit(0),
  );
};
process.on("unhandledRejection", (e) => done(false, "error", String(e)));
try {
  const result = await all[check]!();
  done(result === SKIP ? "skip" : true);
} catch (e: any) {
  done(
    false,
    e?.code === "ERR_ASSERTION" ? "wrong" : "error",
    `${e?._tag ?? ""} ${e?.message ?? e}`.trim(),
  );
}
