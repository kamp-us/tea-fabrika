/** The mend: a question's answer and failure through their declared schemas. The control is the wiring without it. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { door } from "../door/c2.ts";
import { mended, plain } from "./mended.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "reads-"));

describe("a question's answer through its schema", () => {
  it("control, the wiring without the mend: the extra field, the wrong type and the undeclared failure get out", async () => {
    const app = await door(plain.P, plain.Live)(fresh());
    expect(await app.read("peek", { wrong: false })).toEqual({ ok: { a: 1, secret: "s" } });
    expect(await app.read("peek", { wrong: true })).toEqual({ ok: { a: "one", secret: "s" } });
    expect(await app.read("find", { id: 2 })).toEqual({
      failed: { tag: "Missing", data: { id: 2 } },
    });
    await app.close();
  });

  it("with the mend: the extra field is cut, the declared failure comes through, the rest is refused", async () => {
    const app = await door(mended.P, mended.Live)(fresh());
    expect(await app.read("peek", { wrong: false })).toEqual({ ok: { a: 1 } });
    expect(await app.read("find", { id: 1 })).toEqual({ ok: { a: 1 } });
    expect(await app.read("find", { id: 2 })).toEqual({
      failed: { tag: "Missing", data: { id: 2 } },
    });
    // A wrong type and an undeclared failure are defects: the door says `Refused`.
    expect(await app.read("peek", { wrong: true })).toEqual({ failed: { tag: "Refused" } });
    expect(await app.read("undeclared", {})).toEqual({ failed: { tag: "Refused" } });
    // The program goes on, also after a reopen.
    await app.reopen();
    expect(await app.read("peek", { wrong: false })).toEqual({ ok: { a: 1 } });
    await app.close();
  });

  it("what the mend costs on a large answer", async () => {
    const times: Record<string, Record<string, number>> = {};
    for (const n of [100, 10_000]) {
      for (const [name, one] of [
        ["plain", plain],
        ["mended", mended],
      ] as const) {
        const app = await door(one.P, one.Live)(fresh());
        await app.send("m", "put", { n });
        const rounds = 30;
        await app.read("all", {});
        const start = performance.now();
        for (let i = 0; i < rounds; i++) await app.read("all", {});
        (times[name] ??= {})[String(n)] = Number(((performance.now() - start) / rounds).toFixed(3));
        await app.close();
      }
    }
    writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(times, null, 1)}\n`);
    expect(times.mended!["10000"]).toBeGreaterThan(0);
  });
});
