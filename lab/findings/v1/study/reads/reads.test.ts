/** What a caller gets when the code behind an input or a question answers more, or other, than it declares. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { door as c2 } from "../door/c2.ts";
import { door as rival } from "../door/rival.ts";
import { C2, C2Live, rival as machine } from "./programs.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "reads-"));
const told = (work: Promise<unknown>) =>
  work.then(
    (value) => String(JSON.stringify(value)).slice(0, 200),
    (error) => `threw ${String(error).slice(0, 120)}`,
  );

describe("an answer that does not fit what is declared", () => {
  it("record what each API tells the caller", async () => {
    const seen: Record<string, Record<string, string>> = {};
    for (const [name, open] of [
      ["candidate 2", c2(C2, C2Live)],
      ["the rival", rival(machine)],
    ] as const) {
      const app = await open(fresh());
      seen[name] = {
        "input, an extra field": await told(app.send("m1", "put", { wrong: false })),
        "the same message again": await told(app.send("m1", "put", { wrong: false })),
        "question, an extra field": await told(app.read("peek", { wrong: false })),
        "question, a wrong type": await told(app.read("peek", { wrong: true })),
        "input, a wrong type": await told(app.send("m2", "put", { wrong: true })),
        "question after that": await told(app.read("peek", { wrong: false })),
        "the next input": await told(app.send("m3", "put", { wrong: false })),
      };
      await told(app.close());
    }
    writeFileSync(join(import.meta.dirname, "seen.json"), `${JSON.stringify(seen, null, 1)}\n`);
    for (const name of ["candidate 2", "the rival"]) {
      const one = seen[name]!;
      // An input's answer is saved by its schema: the extra field is cut, also when the message comes again.
      expect(one["input, an extra field"]).toBe('{"ok":{"a":1}}');
      expect(one["the same message again"]).toBe('{"ok":{"a":1}}');
      // A question's answer is handed over as the code made it: the extra field and the wrong type both get out.
      expect(one["question, an extra field"]).toBe('{"ok":{"a":1,"secret":"s"}}');
      expect(one["question, a wrong type"]).toBe('{"ok":{"a":"one","secret":"s"}}');
      // An input's answer of the wrong type is refused by name, its write is not kept, and the program goes on.
      expect(one["input, a wrong type"]).toMatch(/"tag":"Unanswerable"/);
      expect(one["the next input"]).toBe('{"ok":{"a":2}}');
    }
  });
});
