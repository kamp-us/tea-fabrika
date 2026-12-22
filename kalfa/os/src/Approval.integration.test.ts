// B1 (ticket 4199), the main law: the installed `kalfa` on a project computer and a laptop, and a real Chrome that
// trusts the project's own authority. The test calls no check by hand: the command opens the page, the person presses
// its buttons, and both the terminal and the page say what the project decided.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright";

import { authenticator, browser, skipped, visit } from "./Browser.test-support.ts";

// The laptop finds the project computer's name on this machine, as it would on the person's own network.
const lookup = `
import dns from "node:dns";
const real = dns.lookup;
dns.lookup = (host, ...args) => {
  if (!["mini.local", "127.0.0.1"].includes(host)) throw Error("unexpected network");
  return real("127.0.0.1", ...args);
};
`;
const setup = Effect.acquireRelease(
  Effect.promise(async () => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), "approval-")));
    const [mini, a, b, install, bin] = ["mini", "a", "b", "install", "bin"].map((name) =>
      join(temp, name),
    ) as [string, string, string, string, string];
    const children = new Set<ReturnType<typeof spawn>>();
    const env: Record<string, string> = {};
    const run = (home: string, args: string) => {
      const child = spawn(
        process.execPath,
        ["--import", join(install, "lookup.mjs"), join(install, "kalfa"), ...args.split(" ")],
        {
          cwd: home,
          env: { HOME: home, PATH: bin, NODE_COMPILE_CACHE: join(temp, "cache"), ...env },
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      children.add(child);
      const ended = once(child, "close").then(() => children.delete(child));
      const said: string[] = [];
      createInterface({ input: child.stdout }).on("line", (line) => said.push(line));
      let at = 0;
      return {
        said,
        type: (line: string) => child.stdin.write(line + "\n"),
        /** The next line that starts so, and every line before it. */
        until: async (start: string) => {
          const from = at;
          const end = Date.now() + 30_000;
          for (;;) {
            const found = said.findIndex((line, index) => index >= at && line.startsWith(start));
            if (found >= 0) {
              at = found + 1;
              return said.slice(from, at);
            }
            if (!children.has(child) || Date.now() > end)
              throw Error(`${args} did not say "${start}": ${said.join(" | ")}`);
            await setTimeout(20);
          }
        },
        stop: async () => {
          child.stdin.end("stop\n");
          await ended;
        },
      };
    };
    return { temp, mini, a, b, install, bin, children, env, run };
  }),
  ({ temp, children }) =>
    Effect.promise(async () => {
      for (const child of children) child.kill();
      await Promise.all(Array.from(children, (child) => once(child, "close")));
      await rm(temp, { recursive: true, force: true });
    }),
);
const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (!address || typeof address === "string") throw Error("no port");
  return address.port;
};

// Plants: call decide with a yes of the service's own making; leave the page out of the listener; answer the page
// before the project decided.
it.live(
  "B1 scenario (Linux only): a person adds a passkey at the end of setup and approves with it, all through the installed command and a real browser",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const { mini, a, b, install, bin, env, run } = yield* setup;
      const { origin, projectComputer, ca, ...first } = yield* Effect.promise(async () => {
        await Promise.all([mini, a, b, bin].map((path) => mkdir(path, { mode: 0o700 })));
        const builder = spawn(process.execPath, ["src/build-mini.ts", install], {
          cwd: join(import.meta.dirname, ".."),
          stdio: "inherit",
        });
        expect((await once(builder, "close"))[0]).toBe(0);
        await writeFile(join(install, "lookup.mjs"), lookup);
        // The system's opener, as far as the command can tell. It leaves the link for the test's browser.
        await writeFile(join(bin, "xdg-open"), `#!/bin/sh\necho "$1" >> "$HOME/../opened"\n`);
        await chmod(join(bin, "xdg-open"), 0o755);
        const port = await freePort();
        const origin = `https://mini.local:${port}`;
        Object.assign(env, { KALFA_APPROVAL_ADDRESS: origin, KALFA_APPROVAL_GRACE: "1 second" });
        const step = async (home: string, args: string, from: string, ...files: string[]) => {
          for (const file of files) await copyFile(join(from, file), join(home, file));
          const child = run(home, args);
          await child.until('{"state":"saved"');
        };
        await step(mini, "project init mini.local 127.0.0.1 " + port, mini);
        await step(b, "project candidate project.json", mini, "project.json");
        await copyFile(join(mini, "project.json"), join(a, "project.json"));
        await step(a, "project invite project.json candidate.json", b, "candidate.json");
        await step(b, "project accept invitation.json", a, "invitation.json");
        await step(a, "project finish answer.json", b, "answer.json");
        for (const file of ["invitation.json", "answer.json", "members.json"])
          await copyFile(join(a, file), join(mini, file));
        const projectComputer = run(mini, "project serve invitation.json answer.json members.json");
        await projectComputer.until('{"state":"ready"');
        await copyFile(join(mini, "connection.json"), join(a, "connection.json"));
        const { ca } = JSON.parse(await readFile(join(mini, "connection.json"), "utf8")) as {
          ca: string;
        };
        return { origin, projectComputer, laptop: run(a, "up connection.json"), ca };
      });
      let { laptop } = first;
      const opened = Effect.promise(async () => {
        for (;;) {
          const links = await readFile(join(a, "..", "opened"), "utf8").catch(() => "");
          if (links.endsWith("\n")) {
            await rm(join(a, "..", "opened"));
            return links.trim().split("\n");
          }
          await setTimeout(20);
        }
      });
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

      yield* says("setup isn't finished · next: add your passkey with passkey");
      laptop.type("passkey");
      const [add] = yield* opened;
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
        const links = yield* opened;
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
        const alone = run(a, "passkey");
        await alone.until("you already have a passkey for project, added " + date);
        await next.stop();
        // The project computer, and a laptop that never held the person's own key, can't add one.
        const bare = join(b, "..", "bare");
        await mkdir(join(bare, ".kalfa", "personal"), { recursive: true, mode: 0o700 });
        await Promise.all(
          [mini, bare].map((home) =>
            run(home, "passkey").until(
              "this computer can't add a passkey · use the one you set up first",
            ),
          ),
        );
      });
      const db = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), { readOnly: true });
      const count = (stream: string, text: string) =>
        db
          .prepare("SELECT count(*) AS n FROM ledger_entries WHERE stream = ? AND body LIKE ?")
          .get(stream, `%${text}%`)?.["n"];
      expect(count("os/passkey-checks", "")).toBe(1);
      expect(count("identity/membership", '\\"kind\\":\\"passkey\\"')).toBe(1);
      db.close();
    }).pipe(Effect.scoped),
);
