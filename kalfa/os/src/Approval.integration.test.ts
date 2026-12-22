// B1 (ticket 4199), the main law: the installed `kalfa` on a project computer and a laptop, and a real Chrome that
// trusts the project's own authority. The test calls no check by hand: the command opens the page, the person presses
// its buttons, and both the terminal and the page say what the project decided.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright";

import { authenticator, browser, skipped, visit } from "./Browser.test-support.ts";
import { homes } from "./Homes.test-support.ts";

// Plants: call decide with a yes of the service's own making; leave the page out of the listener; answer the page
// before the project decided.
it.live(
  "B1 scenario (Linux only): a person adds a passkey at the end of setup and approves with it, all through the installed command and a real browser",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const { mini, a, b, env, run, opened, pair, join: joined, port } = yield* homes;
      const origin = `https://mini.local:${port}`;
      Object.assign(env, { KALFA_APPROVAL_GRACE: "1 second" });
      const { projectComputer, ca } = yield* Effect.promise(async () => {
        await pair();
        return joined();
      });
      let laptop = run(a, "up connection.json");
      const heading = (page: Page, title: string) =>
        Effect.promise(() => page.getByRole("heading", { name: title, exact: true }).waitFor());
      const press = (page: Page, button: string) =>
        Effect.promise(() => page.getByRole("button", { name: button, exact: true }).click());
      const says = (start: string) => Effect.promise(() => laptop.until(start));

      const [stranger, chrome] = yield* Effect.all(
        [
          browser({ trusted: [], hosts: ["mini.local"] }),
          browser({ trusted: [ca], hosts: ["mini.local"] }),
        ],
        { concurrency: "unbounded" },
      );
      expect(yield* visit(stranger, origin)).toMatchObject({ error: "ERR_CERT_AUTHORITY_INVALID" });
      const { page } = yield* visit(chrome, origin);
      yield* heading(page, "Nothing to approve here");
      yield* authenticator(page);

      // Nobody sets an address: the project's page is at the name and port it listens on.
      expect(
        (yield* says("setup isn't finished · next: add your passkey with passkey")).at(-2),
      ).toBe("kalfa can't tell if this browser trusts the page · if it warns, stop there");
      laptop.type("passkey");
      const [add] = yield* Effect.promise(opened);
      expect(yield* says("Opening")).toEqual([
        `Opening ${add} · add your passkey, then type the code it shows:`,
      ]);
      yield* Effect.promise(() => page.goto(add!));
      yield* heading(page, "Add a passkey for project");
      expect(page.url()).toBe(origin + "/approve");
      yield* press(page, "Add passkey");
      yield* heading(page, "Type this code in your terminal");
      const code = yield* Effect.promise(() => page.locator(".code").innerText());
      expect(laptop.said.join()).not.toContain(code);
      // Another command of one word is no code.
      laptop.type("computers");
      yield* says('{"state":"computers"');
      laptop.type(code);
      const added = yield* says("setup finished");
      expect(added[0]).toMatch(/^passkey added for a on \d+ \w+ \d{4} at \d\d:\d\d$/u);
      const date = added[0]!.replace("passkey added for a on ", "");

      const check = Effect.fnUntraced(function* () {
        laptop.type("passkey check");
        const links = yield* Effect.promise(opened);
        const lines = yield* says("It uses your passkey, added " + date);
        expect(links).toHaveLength(1);
        expect(lines[0]).toBe("project · check your passkey");
        const [, code] = /shows (\S+)$/u.exec(lines[1]!) ?? [];
        return { link: links[0]!, code: code! };
      });
      const yes = yield* check();
      // The same tab, as a browser may choose to do.
      yield* Effect.promise(() => page.goto(yes.link));
      yield* heading(page, "Check your passkey?");
      expect(yield* Effect.promise(() => page.locator(".code").innerText())).toBe(yes.code);
      expect(yield* Effect.promise(() => page.locator("main").innerText())).toContain(
        `Your passkey was added on ${date}.`,
      );
      yield* press(page, "Approve with passkey");
      yield* heading(page, "Approved");
      yield* says("approved · your passkey works");

      const no = yield* check();
      const second = yield* visit(chrome, no.link);
      yield* press(second.page, "Don't approve");
      yield* heading(second.page, "Not approved");
      yield* says("not approved · you said no");
      const again = yield* visit(chrome, no.link);
      yield* heading(again.page, "This link was already opened");

      const close = yield* check();
      const third = yield* visit(chrome, close.link);
      yield* heading(third.page, "Check your passkey?");
      // A reload is no close.
      yield* Effect.promise(() => third.page.reload());
      yield* heading(third.page, "Check your passkey?");
      yield* Effect.promise(() => third.page.close());
      yield* says("not approved · the page was closed");

      yield* Effect.promise(async () => {
        await laptop.stop();
        await projectComputer.stop();
      });
      expect(laptop.said.at(-1)).toBe('{"state":"stopped"}');

      // Another day, with a shorter wait: setup is asked again and is still finished, and nobody answers.
      env["KALFA_APPROVAL_WAIT"] = "3 seconds";
      const next = run(mini, "project serve");
      yield* Effect.promise(() => next.until('{"state":"ready"'));
      laptop = run(a, "up");
      yield* says("setup finished");
      const late = yield* check();
      const fourth = yield* visit(chrome, late.link);
      yield* heading(fourth.page, "Not approved");
      expect(yield* Effect.promise(() => fourth.page.locator("main").innerText())).toContain(
        "Nobody answered in 3 seconds. You can close this page.",
      );
      yield* says("not approved · nobody answered in 3 seconds");
      yield* Effect.promise(async () => {
        await laptop.stop();
        // On its own, the same command gives the same answer.
        // Each command holds its home's history until it exits, and that is a moment after its last line.
        const ends = async (home: string, args: string, line: string) => {
          const alone = run(home, args);
          await alone.until(line);
          await alone.close();
        };
        await ends(a, "passkey", "you already have a passkey for project, added " + date);
        for (const args of ["trust", "trust stop"])
          await ends(a, args, "kalfa can change this only on a Mac · nothing changed");
        await next.stop();
        // The project computer, and a laptop that never held the person's own key, can't add one.
        const bare = join(b, "..", "bare");
        await mkdir(join(bare, ".kalfa", "personal"), { recursive: true, mode: 0o700 });
        await Promise.all(
          [mini, bare].map((home) =>
            ends(
              home,
              "passkey",
              "this computer can't add a passkey · use the one you set up first",
            ),
          ),
        );
      });
      const db = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), {
        readOnly: true,
        timeout: 5000,
      });
      const count = (stream: string, text: string) =>
        db
          .prepare("SELECT count(*) AS n FROM ledger_entries WHERE stream = ? AND body LIKE ?")
          .get(stream, `%${text}%`)?.["n"];
      expect(count("os/passkey-checks", "")).toBe(1);
      expect(count("identity/membership", '\\"kind\\":\\"passkey\\"')).toBe(1);
      db.close();
    }).pipe(Effect.scoped),
);
