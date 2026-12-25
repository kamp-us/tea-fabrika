/** The attack on the undo library. A break is asserted as seen, so a mend turns that test red. */
import { describe, expect, it } from "vitest";

import { folder, open, said } from "../test/kit.ts";
import { bareLayer, Pad, PadBare, padLayer } from "./Pad.ts";

type Options = Parameters<typeof padLayer>[0];
const pad = (dir: string, options: Options = {}, more: Parameters<typeof padLayer>[1] = {}) =>
  open(dir, { program: Pad }, padLayer(options, more));
const last = (dir: string) => {
  const event = said(dir).at(-1);
  if (event === undefined) return "nothing said";
  return `${Object.keys(event)[0]} ${JSON.stringify(Object.values(event)[0])}`;
};

describe("control", () => {
  it("write, write, undo, redo, and a held button", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("write", { text: "a" });
    await p.ask("write", { text: "b" });
    await p.ask("undo");
    expect((await p.read("all")).text).toBe("a");
    await p.ask("redo");
    expect((await p.read("all")).text).toBe("b");
    const held = await p.read("nextUndo");
    expect(await p.ask("undoThe", { edit: held.edit })).toBe("undone");
    expect(await p.ask("undoThe", { edit: held.edit })).toBe("changed");
    await p.kill();
  });
});

describe("1. asks: block", () => {
  it("BROKE: the button says `Blocked asked`, and the plain undo takes the edit back while its ask goes on", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("write", { text: "a" });
    await p.ask("send", { text: "sent" });
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", reason: "asked" });
    await p.ask("undo");
    expect(last(dir)).toBe('undone {"of":"send"}');
    expect((await p.read("all")).text).toBe("a");
    await p.kill();
  });
});

describe("2 to 4. keep", () => {
  it("BROKE: keep 0 keeps every edit", async () => {
    const p = await pad(folder(), { keep: 0 });
    for (const text of ["a", "b", "c"]) await p.ask("write", { text });
    expect(await p.read("size")).toEqual({ done: 3, undone: 0 });
    await p.kill();
  });
  it("control: keep 1 keeps one", async () => {
    const p = await pad(folder(), { keep: 1 });
    for (const text of ["a", "b", "c"]) await p.ask("write", { text });
    expect(await p.read("size")).toEqual({ done: 1, undone: 0 });
    await p.kill();
  });
  it("BROKE: keep 1, and a redo makes the history hold two", async () => {
    const p = await pad(folder(), { keep: 1 });
    await p.ask("name", { text: "t" });
    await p.ask("undo");
    await p.ask("write", { text: "a" });
    await p.ask("redo");
    expect(await p.read("size")).toEqual({ done: 2, undone: 0 });
    await p.kill();
  });
  it("BROKE: keep 1, and the undone list holds three", async () => {
    const p = await pad(folder(), { keep: 1 });
    for (const tag of ["write", "name", "body"]) {
      await p.ask(tag, { text: "x" });
      await p.ask("undo");
    }
    expect(await p.read("size")).toEqual({ done: 0, undone: 3 });
    await p.kill();
  });
});

describe("5. fields and marks", () => {
  it("control: with no step to another field, the body goes back", async () => {
    const dir = folder();
    const p = await pad(dir, { fields: { doc: ["/body"] } });
    await p.ask("body", { text: "a" });
    await p.ask("undo");
    expect(last(dir)).toBe('undone {"of":"body"}');
    await p.kill();
  });
  it("BROKE: one step to a field that does not go back, and undo says `away` and lets the history go", async () => {
    const dir = folder();
    const p = await pad(dir, { fields: { doc: ["/body"] } });
    await p.ask("write", { text: "t" });
    await p.ask("body", { text: "a" });
    await p.ask("see");
    await p.ask("undo");
    expect(last(dir)).toBe('cannotUndo {"of":"body","state":"doc","reason":"away"}');
    expect(await p.read("size")).toEqual({ done: 0, undone: 0 });
    await p.kill();
  });
});

describe("6. the mark is short", () => {
  const run = async (away: string) => {
    const dir = folder();
    let p = await pad(dir);
    await p.ask("write", { text: "first" });
    await p.ask("write", { text: "ab" });
    await p.kill();
    const bare = await open(dir, { program: PadBare }, bareLayer);
    await bare.ask("write", { text: away });
    await bare.kill();
    p = await pad(dir);
    await p.ask("undo");
    const out = `${last(dir)} | ${(await p.read("all")).text}`;
    await p.kill();
    return out;
  };
  it("control: a write the library did not see is noticed", async () => {
    expect(await run("zz")).toBe('cannotUndo {"of":"write","state":"text","reason":"away"} | zz');
  });
  it("HELD, by the kernel and not by the mark: `ab` to `bA` has the same mark, the library sees nothing, and the patch is refused", async () => {
    expect(await run("bA")).toBe('cannotUndo {"of":"write","state":"text","reason":"moved"} | bA');
  });
});

