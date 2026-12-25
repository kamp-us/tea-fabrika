/** The three mends, on the moves that broke the library. */
import { describe, expect, it } from "vitest";

import { folder, open, said } from "../test/kit.ts";
import { Pad, padLayer } from "./Pad.ts";
import * as Mended from "./ScopedMended.ts";

type Options = Parameters<typeof padLayer>[0];
const pad = (dir: string, options: Options = {}) =>
  open(dir, { program: Pad }, padLayer(options, { lib: Mended as never }));
const last = (dir: string) => {
  const event = said(dir).at(-1);
  return `${Object.keys(event)[0]} ${JSON.stringify(Object.values(event)[0])}`;
};

describe("the mended copy", () => {
  it("1: the plain undo refuses an edit that asked, as the button does", async () => {
    const dir = folder();
    const p = await pad(dir);
    await p.ask("write", { text: "a" });
    await p.ask("send", { text: "sent" });
    await p.ask("undo");
    expect(last(dir)).toBe('cannotUndo {"of":"send","state":"text","reason":"asked"}');
    expect((await p.read("all")).text).toBe("sent");
    await p.kill();
  });
  it("2: a step to a field that does not go back leaves the history whole", async () => {
    const dir = folder();
    const p = await pad(dir, { fields: { doc: ["/body"] } });
    await p.ask("write", { text: "t" });
    await p.ask("body", { text: "a" });
    await p.ask("see");
    await p.ask("undo");
    expect(last(dir)).toBe('undone {"of":"body"}');
    expect((await p.read("all")).doc).toEqual({ body: "", seen: 1 });
    expect(await p.read("size")).toEqual({ done: 1, undone: 1 });
    await p.kill();
  });
  it("3: keep 0 keeps nothing, and keep 1 holds one edit in each list", async () => {
    let p = await pad(folder(), { keep: 0 });
    for (const text of ["a", "b", "c"]) await p.ask("write", { text });
    expect(await p.read("size")).toEqual({ done: 0, undone: 0 });
    await p.kill();
    p = await pad(folder(), { keep: 1 });
    await p.ask("name", { text: "t" });
    await p.ask("undo");
    await p.ask("write", { text: "a" });
    await p.ask("redo");
    expect(await p.read("size")).toEqual({ done: 1, undone: 0 });
    await p.kill();
    p = await pad(folder(), { keep: 1 });
    for (const tag of ["write", "name", "body"]) {
      await p.ask(tag, { text: "x" });
      await p.ask("undo");
    }
    expect(await p.read("size")).toEqual({ done: 0, undone: 1 });
    await p.kill();
  });
});
