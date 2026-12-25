/** The study's hidden checks and the client's script, run against the build that listens. */
import { describe, expect, it } from "vitest";

import { play } from "../../study/notes/client/run.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { folder } from "../../test/kit.ts";
import { open as c2 } from "./open.ts";
import { open as rival } from "./rival/open.ts";

startChecks("the build that listens, candidate 2", c2);
startChecks("the build that listens, the rival", rival);

describe("the client's script", () => {
  for (const [name, open] of [
    ["candidate 2", c2],
    ["the rival", rival],
  ] as const)
    it(`${name}: every move of the client's script`, async () => {
      const outcome = await play(open);
      const first = outcome.first;
      const step =
        typeof first === "number"
          ? outcome.steps.find((one: any) => (one.n ?? one.at) === first)
          : first;
      expect(step ?? null).toBe(null);
    });

  for (const [name, open] of [
    ["candidate 2", c2],
    ["the rival", rival],
  ] as const)
    it(`${name}: an edit is heard, and a resend after it gives the first reply`, async () => {
      const app = await open(folder());
      await app.send("s1", "save", { text: "fix a.ts" });
      await app.send("c1", "connect", {});
      const first = await app.send("m1", "changed", { path: "a.ts" });
      expect(first).toEqual({ ok: { path: "a.ts", notes: [1] } });
      await app.send("e1", "edit", { id: 1, text: "fix b.ts" });
      expect(await app.send("m1", "changed", { path: "a.ts" })).toEqual(first);
      expect(await app.send("m2", "changed", { path: "a.ts" })).toEqual({
        ok: { path: "a.ts", notes: [] },
      });
      await app.reopen();
      expect(await app.send("m1", "changed", { path: "a.ts" })).toEqual(first);
      expect(await app.send("m3", "changed", { path: "b.ts" })).toEqual({
        ok: { path: "b.ts", notes: [1] },
      });
      await app.close();
    });
});
