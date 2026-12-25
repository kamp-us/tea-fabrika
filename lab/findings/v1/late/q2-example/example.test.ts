/**
 * Late probe q2, example. The first version saves a hold. The changed version opens the folder and only reads
 * the new state `waits`, so it sees the default. Then the first version opens the same folder again.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { open as first } from "../../study/reservations/c2/open.ts";
import { open as changed } from "../../study/reservations/maintainer/c2/open.ts";

it("the first version opens the record again after the changed one only read the new default", async () => {
  const dir = mkdtempSync(join(tmpdir(), "late-q2-"));
  const slot = { room: "oak", hour: 9 };

  const a = await first(dir);
  expect(await a.send("m1", "claim", { ...slot, who: "Ada" })).toEqual({
    ok: { ...slot, who: "Ada" },
  });
  await a.close();

  const b = await changed(dir);
  const waiting = await b.read("waiting", slot);
  const holderNew = await b.read("holder", slot);
  await b.close();
  expect(waiting).toEqual({ ok: [] });
  expect(holderNew).toEqual({ ok: "Ada" });

  let back: string;
  let holder: unknown;
  let canceled: unknown;
  try {
    const c = await first(dir);
    holder = await c.read("holder", slot);
    canceled = await c.send("m2", "cancel", { ...slot, who: "Ada" });
    await c.close();
    back = "opens";
  } catch (error) {
    back = `refused: ${String(error).split("\n")[0]!.slice(0, 200)}`;
  }
  console.log("q2 example", JSON.stringify({ waiting, holderNew, back, holder, canceled }));
  expect(back).toBe("opens");
  expect(holder).toEqual({ ok: "Ada" });
  expect(canceled).toEqual({ ok: slot });
});
