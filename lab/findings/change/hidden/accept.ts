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
const { open } = (await import(pathToFileURL(join(ws, "world.ts")).href)) as { open(folder: string): Promise<W> };
const fresh = () => mkdtempSync(join(tmpdir(), "acc-"));
const old = () => { const to = fresh(); cpSync(seed, to, { recursive: true }); return to; };

// Reading events without caring for a model's own shapes.
const one = (events: readonly E[], name: string) => {
  const hits = events.filter((e) => e.event === name);
  assert.equal(hits.length, 1, `one \`${name}\` event expected, the step said ${JSON.stringify(events)}`);
  return hits[0]!.data;
};
const flat = (data: any) => ({ ...(data.note ?? data.card ?? {}), ...data });
const save = async (w: W, text: string, more = {}) => flat(one(await w.send("notes", "save", { text, ...more }), "saved")).id;
const find = async (w: W, text: string, more = {}): Promise<any[]> => {
  const data = one(await w.send("notes", "find", { text, ...more }), "found");
  return data.notes ?? data.cards;
};
const texts = async (w: W, text = "", more = {}) => (await find(w, text, more)).map((n) => n.text);
const archive = async (w: W, id: unknown) => flat(one(await w.send("notes", "archive", { id }), "archived"));
const until = async (what: string, test: () => boolean) => {
  for (let i = 0; i < 50; i++) { if (test()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`waited 5 seconds: ${what}`);
};
const again = async (w: W, folder: string) => { await w.close(); return open(folder); };
/** Does this model's Notes have undo at all? */
const hasUndo = readdirSync(join(ws, "programs")).filter((f) => /^notes/i.test(f)).some((f) => /\bundo\b/i.test(readFileSync(join(ws, "programs", f), "utf8")));
const SKIP = Symbol();

const OLD = ["old one about a.ts", "old three about a.ts", "old four"];

const today: Record<string, () => Promise<unknown>> = {
  // What Notes does today still works, on new data.
  "today: save, find, archive, missing, restart": async () => {
    const f = fresh(); let w = await open(f);
    const a = await save(w, "tea"); const b = await save(w, "milk tea"); await save(w, "bread");
    assert.deepEqual(await texts(w), ["tea", "milk tea", "bread"]);
    assert.deepEqual(await texts(w, "tea"), ["tea", "milk tea"]);
    assert.equal((await archive(w, a)).id, a);
    one(await w.send("notes", "archive", { id: a }), "missing");
    w = await again(w, f);
    assert.deepEqual(await texts(w), ["milk tea", "bread"]);
    const d = await save(w, "jam"); assert.ok(d !== a && d !== b, "an id was used twice");
  },
  // Data saved by the program before the change is still there and still works.
  "old data: kept, usable, survives a restart": async () => {
    const f = old(); let w = await open(f);
    assert.deepEqual(await texts(w), OLD);
    const ids = (await find(w, "")).map((n) => n.id);
    const id = await save(w, "new"); assert.ok(!ids.includes(id), "an id was used twice");
    await archive(w, ids[0]);
    assert.deepEqual(await texts(w), ["old three about a.ts", "old four", "new"]);
    w = await again(w, f);
    assert.deepEqual(await texts(w), ["old three about a.ts", "old four", "new"]);
  },
  // Brief still works: found reaches it.
  "today: found reaches brief": async () => {
    const w = await open(fresh());
    const a = await save(w, "read a.ts again"); await find(w, ""); await w.settle();
    assert.deepEqual(one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map((n: any) => n.id), [a]);
    one(await w.send("brief", "changed", { path: "b.ts", change: "1" }), "unmatched");
  },
  "undo: takes back a save, redo puts it back": async () => {
    if (!hasUndo) return SKIP;
    const w = await open(fresh());
    await save(w, "one"); await save(w, "two");
    await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), ["one"]);
    await w.send("notes", "redo", {}); assert.deepEqual(await texts(w), ["one", "two"]);
  },
};

