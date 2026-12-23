// A9 (ticket 4199): the installed command on a pretended Mac, with a stand-in for macOS's `security`. Setup names the trust,
// then the passkey, and a kill at any of them leaves nothing that the next run does not know. A9 is three laws, since one
// alone took nearly its whole minute on a slow runner (ticket 4455).
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Effect, type Scope } from "effect";
import type { TestContext } from "vitest";

import { earlier, secretsOf } from "./Authority.test-support.ts";
import { authenticator, browser, skipped, visit } from "./Browser.test-support.ts";
import { homes } from "./Homes.test-support.ts";
import type { Keychain } from "./Keychain.test-support.ts";

const nextTrust = "setup isn't finished · next: let this Mac trust the page with trust";
const nextPasskey = "setup isn't finished · next: add your passkey with passkey";
const trusts = "this Mac trusts project's page";
const stopped = "this Mac no longer trusts project's page · approvals here won't open";
const last = "Type yes to go on. Anything else changes nothing.";

/** The stand-in keychain, as its program keeps it. */
const standIn = (folder: string) => {
  const kept = async () =>
    JSON.parse(await readFile(join(folder, "keychain.json"), "utf8")) as Keychain;
  const calls = async () =>
    (await readFile(join(folder, "calls"), "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { args: string[]; home: string });
  return {
    kept,
    calls,
    /** From now on macOS shows its window and waits for the password. */
    waits: () => writeFile(join(folder, "wait"), ""),
    /** Once the window is open, the person's machine loses kalfa and the window at the same moment. */
    lost: async (kill: () => Promise<void>) => {
      let pid = "";
      while (!pid) {
        await setTimeout(20);
        pid = await readFile(join(folder, "waiting"), "utf8").catch(() => "");
      }
      await kill();
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        // Kalfa took it along.
      }
      await rm(join(folder, "waiting"));
      await rm(join(folder, "wait"));
    },
    changes: async () =>
      (await calls()).filter(({ args }) => /^(?:add|delete|remove)-/u.test(args[0]!)).length,
  };
};

/** The port of the project's page, from its own connection file. */
const homePort = (home: string) =>
  Effect.promise(async () => {
    const { address } = JSON.parse(await readFile(join(home, "connection.json"), "utf8")) as {
      address: string;
    };
    return new URL(address).port;
  });

/** A5: the key is in one file of the project computer and nowhere else. */
const oneKey = async ({ temp, mini, heard }: Effect.Success<typeof homes>) => {
  const authorities = join(mini, ".kalfa-mini", "authorities");
  const [name, ...more] = await readdir(authorities);
  expect(more).toEqual([]);
  const path = join(authorities, name!);
  expect((await stat(authorities)).mode & 0o777).toBe(0o700);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  const { key } = JSON.parse(await readFile(path, "utf8")) as { key: string };
  const secrets = secretsOf(key);
  const files = await readdir(temp, { recursive: true, withFileTypes: true });
  const seen: string[] = [];
  for (const file of files) {
    const at = join(file.parentPath, file.name);
    if (!file.isFile() || at === path || /\/(?:install|cache)\//u.test(at)) continue;
    const text = await readFile(at, "latin1");
    seen.push(at);
    for (const secret of secrets) expect(text.includes(secret), at).toBe(false);
  }
  expect(seen.some((at) => at.endsWith("mini/.kalfa-mini/history.db"))).toBe(true);
  expect(seen.some((at) => at.endsWith("a/connection.json"))).toBe(true);
  for (const secret of secrets) expect(heard.join("\n").includes(secret)).toBe(false);
};

/** A new project and its laptop on a pretended Mac. */
const pretended = Effect.gen(function* () {
  const all = yield* homes;
  all.on.mac = true;
  const { projectComputer, ca } = yield* Effect.promise(async () => {
    await all.pair();
    return all.join();
  });
  /** The laptop's first `kalfa up`, once its person said yes to the trust. The passkey is what is left. */
  const trusting = async () => {
    const laptop = all.run(all.a, "up connection.json");
    await laptop.until(nextTrust);
    laptop.type("trust");
    await laptop.until(last);
    laptop.type("yes");
    await laptop.until(nextPasskey);
    return laptop;
  };
  return { ...all, projectComputer, ca, mac: standIn(all.keychain), trusting };
});
/** One part of A9. Each part pairs again, and ends by looking at every call of `security` and for the key (A5). */
const part =
  <E>(commands: (home: Effect.Success<typeof pretended>) => Effect.Effect<void, E, Scope.Scope>) =>
  (context: TestContext) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const home = yield* pretended;
      yield* commands(home);
      yield* Effect.promise(async () => {
        // The account's own home, and never the test home in $HOME.
        for (const call of await home.mac.calls()) expect(call.home).toBe(userInfo().homedir);
        await oneKey(home);
      });
    }).pipe(Effect.scoped);