describe("7. events", () => {
  it("BROKE: the edit said `wrote b`. Undo puts `a` back and says only `undone`", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("write", { text: "a" });
    await p.ask("write", { text: "b" });
    await p.ask("undo");
    expect(said(dir).map((event) => JSON.stringify(event))).toEqual([
      '{"wrote":{"text":"a"}}',
      '{"wrote":{"text":"b"}}',
      '{"undone":{"of":"write"}}',
    ]);
    await p.kill();
  });
});

describe("8. two libraries over one state", () => {
  it("as seen", async () => {
    const dir = folder();
    const p = await pad(dir, {}, { second: true });
    await p.ask("write", { text: "a" });
    await p.ask("write", { text: "b" });
    await p.ask("undo");
    const seen: Array<string> = [`after A undo: ${(await p.read("all")).text}`];
    seen.push(`B next: ${JSON.stringify(await p.read("nextUndoB"))}`);
    await p.ask("undoB");
    seen.push(`after B undo: ${last(dir)} ${(await p.read("all")).text}`);
    seen.push(`A next: ${JSON.stringify(await p.read("nextUndo"))}`);
    seen.push(`A redo: ${JSON.stringify(await p.read("nextRedo"))}`);
    await p.ask("undo");
    seen.push(`after A undo 2: ${last(dir)} ${(await p.read("all")).text}`);
    await p.ask("undoB");
    seen.push(`after B undo 2: ${last(dir)} ${(await p.read("all")).text}`);
    expect(seen.map((line) => line.replace(/"edit":"[^"]+"/, '"edit":"-"'))).toMatchSnapshot();
    await p.kill();
  });
});

describe("9. the same redo twice", () => {
  it("HELD: the second says `changed`", async () => {
    const p = await pad(folder());
    await p.ask("write", { text: "a" });
    await p.ask("undo");
    const held = await p.read("nextRedo");
    expect(await p.ask("redoThe", { edit: held.edit }, "m1")).toBe("redone");
    expect(await p.ask("redoThe", { edit: held.edit }, "m2")).toBe("changed");
    await p.kill();
  });
});

describe("10. an input writes the history", () => {
  it("as seen: a forged act is taken for an edit", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("name", { text: "real" });
    const how = await p.how("forge");
    const next = await p.tryRead("nextUndo");
    await p.how("undo");
    expect({
      how: how.slice(0, 60),
      next,
      last: last(dir),
      title: (await p.read("all")).title,
    }).toMatchSnapshot();
    await p.kill();
  });
});

describe("11. an edit and an undo in one step", () => {
  it("as seen", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("write", { text: "a" });
    const how = await p.how("writeAndUndo", { text: "b" });
    const seen = {
      how: how.slice(0, 60),
      last: last(dir),
      text: (await p.read("all")).text,
      size: await p.read("size"),
      next: await p.read("nextUndo"),
      redo: await p.read("nextRedo"),
    };
    await p.ask("redo");
    expect({ ...seen, afterRedo: `${last(dir)} ${(await p.read("all")).text}` }).toMatchSnapshot();
    await p.kill();
  });
});

describe("12. a patch that applies cleanly to the wrong place", () => {
  const done = async (p: Awaited<ReturnType<typeof pad>>) =>
    ((await p.read("all")).items as ReadonlyArray<{ id: number; done: boolean }>)
      .map(({ done, id }) => `${id}:${done}`)
      .join(" ");
  it("control: tick item 1, undo by the title's command: item 1 is unticked", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("tick");
    await p.ask("undoTitle");
    expect(`${last(dir)} | ${await done(p)}`).toBe('undone {"of":"tick"} | 1:false 2:true');
    await p.kill();
  });
  it("as seen: tick item 1, the list is turned over, undo by the title's command", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("tick");
    await p.ask("swap");
    await p.ask("undoTitle");
    expect(`${last(dir)} | ${await done(p)}`).toMatchSnapshot();
    await p.kill();
  });
});

describe("13. a state is renamed under a held edit", () => {
  it("as seen", async () => {
    const dir = folder();
    let p = await pad(dir);
    await p.ask("write", { text: "a" });
    await p.ask("write", { text: "b" });
    const held = await p.read("nextUndo");
    await p.kill();
    p = await pad(dir, {}, { renamed: true });
    const next = await p.tryRead("nextUndo");
    const answer = await p.how("undoThe", { edit: held.edit });
    const plain = await p.how("undo");
    expect({
      sameButton: next.edit === held.edit,
      tag: next._tag,
      answer: answer.slice(0, 80),
      plain: plain.slice(0, 40),
      last: last(dir),
      text: (await p.tryRead("all")).text,
      size: await p.tryRead("size"),
    }).toMatchSnapshot();
    await p.kill();
  });
});
