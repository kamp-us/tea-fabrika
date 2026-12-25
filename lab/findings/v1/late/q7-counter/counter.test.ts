/** Counter probe for question 7: which reads for a note that is not there do not answer a typed `NoNote`? */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { Notebook, NotebookLive } from "../../study/notes/maintainer/c2/notebook.ts";
import { open } from "../../study/notes/maintainer/c2/open.ts";
import { open as openProgram } from "../../test/kit.ts";

const dir = () => mkdtempSync(join(tmpdir(), "q7-counter-"));
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 160);

describe("q7 counter", () => {
  it("the host: a missing note, by many ids", async () => {
    const app = await open(dir());
    await app.send("m1", "save", { text: "one note" });
    const seen: Record<string, string> = {};
    const ids: Array<[string, unknown]> = [
      ["99", { id: 99 }],
      ["0", { id: 0 }],
      ["-1", { id: -1 }],
      ["1.5", { id: 1.5 }],
      ["1e21", { id: 1e21 }],
      ["string 2", { id: "2" }],
      ["constructor", { id: "constructor" }],
      ["__proto__", { id: "__proto__" }],
      ["no id", {}],
      ["null id", { id: null }],
      ["no argument", undefined],
    ];
    for (const [name, argument] of ids) seen[name] = show(await app.read("words", argument));
    console.log(JSON.stringify(seen, null, 2));
    await app.close();
    expect(seen["99"]).toBe(show({ failed: { tag: "NoNote", data: {} } }));
    const notNoNote = Object.entries(seen).filter(([, answer]) => !answer.includes('"NoNote"'));
    console.log("not NoNote:", notNoNote.map(([name]) => name).join(", ") || "none");
  });

  it("the program itself: the read answers null, the type is made by the host", async () => {
    const p = await openProgram(dir(), Notebook, NotebookLive);
    const answer = await (p.run((p.p.view as any)("read:words", { id: 99 })) as Promise<unknown>);
    console.log("program read:words {id: 99} ->", show(answer));
    await p.stop();
    expect(answer).toBe(null);
  });
});