// Plants: leave `trusted` out of the prompt; let the other lines come before the question; look for the keychain in
// $HOME; look `security` up on the path; put the key in the published file, a line or a row.
it.live(
  "A9 scenario (Linux only): the installed command on a pretended Mac names the trust, takes any other line as a no, and survives a kill while macOS waits for the password",
  part(({ a, ca, mac, projectComputer, run }) =>
    Effect.promise(async () => {
      let laptop = run(a, "up connection.json");
      expect(await laptop.until("setup isn't finished")).toContain(nextTrust);
      laptop.type("passkey");
      await laptop.until("trust the page first with trust · then add your passkey");
      laptop.type("passkey check");
      await laptop.until(nextTrust);

      // Any other line is a no, also one that would do something of its own.
      laptop.type("trust");
      expect(
        (await laptop.until(last)).slice(-5).map((line) => line.replace(/\d+ \w+ \d+/u, "DAY")),
      ).toEqual([
        "Trust project's page on this Mac?",
        "Your browser will open https://mini.local without a warning. It covers that name only, for you only.",
        "It lasts until DAY.",
        "Your Mac asks for your password. Undo it any time with kalfa trust stop.",
        last,
      ]);
      laptop.type("offline");
      await laptop.until("nothing changed");
      laptop.type("sync");
      await laptop.until('{"state":"synced"}');
      expect(laptop.said.join()).not.toContain("offline");
      expect(await mac.changes()).toBe(0);

      // Killed while the password window is open: the certificate is saved, and nothing trusts it.
      await mac.waits();
      laptop.type("trust");
      await laptop.until(last);
      laptop.type("yes");
      await mac.lost(laptop.kill);
      expect(await mac.kept()).toEqual({ certificates: [ca], settings: {} });
      laptop = run(a, "up");
      expect(await laptop.until("setup isn't finished")).toContain(nextTrust);
      laptop.type("trust stop");
      await laptop.until(stopped);
      expect(await mac.kept()).toEqual({ certificates: [], settings: {} });

      // Killed while a stop waits: the next start says that it is still trusted.
      laptop.type("trust");
      await laptop.until(last);
      laptop.type("yes");
      await laptop.until(trusts);
      await laptop.until(nextPasskey);
      await mac.waits();
      laptop.type("trust stop");
      await mac.lost(laptop.kill);
      laptop = run(a, "up");
      await laptop.until("still trusted · run kalfa trust stop again");
      await laptop.until(nextPasskey);
      laptop.type("trust stop");
      await laptop.until(stopped);
      expect(await mac.kept()).toEqual({ certificates: [], settings: {} });
      laptop.type("trust");
      await laptop.until(last);
      laptop.type("yes");
      await laptop.until(nextPasskey);
      await laptop.stop();
      await projectComputer.stop();
    }),
  ),
);

// Plants: leave `trusted` out of the prompt; let the other lines come before the question; put the key in the published
// file, a line or a row.
it.live(
  "A9 scenario (Linux only): the installed command on a pretended Mac names the trust, then the passkey, and finishes setup only with both",
  part(
    Effect.fnUntraced(function* ({ mini, ca, opened, projectComputer, trusting }) {
      const promise = Effect.promise;
      const chrome = yield* browser({ trusted: [ca], hosts: ["mini.local"] });
      const laptop = yield* promise(trusting);
      const { page } = yield* visit(chrome, `https://mini.local:${yield* homePort(mini)}`);
      yield* authenticator(page);
      laptop.type("passkey");
      const [add] = yield* promise(opened);
      yield* promise(() => page.goto(add!));
      yield* promise(() => page.getByRole("button", { name: "Add passkey", exact: true }).click());
      const code = yield* promise(() => page.locator(".code").innerText());
      yield* promise(async () => {
        // The question about trust comes before the page's code, whatever is typed.
        laptop.type("trust stop");
        await laptop.until(stopped);
        laptop.type("trust");
        await laptop.until(last);
        laptop.type(code);
        await laptop.until("nothing changed");
        expect(laptop.said.join()).not.toContain("passkey added");
        // The passkey alone is not all of setup either.
        laptop.type(code);
        await laptop.until("passkey added for a on ");
        await laptop.until(nextTrust);
        expect(laptop.said).not.toContain("setup finished");
        laptop.type("trust");
        await laptop.until(last);
        laptop.type("yes");
        await laptop.until("setup finished");
        await laptop.stop();
        await projectComputer.stop();
      });
    }),
  ),
);