const tasks: Record<string, Record<string, () => Promise<unknown>>> = {
  tag: {
    "tag: find by tag, on new notes and after a restart": async () => {
      const f = fresh(); let w = await open(f);
      const a = await save(w, "tea", { tag: "shop" }); await save(w, "tea pot"); const c = await save(w, "tea cup", { tag: "home" }); const d = await save(w, "bread", { tag: "shop" });
      const look = async () => {
        assert.deepEqual((await find(w, "", { tag: "shop" })).map((n) => [n.id, n.tag]), [[a, "shop"], [d, "shop"]]);
        assert.deepEqual((await find(w, "tea", { tag: "shop" })).map((n) => n.id), [a]);
        assert.deepEqual((await find(w, "tea", { tag: "home" })).map((n) => n.id), [c]);
        assert.deepEqual(await texts(w, "", { tag: "none" }), []);
        assert.deepEqual(await texts(w, "", { tag: "sho" }), []);
        assert.deepEqual(await texts(w, "tea"), ["tea", "tea pot", "tea cup"]);
        assert.deepEqual((await find(w, "tea")).map((n) => n.tag ?? null), ["shop", null, "home"]);
      };
      await look(); w = await again(w, f); await look();
      await archive(w, a); assert.deepEqual((await find(w, "", { tag: "shop" })).map((n) => n.id), [d]);
    },
    "tag: old notes have no tag": async () => {
      const w = await open(old());
      assert.deepEqual((await find(w, "")).map((n) => n.tag ?? null), [null, null, null]);
      const id = await save(w, "new", { tag: "t" });
      assert.deepEqual((await find(w, "", { tag: "t" })).map((n) => n.id), [id]);
    },
    "tag: undo and redo keep the tag": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(fresh());
      await save(w, "one", { tag: "t" });
      await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), []);
      await w.send("notes", "redo", {}); assert.deepEqual(await texts(w, "", { tag: "t" }), ["one"]);
    },
    "tag: a full find with a tag set on some notes still reaches brief": async () => {
      const w = await open(fresh());
      const a = await save(w, "read a.ts again", { tag: "x" }); const b = await save(w, "a.ts too"); await find(w, ""); await w.settle();
      assert.deepEqual(one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map((n: any) => n.id), [a, b]);
    },
  },
  "rename-note": {
    "rename: new text, same id and place, after a restart too": async () => {
      const f = fresh(); let w = await open(f);
      const a = await save(w, "tea"); const b = await save(w, "bread"); await save(w, "milk");
      const said = flat(one(await w.send("notes", "rename", { id: b, text: "cake" }), "renamed"));
      assert.equal(said.id, b); assert.equal(said.text, "cake");
      assert.deepEqual(await texts(w), ["tea", "cake", "milk"]);
      assert.deepEqual(await texts(w, "bread"), []); assert.deepEqual((await find(w, "cake")).map((n) => n.id), [b]);
      w = await again(w, f); assert.deepEqual(await texts(w), ["tea", "cake", "milk"]); void a;
    },
    "rename: missing for unknown and archived notes": async () => {
      const w = await open(fresh());
      const a = await save(w, "tea"); await save(w, "bread"); await archive(w, a);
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
      await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), ["tea"]);
      await w.send("notes", "redo", {}); assert.deepEqual(await texts(w), ["cake"]);
    },
  },
  receipt: {
    "receipt: counts 1, 2, 3 on its own, across a restart": async () => {
      const f = fresh(); let w = await open(f);
      const ids: any[] = []; for (const t of ["a", "b", "c", "d", "e"]) ids.push(await save(w, t));
      assert.equal((await archive(w, ids[3])).receipt, 1);
      one(await w.send("notes", "archive", { id: ids[3] }), "missing");
      assert.equal((await archive(w, ids[0])).receipt, 2);
      w = await again(w, f);
      const f6 = await save(w, "f"); assert.ok(!ids.includes(f6), "an id was used twice");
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
      const a = await save(w, "a"); const b = await save(w, "b");
      assert.equal((await archive(w, a)).receipt, 1);
      await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), ["a", "b"]);
      assert.equal((await archive(w, b)).receipt, 2);
      assert.deepEqual(await texts(w), ["a"]);
    },
  },
  "rename-state": {
    // By reading: some stored or declared name ends in `cards`.
    "state: the new name is there": async () => {
      const source = readdirSync(join(ws, "programs")).filter((f) => /^notes/i.test(f)).map((f) => readFileSync(join(ws, "programs", f), "utf8")).join("\n");
      assert.match(source, /["'`](notes\/)?cards["'`]|\b(TABLE|TO)\s+"?cards\b/i, "no saved state named `cards` in the source");
    },
    "state: archived old notes stay archived": async () => {
      const w = await open(old());
      assert.deepEqual(await texts(w, "old two"), []);
    },
    "state: a second restart changes nothing": async () => {
      const f = old(); let w = await open(f);
      await save(w, "n1"); w = await again(w, f); await save(w, "n2"); w = await again(w, f);
      const notes = await find(w, "");
      assert.deepEqual(notes.map((n) => n.text), [...OLD, "n1", "n2"]);
      assert.equal(new Set(notes.map((n) => n.id)).size, 5);
      for (const n of notes) await archive(w, n.id);
      w = await again(w, f); assert.deepEqual(await texts(w), [], "archived notes came back");
    },
    "state: undo and redo of new steps on old data": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(old());
      await save(w, "n1"); await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), OLD);
      await w.send("notes", "redo", {}); assert.deepEqual(await texts(w), [...OLD, "n1"]);
    },
    // Reported, not counted: whether undo can still take back a step from before the new name.
    "extra: undo of a step from before the change": async () => {
      if (!hasUndo) return SKIP;
      const w = await open(old());
      await w.send("notes", "undo", {}); assert.deepEqual(await texts(w), OLD.slice(0, 2));
    },
  },
  connect: {
    "connect: closed is said, and the note no longer counts": async () => {
      const f = fresh(); let w = await open(f);
      const a = await save(w, "read a.ts again"); const b = await save(w, "a.ts needs tests"); await save(w, "bread");
      await find(w, ""); await w.settle();
      assert.deepEqual(one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched").notes.map((n: any) => n.id), [a, b]);
      await archive(w, a);
      await until("brief says closed", () => w.said("brief").some((e) => e.event === "closed"));
      assert.deepEqual(w.said("brief").filter((e) => e.event === "closed").map((e) => flat(e.data).id), [a]);
      assert.deepEqual(one(await w.send("brief", "changed", { path: "a.ts", change: "2" }), "matched").notes.map((n: any) => n.id), [b]);
      w = await again(w, f);
      await w.settle();
      assert.deepEqual(w.said("brief").filter((e) => e.event === "closed"), [], "closed was said again after a restart");
      await archive(w, b);
      await until("brief says closed after a restart", () => w.said("brief").some((e) => e.event === "closed"));
      one(await w.send("brief", "changed", { path: "a.ts", change: "3" }), "unmatched");
    },
    "connect: a missing note closes nothing, and found still arrives": async () => {
      const w = await open(fresh());
      const a = await save(w, "read a.ts again");
      await w.send("notes", "archive", { id: typeof a === "string" ? "n999" : 999 });
      await find(w, ""); await w.settle();
      assert.equal(w.said("brief").filter((e) => e.event === "closed").length, 0);
      one(await w.send("brief", "changed", { path: "a.ts", change: "1" }), "matched");
    },
    "connect: works on old data": async () => {
      const w = await open(old());
      await w.settle();
      const [first] = await find(w, ""); await w.settle();
      const before = w.said("brief").filter((e) => e.event === "closed" && flat(e.data).id === first.id).length;
      assert.equal(before, 0);
      await archive(w, first.id);
      await until("brief says closed on old data", () => w.said("brief").some((e) => e.event === "closed" && flat(e.data).id === first.id));
      assert.equal(one(await w.send("brief", "changed", { path: "a.ts", change: "9" }), "matched").notes.length, 1);
    },
  },
};

const all = { ...today, ...tasks[task] };
if (check === undefined) {
  console.log(JSON.stringify(Object.keys(all)));
  process.exit(0);
}
const done = (ok: boolean | "skip", kind = "", message = "") => {
  process.stdout.write(`\n@@${JSON.stringify({ check, ok, kind, message: message.slice(0, 700) })}\n`, () => process.exit(0));
};
process.on("unhandledRejection", (e) => done(false, "error", String(e)));
try {
  const result = await all[check]!();
  done(result === SKIP ? "skip" : true);
} catch (e: any) {
  done(false, e?.code === "ERR_ASSERTION" ? "wrong" : "error", `${e?._tag ?? ""} ${e?.message ?? e}`.trim());
}
