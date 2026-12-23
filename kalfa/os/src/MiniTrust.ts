/** The real Mac behind `PageTrust.ts`: macOS's own `security`, and the login keychain of the person's account. */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

import type { Ledger } from "@kalfa/ledger";
import { Console, Effect } from "effect";

import { pageTrust, type Security } from "./PageTrust.ts";
import { storage } from "./ProjectFile.ts";
import { history } from "./Up.ts";

/**
 * The account's own home, by the system's user record. `$HOME` may be a folder with no keychain in it, as the homes of
 * the README are, and `security` would look there.
 */
const account = () => userInfo().homedir;

const run = (args: readonly string[], signal: AbortSignal) =>
  new Promise<{ code: number | undefined; out: string; error: string }>((resume) => {
    const child = execFile(
      "/usr/bin/security",
      args,
      { env: { HOME: account() }, maxBuffer: 256 * 1024 * 1024, signal },
      (error, out, said) =>
        resume({ code: error ? (child.exitCode ?? undefined) : 0, out, error: said }),
    );
  });
/** A file that macOS reads or writes is in a new private folder, which goes away again. */
const security: Security = (args, file) =>
  Effect.promise(async (signal) => {
    if (file === undefined) return run(args, signal);
    const folder = await mkdtemp(join(tmpdir(), "kalfa-trust-"));
    try {
      const path = join(folder, "file");
      if (file !== "to write") await writeFile(path, file.text, { mode: 0o600 });
      const answer = await run([...args, path], signal);
      return file === "to write"
        ? { ...answer, file: await readFile(path, "utf8").catch(() => "") }
        : answer;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

/** This laptop's trust in its project's page. Away from a Mac there is nothing that kalfa can look at. */
export const macTrust = (ledger: Ledger["Service"]) =>
  pageTrust({
    ledger,
    security,
    keychain: join(account(), "Library", "Keychains", "login.keychain-db"),
    say: (line) => Console.log(line),
    file: Effect.flatMap(history(ledger), ({ saved }) =>
      saved ? Effect.succeed(saved.file) : storage(),
    ),
    place:
      process.platform !== "darwin"
        ? "not a Mac"
        : process.env["SSH_CONNECTION"] || process.env["SSH_TTY"]
          ? "over SSH"
          : "at the Mac",
  });
