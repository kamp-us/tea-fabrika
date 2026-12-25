/** Follow-up for question 2: the nearest case to a step that reads `waits` and writes nothing. NOT RUN, see NOTE.md. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { open as before } from "../../study/reservations/c2/open.ts";
import { open as after } from "../../study/reservations/maintainer/c2/open.ts";

const oak = { room: "oak", hour: 9 };

// `wait` by someone already in line reads `waits` and writes nothing, but an earlier `wait` had to write the line.
it("wait twice: the second step reads waits and writes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "follow-q2-"));
  const app = await after(dir);
  await app.send("m1", "claim", { ...oak, who: "Ada" });
  await app.send("m2", "wait", { ...oak, who: "Ben" });
  const again = await app.send("m3", "wait", { ...oak, who: "Ben" });
  await app.close();
  console.log("second wait said", JSON.stringify(again));
  let seen: string;
  try {
    const old = await before(dir);
    await old.close();
    seen = "first version opens";
  } catch (error) {
    seen = `refused: ${String(error).split("\n")[0]!.slice(0, 200)}`;
  }
  console.log(seen);
  // The wanted behavior; a refusal here is expected and comes from the first wait's write, not the second's read.
  expect(seen).toBe("first version opens");
});
