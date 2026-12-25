// Five cases for each of four ways to name a new thing. Each test writes one row of `results/table.json`.
import { cpSync, mkdirSync, writeFileSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import { folder, open, rows } from "../../test/kit.ts";
import { send, Things, ThingsLive, ways, type Way } from "./Things.ts";

const run = (dir: string) => open(dir, Things, ThingsLive);
const ids = async (p: Awaited<ReturnType<typeof run>>) =>
  ((await p.read("all")) as Array<{ id: string }>).map((thing) => thing.id);
const table: Record<string, Record<string, unknown>> = {};
const note = (way: Way, row: string, value: unknown) => ((table[way] ??= {})[row] = value);
afterAll(() => {
  mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
  writeFileSync(
    new URL("./results/table.json", import.meta.url),
    JSON.stringify(table, null, 2) + "\n",
  );
});

describe.each(ways)("%s", (way) => {
  it("control, resend and reopen", async () => {
    const dir = folder();
    let p = await run(dir);
    const first = await send(p, way, "book the room", "m1");
    const twin = await send(p, way, "book the room", "m2");
    const again = await send(p, way, "book the room", "m1");
    const before = await ids(p);
    await p.stop();
    p = await run(dir);
    const after = await ids(p);
    const late = await send(p, way, "book the room", "m1");
    note(way, "twins differ", first.id !== twin.id);
    note(way, "resend gives the first id", again.id === first.id && late.id === first.id);
    note(way, "things after 3 sends of 2 messages", before.length);
    note(way, "reopen keeps every id", JSON.stringify(after) === JSON.stringify(before));
    note(way, "steps on record", rows(dir, "").filter((row) => row.id.startsWith("step:")).length);
    await p.stop();
    expect(first.id).not.toBe(twin.id);
    expect(again.id).toBe(first.id);
    expect(late.id).toBe(first.id);
    expect(before).toHaveLength(2);
    expect(after).toEqual(before);
  });

  it("a copy, then a preview and the original both create, then the preview is adopted", async () => {
    const dir = folder();
    let original = await run(dir);
    const base = await send(original, way, "base", "m1");
    await original.stop();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    original = await run(dir);
    const preview = await run(copy);
    const copied = await ids(preview);
    const there = await send(preview, way, "made in the preview", "a1");
    const here = await send(original, way, "made in the original", "o1");
    // Adoption as in the two-futures study: the preview's message is sent to the original under its own id.
    const adopted = await send(original, way, "made in the preview", "a1");
    note(way, "a copy keeps the ids", copied[0] === base.id);
    note(way, "preview and original clash", there.id === here.id);
    note(way, "adoption keeps the preview's id", adopted.id === there.id);
    note(way, "ids", {
      preview: there.id.slice(0, 12),
      original: here.id.slice(0, 12),
      adopted: adopted.id.slice(0, 12),
    });
    await preview.stop();
    await original.stop();
    expect(copied).toEqual([base.id]);
    expect(there.id === here.id).toBe(way === "counter" || way === "sequence");
    expect(adopted.id === there.id).toBe(way === "message");
  });

  it("Undo then Redo of the creation, and Undo then another creation", async () => {
    const dir = folder();
    let p = await run(dir);
    await send(p, way, "kept", "m1");
    const made = await send(p, way, "made", "m2");
    const undo = await p.read("nextUndo");
    const undone = await p.ask("undo", { edit: undo.edit }, "u1");
    const gone = await ids(p);
    const redo = await p.read("nextRedo");
    const redone = await p.ask("redo", { edit: redo.edit }, "r1");
    const back = await ids(p);
    await p.stop();
    p = await run(dir);
    const reopened = await ids(p);
    // Undo again, then create another thing: does it take the undone thing's id?
    const second = await p.read("nextUndo");
    await p.ask("undo", { edit: second.edit }, "u2");
    const other = await send(p, way, "another", "m3");
    note(way, "undo and redo", `${undone}, ${redone}`);
    note(way, "redo gives the same id", back.includes(made.id) && reopened.includes(made.id));
    note(way, "a new thing takes the undone thing's id", other.id === made.id);
    await p.stop();
    expect(gone).not.toContain(made.id);
    expect(back).toContain(made.id);
    expect(reopened).toEqual(back);
    expect(other.id === made.id).toBe(way === "counter");
  });

  it("a step that fails after it handed out an id, and a resend after Undo", async () => {
    const dir = folder();
    const p = await run(dir);
    const failed = await p.how(way, { text: "refused", key: "f1", fail: true }, "f1");
    const lost = /"id":"([^"]+)"/.exec(failed)?.[1];
    const next = await send(p, way, "kept", "m1");
    const sameRefusal =
      (await p.how(way, { text: "refused", key: "f1", fail: true }, "f1")) === failed;
    const undo = await p.read("nextUndo");
    await p.ask("undo", { edit: undo.edit }, "u1");
    const answer = await send(p, way, "kept", "m1");
    const list = await ids(p);
    note(way, "the refused step kept nothing", list.length === 0);
    note(way, "the next thing takes the refused id", next.id === lost);
    note(way, "a resent refusal is the same refusal", sameRefusal);
    note(
      way,
      "resend after Undo answers an id that is not there",
      answer.id === next.id && !list.includes(answer.id),
    );
    await p.stop();
    expect(lost).toBeDefined();
    expect(next.id === lost).toBe(way === "counter" || way === "sequence");
    expect(sameRefusal).toBe(true);
    expect(answer.id).toBe(next.id);
    expect(list).toEqual([]);
  });
});

