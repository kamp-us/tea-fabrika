// The installed `kalfa` in homes of the test's own: a project computer, two laptops, and what stands beside the command.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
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
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";

import { expect } from "@effect/vitest";
import { Effect } from "effect";

import { freePort } from "./Browser.test-support.ts";
import { configure } from "./ProjectLines.ts";

// The laptop finds the project computer's name on this machine, as it would on the person's own network.
const lookup = `
import dns from "node:dns";
const real = dns.lookup;
dns.lookup = (host, ...args) => {
  if (!["mini.local", "127.0.0.1"].includes(host)) throw Error("unexpected network");
  return real("127.0.0.1", ...args);
};
`;
// A command that finds itself on a Mac. Its `security` is the stand-in, and any other way to start one fails. The secrets
// store also asks a Mac's `ls` for a folder's extra access list. This machine has no such list to show, so it leaves out
// that one letter.
const mac = (standIn: string) => `
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
Object.defineProperty(process, "platform", { value: "darwin" });
const { execFile, spawn } = cp;
const listed = promisify(execFile);
cp.execFile = (file, args, options, done) =>
  file === "/usr/bin/security"
    ? execFile(process.execPath, [${JSON.stringify(standIn)}, ...args], {
        ...options,
        env: { ...options.env, KEYCHAIN: process.env.KEYCHAIN },
      }, done)
    : execFile(file, args, options, done);
cp.execFile[promisify.custom] = (file, args, options) =>
  listed(file, file === "/bin/ls" ? args.map((arg) => (arg === "-ldne" ? "-ldn" : arg)) : args, options);
cp.spawn = (file, ...rest) => {
  if (String(file).includes("security") || String(rest[0]).includes("security")) throw Error("the real security");
  return spawn(file, ...rest);
};
syncBuiltinESMExports();
`;

const settings = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "rooms = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");

export const homes = Effect.acquireRelease(
  Effect.promise(async () => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), "homes-")));
    const [mini, a, b, install, bin, keychain] = [
      "mini",
      "a",
      "b",
      "install",
      "bin",
      "keychain",
    ].map((name) => join(temp, name)) as [string, string, string, string, string, string];
    const children = new Set<ReturnType<typeof spawn>>();
    const env: Record<string, string> = {};
    /** Everything any command said here. */
    const heard: string[] = [];
    /** Set for the laptops of a law about a Mac. */
    const on = { mac: false };
    const run = (home: string, args: string) => {
      const child = spawn(
        process.execPath,
        [
          "--import",
          join(install, "lookup.mjs"),
          ...(on.mac && home !== mini ? ["--import", join(install, "mac.mjs")] : []),
          join(install, "kalfa"),
          ...args.split(" "),
        ],
        {
          cwd: home,
          env: {
            HOME: home,
            PATH: bin,
            NODE_COMPILE_CACHE: join(temp, "cache"),
            KEYCHAIN: keychain,
            ...env,
          },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      children.add(child);
      const ended = once(child, "close").then(([code]) => {
        children.delete(child);
        return code as number | null;
      });
      const said: string[] = [];
      createInterface({ input: child.stdout }).on("line", (line) => {
        said.push(line);
        heard.push(line);
      });
      child.stderr.on("data", (text) => {
        heard.push(String(text));
        process.stderr.write(text);
      });
      let at = 0;
      return {
        said,
        ended,
        type: (line: string) => child.stdin.write(line + "\n"),
        /** The input ends. */
        close: () => {
          child.stdin.end();
          return ended;
        },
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
        kill: async () => {
          child.kill("SIGKILL");
          await ended;
        },
      };
    };
    const port = await freePort();
    /**
     * Builds the command and takes the steps of the README up to the first `serve`. With a start file, it is the command
     * of the small project in `fixtures`, and that file is its setup.
     */
    const pair = async (start?: string) => {
      await Promise.all([mini, a, b, bin, keychain].map((path) => mkdir(path, { mode: 0o700 })));
      const own = ["--entry", "src/fixtures/entry.ts", "--pack", "src/fixtures/sample"];
      const builder = spawn(
        process.execPath,
        ["src/build-mini.ts", install, ...(start === undefined ? [] : own)],
        { cwd: join(import.meta.dirname, ".."), stdio: "inherit" },
      );
      expect((await once(builder, "close"))[0]).toBe(0);
      await writeFile(join(install, "lookup.mjs"), lookup);
      await writeFile(
        join(install, "mac.mjs"),
        mac(join(import.meta.dirname, "Keychain.test-support.ts")),
      );
      await writeFile(join(keychain, "keychain.json"), '{"certificates":[],"settings":{}}');
      // The system's opener, as far as the command can tell. It leaves the link for the test's browser.
      for (const name of ["xdg-open", "open"]) {
        await writeFile(join(bin, name), `#!/bin/sh\necho "$1" >> "$HOME/../opened"\n`);
        await chmod(join(bin, name), 0o755);
      }
      const step = async (home: string, args: string, from: string, ...files: string[]) => {
        for (const file of files) await copyFile(join(from, file), join(home, file));
        const child = run(home, args);
        await child.until('{"state":"saved"');
        await child.ended;
      };
      await step(mini, "project init mini.local 127.0.0.1 " + port, mini);
      await step(b, "project candidate project.json", mini, "project.json");
      await copyFile(join(mini, "project.json"), join(a, "project.json"));
      await step(a, "project invite project.json candidate.json", b, "candidate.json");
      await step(b, "project accept invitation.json", a, "invitation.json");
      await step(a, "project finish answer.json", b, "answer.json");
      for (const file of ["invitation.json", "answer.json", "members.json"])
        await copyFile(join(a, file), join(mini, file));
      if (start === undefined) return;
      await writeFile(join(mini, "start.fab"), start, { mode: 0o600 });
      await writeFile(join(mini, "kalfa.toml"), settings, { mode: 0o600 });
      const digest = createHash("sha256").update(settings).digest("hex");
      env["PATH"] = bin + delimiter + process.env["PATH"];
      await step(mini, `${configure} start.fab kalfa.toml ${"c".repeat(40)} ${digest}`, mini);
      delete env["PATH"];
    };
    /** Starts the project for the first time, and gives its connection file to laptop A. */
    const joined = async () => {
      const projectComputer = run(mini, "project serve invitation.json answer.json members.json");
      await projectComputer.until('{"state":"ready"');
      await copyFile(join(mini, "connection.json"), join(a, "connection.json"));
      const { ca } = JSON.parse(await readFile(join(mini, "connection.json"), "utf8")) as {
        ca: string;
      };
      return { projectComputer, ca };
    };
    /** The links the command opened in the person's browser since the last time, once there is one. */
    const opened = async () => {
      for (const end = Date.now() + 60_000; ;) {
        const links = await readFile(join(temp, "opened"), "utf8").catch(() => "");
        if (links.endsWith("\n")) {
          await rm(join(temp, "opened"));
          return links.trim().split("\n");
        }
        if (Date.now() > end) throw Error("no page was opened: " + heard.join(" | "));
        await setTimeout(20);
      }
    };
    return {
      temp,
      mini,
      a,
      b,
      keychain,
      children,
      env,
      heard,
      on,
      run,
      port,
      pair,
      join: joined,
      opened,
    };
  }),
  ({ temp, children }) =>
    Effect.promise(async () => {
      for (const child of children) child.kill();
      await Promise.all(Array.from(children, (child) => once(child, "close")));
      await rm(temp, { recursive: true, force: true });
    }),
);
