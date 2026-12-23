// The approval service has a caller of its own beside `kalfa passkey check` (ticket 3856): the installed `kalfa` on a
// project computer and a laptop, a start file whose service really dies, and a real Chrome.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright";

import { authenticator, browser, skipped, visit } from "./Browser.test-support.ts";
import { homes } from "./Homes.test-support.ts";

// Plants: leave `restart` out of what the project's page answers; take the line out of the installed command.
it.live(
  "M18 scenario (Linux only): a service that ran out of restarts comes back once a person approves `kalfa program restart` with a passkey, all through the installed command and a real browser",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const { mini, a, temp, env, run, opened, pair, join: joined, port } = yield* homes;
      const project = join(mini, ".kalfa-mini");
      const broken = join(project, "broken");
      const work = () => readFile(join(project, "work"), "utf8").catch(() => "none");
      const { projectComputer, ca } = yield* Effect.promise(async () => {
        await pair("from /packs/sample use tracker\nsummon tracker as tracker\n");
        // One restart of its own, so that it runs out soon.
        const own = join(temp, "settings");
        await mkdir(own);
        await writeFile(join(own, "kalfa.toml"), '[project]\nrestart-after = ["1 second"]\n');
        env["KALFA_HOME"] = own;
        await writeFile(broken, "");
        return joined();
      });
      const laptop = run(a, "up connection.json");
      const chrome = yield* browser({ trusted: [ca], hosts: ["mini.local"] });
      const heading = (page: Page, title: string) =>
        Effect.promise(() => page.getByRole("heading", { name: title, exact: true }).waitFor());
      const press = (page: Page, button: string) =>
        Effect.promise(() => page.getByRole("button", { name: button, exact: true }).click());
      const { page } = yield* visit(chrome, `https://mini.local:${port}`);
      yield* authenticator(page);
      yield* Effect.promise(async () => {
        await laptop.until("setup isn't finished");
        laptop.type("passkey");
        await page.goto((await opened())[0]!);
        await page.getByRole("button", { name: "Add passkey", exact: true }).click();
        laptop.type(await page.locator(".code").innerText());
        await laptop.until("setup finished");
      });

      // Its own restarts come first. Until they ran out there is nothing to approve.
      const asked = "tracker · project";
      yield* Effect.promise(async () => {
        const end = Date.now() + 60_000;
        for (;;) {
          laptop.type("program restart @tracker");
          const said = (await laptop.until("tracker · ")).at(-1)!;
          if (said.startsWith(asked)) break;
          expect(said).toBe("tracker · nothing to restart");
          if (Date.now() > end) throw new Error("the service never ran out of restarts");
          await setTimeout(500);
        }
      });
      const [no] = yield* Effect.promise(opened);
      const refused = yield* visit(chrome, no!);
      yield* heading(refused.page, "Restart tracker once?");
      yield* press(refused.page, "Don't approve");
      yield* Effect.promise(async () => {
        await laptop.until("not approved · you said no");
        // Whatever broke it is mended, and it still waits for a yes.
        await rm(broken);
        await laptop.stop();
      });

      const alone = run(a, "program restart @tracker");
      const [yes] = yield* Effect.promise(opened);
      expect(yield* Effect.promise(() => alone.until("Opening"))).toEqual([
        expect.stringMatching(/^tracker · project · id \S+ · failed pid \S+ · exhausted /u),
        "approve one more attempt with your passkey",
        expect.stringContaining(yes!),
      ]);
      expect(yield* Effect.promise(work)).toBe("none");
      yield* Effect.promise(() => page.goto(yes!));
      yield* heading(page, "Restart tracker once?");
      yield* press(page, "Approve with passkey");
      yield* heading(page, "Approved");
      const [approved] = (yield* Effect.promise(() => alone.until("approved · "))).slice(-1);
      const [, pid] = /^approved · tracker runs again as pid (\S+)$/u.exec(approved!) ?? [];
      yield* Effect.promise(async () => {
        expect(await alone.close()).toBe(0);
        const end = Date.now() + 30_000;
        while ((await work()) === "none" && Date.now() < end) await setTimeout(50);
        expect(await work()).toBe("worked sample/one lint\n");
        const again = run(a, "program restart @tracker");
        await again.until("tracker · nothing to restart");
        expect(await again.close()).toBe(0);
        await projectComputer.stop();
      });
      const db = new DatabaseSync(join(project, "history.db"), { readOnly: true, timeout: 5000 });
      const rows = (stream: string) =>
        db
          .prepare("SELECT body FROM ledger_entries WHERE stream = ?")
          .all(stream)
          .map(({ body }) => String(body));
      expect(rows("os/passkey-checks")).toEqual([]);
      const approvals = rows("os/restarts");
      expect(approvals.map((row) => JSON.parse(row) as unknown)).toMatchObject([
        { next: pid, by: { _tag: "member", human: "a" } },
      ]);
      const started = rows("processes/tracker").filter((row) => row.includes(pid!));
      expect(started.length).toBeGreaterThan(0);
      db.close();
    }).pipe(Effect.scoped),
  180_000,
);