describe("the smallest inputs that break the message way", () => {
  it("a key that is not the message id: two messages, one id", async () => {
    const p = await run(folder());
    const first = await p.ask("message", { text: "one", key: "k" }, "m1");
    const second = await p.ask("message", { text: "two", key: "k" }, "m2");
    note("message", "two messages with one key in the payload clash", first.id === second.id);
    await p.stop();
    expect(second.id).toBe(first.id);
  });

  it("two things from one message need a part number", async () => {
    const p = await run(folder());
    // The same message cannot be sent twice with another content, so a host cannot fake this: the step must count.
    const again = await p.how("message", { text: "two", key: "m1", part: 1 }, "m1b");
    const first = await p.ask("message", { text: "one", key: "m1" }, "m1");
    note("message", "part numbers keep two things of one message apart", !again.includes(first.id));
    const other = await p.how("message", { text: "changed", key: "m1" }, "m1");
    note("message", "the same id with another content", other.slice(0, 120));
    await p.stop();
    expect(again).toContain("m:m1/1");
    expect(first.id).toBe("m:m1/0");
  });

  it("short message ids chosen by hand clash across a preview and the original", async () => {
    const dir = folder();
    const original = await run(dir);
    await original.stop();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    const [here, preview] = [await run(dir), await run(copy)];
    const a = await send(preview, "message", "made in the preview", "1");
    const b = await send(here, "message", "made in the original", "1");
    note("message", "the same message id for two things in two copies clashes", a.id === b.id);
    await here.stop();
    await preview.stop();
    expect(a.id).toBe(b.id);
  });

  it("the step number is a counter: a preview and the original give the same one", async () => {
    const dir = folder();
    const original = await run(dir);
    await send(original, "random", "base", "m1");
    await original.stop();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    const [here, preview] = [await run(dir), await run(copy)];
    await send(preview, "random", "made in the preview", "a1");
    await send(here, "random", "made in the original", "o1");
    await here.stop();
    await preview.stop();
    const last = (at: string) =>
      rows(at, "")
        .filter((row) => row.id.startsWith("step:"))
        .at(-1)!.id;
    note("message", "last step in preview and original", [last(copy), last(dir)]);
    expect(last(copy)).toBe(last(dir));
  });
});
