/** Counter probe for question 2: the smallest use of the new version after which the first version will not open. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import type { App } from "../../study/port.ts";
import { open as before } from "../../study/reservations/c2/open.ts";
import { open as after } from "../../study/reservations/maintainer/c2/open.ts";

const oak = { room: "oak", hour: 9 };
const tries: Record<string, (app: App) => Promise<unknown>> = {
  "A read waiting only": (app) => app.read("waiting", oak),
  "A2 claim only (never touches the new state)": (app) =>
    app.send("m1", "claim", { ...oak, who: "Ada" }),
  "B cancel, nobody waits (reads the default, writes holds)": async (app) => {
    await app.send("m1", "claim", { ...oak, who: "Ada" });
    return app.send("m2", "cancel", { ...oak, who: "Ada" });
  },
  "C wait on a free slot (fails before the read)": (app) =>
    app.send("m1", "wait", { ...oak, who: "Ben" }),
  "D read waiting, then killed and opened again": async (app) => {
    await app.read("waiting", oak);
    await app.reopen();
    return app.read("waiting", oak);
  },
  "E wait then cancel: the line is empty again, same as the default": async (app) => {
    await app.send("m1", "claim", { ...oak, who: "Ada" });
    await app.send("m2", "wait", { ...oak, who: "Ben" });
    await app.send("m3", "cancel", { ...oak, who: "Ada" });
    return app.read("waiting", oak);
  },
};

it("which uses of the new version stop the first version from opening", async () => {
  const seen: Record<string, string> = {};
  for (const [name, use] of Object.entries(tries)) {
    const dir = mkdtempSync(join(tmpdir(), "q2-counter-"));
    const app = await after(dir);
    const last = JSON.stringify(await use(app));
    await app.close();
    try {
      const old = await before(dir);
      const holder = await old.read("holder", oak);
      await old.close();
      seen[name] = `new said ${last}; first version opens, holder ${JSON.stringify(holder)}`;
    } catch (error) {
      seen[name] = `new said ${last}; refused: ${String(error).split("\n")[0]!.slice(0, 200)}`;
    }
  }
  console.log(JSON.stringify(seen, null, 1));
  // The wanted behavior, held for every try that never wrote a value other than the default.
  for (const one of Object.values(seen)) expect(one).toMatch(/first version opens/);
});