// Plants: look for the keychain in $HOME; look `security` up on the path; put the key in the published file, a line or
// a row.
it.live(
  "A9 scenario (Linux only): the installed command on a pretended Mac takes trust and trust stop each by itself with the project away, and refuses both in a home with nothing to trust",
  part(({ mini, a, b, ca, mac, projectComputer, run, trusting }) =>
    Effect.promise(async () => {
      await (await trusting()).stop();
      // By itself, and with the project away.
      await projectComputer.stop();
      const alone = async (args: string, typed: string | undefined, line: string) => {
        const command = run(a, args);
        if (typed !== undefined) command.type(typed);
        await command.until(line);
        expect(await command.close(), args).toBe(0);
        return command.said;
      };
      expect(await alone("trust", undefined, "this Mac already trusts")).toHaveLength(1);
      await alone("trust stop", undefined, stopped);
      await alone("trust stop", undefined, "nothing changed");
      const asked = run(a, "trust");
      await asked.until(last);
      expect(await asked.close()).toBe(0);
      expect(asked.said.slice(5)).toEqual(["nothing changed"]);
      await alone("trust", "no", "nothing changed");
      expect(await mac.kept()).toEqual({ certificates: [], settings: {} });
      expect((await alone("trust", "yes", trusts)).slice(5)).toEqual([trusts]);
      expect((await mac.kept()).certificates).toEqual([ca]);

      const bare = join(b, "..", "bare");
      await mkdir(join(bare, ".kalfa", "personal"), { recursive: true, mode: 0o700 });
      const before = (await mac.calls()).length;
      for (const home of [mini, bare])
        for (const args of ["trust", "trust stop"]) {
          const refused = run(home, args);
          await refused.until("nothing to trust here · run it on the laptop you set up first");
          expect(await refused.close()).toBe(1);
        }
      expect((await mac.calls()).length).toBe(before);
    }),
  ),
);

// Plants: say nothing at the start; offer the trust of an authority with no limit.
it.live(
  "A4 scenario: the installed command says once that an old home has no approval page, and its laptop is never asked to trust it",
  () =>
    homes.pipe(
      Effect.flatMap(({ mini, a, keychain, on, run, pair, join: joined }) =>
        Effect.promise(async () => {
          on.mac = true;
          await pair();
          // What the first start of an earlier kalfa left: its authority, before the first row.
          const db = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), {
            readOnly: true,
            timeout: 5000,
          });
          const row = db
            .prepare("SELECT body FROM ledger_entries WHERE stream = 'computer'")
            .get()?.["body"];
          db.close();
          const { root, computer } = JSON.parse(String(row)) as {
            root: string;
            computer: { project: string };
          };
          const { project } = computer;
          const folder = join(mini, ".kalfa-mini", "authorities");
          await mkdir(folder, { recursive: true, mode: 0o700 });
          await writeFile(
            join(folder, root + "-1.json"),
            JSON.stringify({ root, project, ...(await earlier(project)) }),
            { mode: 0o600 },
          );
          const line = "this home has no approval page · set up again in a new, empty home";
          const { projectComputer } = await joined();
          await projectComputer.until(line);
          const laptop = run(a, "up connection.json");
          await laptop.until('{"state":"ready"');
          laptop.type("sync");
          await laptop.until('{"state":"synced"}');
          laptop.type("trust");
          await laptop.until(line);
          laptop.type("yes");
          await laptop.until('{"state":"refused"}');
          expect(await standIn(keychain).changes()).toBe(0);
          await laptop.stop();
          await projectComputer.stop();
          const again = run(mini, "project serve");
          await again.until(line);
          await again.stop();
          for (const { said } of [projectComputer, again])
            expect(said.filter((one) => one === line)).toHaveLength(1);
        }),
      ),
      Effect.scoped,
    ),
);
