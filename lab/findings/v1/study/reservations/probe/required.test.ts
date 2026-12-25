/**
 * The maintainer's untested assumption on the rival: does a plain required new key open a record saved before the
 * change? The control is the maintainer's own version, where the key is optional.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { playAcross } from "../client/run.ts";
import { open as optional } from "../maintainer/rival/open.ts";
import { open as before } from "../rival/open.ts";
import { open as required } from "./open.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "probe-"));

describe("a new key in the rival's one model, on a record saved before the change", () => {
  it("control: the optional key opens the old record and the client plays on", async () => {
    for (const n of [1, 5, 20]) expect((await playAcross(before, optional, n)).first).toBe(null);
  });

  it("a required key on a new record works", async () => {
    expect((await playAcross(required, required, 0)).first).toBe(null);
  });

  it("a required key on an old record: what the first read and the first message say", async () => {
    const dir = fresh();
    const old = await before(dir);
    expect(await old.send("m1", "claim", { room: "a", hour: 9, who: "ada" })).toEqual({
      ok: expect.anything(),
    });
    await old.close();
    const outcome: Record<string, unknown> = {};
    try {
      const next = await required(dir);
      outcome.opened = true;
      outcome.read = await next
        .read("holder", { room: "a", hour: 9 })
        .catch((error) => `threw ${String(error)}`);
      outcome.send = await next
        .send("m2", "claim", { room: "b", hour: 9, who: "ben" })
        .catch((error) => `threw ${String(error)}`);
      outcome.resend = await next
        .send("m1", "claim", { room: "a", hour: 9, who: "ada" })
        .catch((error) => `threw ${String(error)}`);
      await next.close().catch(() => undefined);
    } catch (error) {
      outcome.opened = `threw ${String(error).slice(0, 200)}`;
    }
    // The open is refused before any step, by name, and the message says how to mend it.
    expect(Object.keys(outcome)).toEqual(["opened"]);
    expect(outcome.opened).toMatch(/NotOpened/);
    expect(outcome.opened).toMatch(/Missing key at \["waits"\]/);
    expect(outcome.opened).toMatch(/withDecodingDefault/);
  });
});
