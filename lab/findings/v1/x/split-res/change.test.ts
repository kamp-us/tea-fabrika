/**
 * The change "order of holds" on both APIs: the unchanged client across the switch, then the new behavior.
 * `before` is the author's first build, `after` is the changed copy in this folder.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { Open } from "../../study/port.ts";
import { open as c2Before } from "../../study/reservations/c2/open.ts";
import { playAcross } from "../../study/reservations/client/run.ts";
import { script } from "../../study/reservations/client/script.ts";
import { open as rivalBefore } from "../../study/reservations/rival/open.ts";
import { open as c2Second } from "./c2-2/open.ts";
import { open as c2After } from "./c2/open.ts";
import { open as rivalSecond } from "./rival-2/open.ts";
import { open as rivalAfter } from "./rival/open.ts";

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), "split-res-"));
const claim = (room: string, hour: number, who: string) => ({ room, hour, who });

for (const [name, before, after] of [
  ["the rival", rivalBefore, rivalAfter],
  ["candidate 2", c2Before, c2After],
  // The second change, holds saved by room: from the first build, and from the first change.
  ["second change from the first build, the rival", rivalBefore, rivalSecond],
  ["second change from the first change, the rival", rivalAfter, rivalSecond],
  ["second change from the first build, candidate 2", c2Before, c2Second],
  ["second change from the first change, candidate 2", c2After, c2Second],
] as ReadonlyArray<readonly [string, Open, Open]>)
  describe(`order of holds, ${name}`, () => {
    it("control: the unchanged client plays on the first build alone", async () => {
      expect((await playAcross(before, before, -1)).first).toBeNull();
    });

    it("the unchanged client plays when the program changes at every move", async () => {
      for (let n = 0; n <= script.length; n++) {
        const out = await playAcross(before, after, n);
        expect(out.first, `at ${n}`).toBeNull();
      }
    });

    it("a new folder: numbers rise and are never used twice", async () => {
      const app = await after(fresh());
      await app.send("a", "claim", claim("oak", 9, "ada"));
      await app.send("b", "claim", claim("oak", 8, "bo"));
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 9, who: "ada", seq: 1 },
      });
      expect(await app.read("oldest", { room: "elm" })).toEqual({ ok: null });
      // The newest hold goes, and its number is not given again.
      await app.send("c", "cancel", claim("oak", 8, "bo"));
      await app.send("d", "cancel", claim("oak", 9, "ada"));
      await app.send("e", "claim", claim("oak", 10, "bo"));
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 10, who: "bo", seq: 3 },
      });
      await app.close();
    });

    it("an old folder: old holds keep their place as number, also after one of them is canceled", async () => {
      const dir = fresh();
      const old = await before(dir);
      await old.send("a", "claim", claim("oak", 9, "ada"));
      await old.send("b", "claim", claim("oak", 8, "bo"));
      await old.send("c", "claim", claim("oak", 12, "ada"));
      await old.close();
      const app = await after(dir);
      // Asked before any step of the new code.
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 9, who: "ada", seq: 1 },
      });
      // The smallest input that breaks a number made from the place in the list: cancel the first old hold.
      await app.send("d", "cancel", claim("oak", 9, "ada"));
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 8, who: "bo", seq: 2 },
      });
      await app.reopen();
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 8, who: "bo", seq: 2 },
      });
      await app.send("e", "cancel", claim("oak", 8, "bo"));
      await app.send("f", "cancel", claim("oak", 12, "ada"));
      await app.send("g", "claim", claim("oak", 10, "bo"));
      expect(await app.read("oldest", { room: "oak" })).toEqual({
        ok: { hour: 10, who: "bo", seq: 4 },
      });
      await app.close();
    });

    it("the same claim sent again, also after a reopen, takes no new number", async () => {
      const dir = fresh();
      const old = await before(dir);
      await old.send("a", "claim", claim("oak", 9, "ada"));
      await old.close();
      const app = await after(dir);
      const first = await app.send("b", "claim", claim("elm", 9, "bo"));
      await app.reopen();
      expect(await app.send("b", "claim", claim("elm", 9, "bo"))).toEqual(first);
      expect(await app.send("a", "claim", claim("oak", 9, "ada"))).toEqual({
        ok: claim("oak", 9, "ada"),
      });
      await app.send("c", "claim", claim("elm", 10, "bo"));
      await app.send("d", "cancel", claim("elm", 9, "bo"));
      expect(await app.read("oldest", { room: "elm" })).toEqual({
        ok: { hour: 10, who: "bo", seq: 3 },
      });
      expect((await app.events()).filter((one) => one.tag === "claimed")).toHaveLength(3);
      await app.close();
    });
  });
