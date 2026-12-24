// What the laws of the installed project share: a project and its first two people set up as documented, the person's own Git at work, and the
// local code host as the page of a person would reach it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect } from "@effect/vitest";
import { ChangeRequest, type CodeHost, RepositoryPath, Review, Settings } from "@kalfa/codehost";
import * as Changes from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Context, Effect, Layer, Schema } from "effect";

import { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import { configure, kalfa, run, temp, until } from "./InstalledKalfa.test-support.ts";
import { leftOut } from "./LeftOut.test-support.ts";
import { gitSettings } from "./LocalGit.ts";
import { readRows } from "./LocalSettings.ts";

export const repository = RepositoryPath.RepositoryPath.make("sample/one");
/** The two reviewed rows of the README: who may write branches, and who may queue. */
export const mayPush = {
  subject: "program:fabrika/changerequest",
  relation: "pusher",
  object: "branches:sample/one/fabrikalfa/**",
};
export const mayQueue = {
  subject: "program:fabrika/deliver",
  relation: "queuer",
  object: "queue:sample/one",
};
const folder = (home: string) => join(home, ".kalfa-mini");
export const gitOf = (home: string) => join(folder(home), ".kalfa", "repository.git");

const Line = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.StructWithRest(Schema.Struct({ state: Schema.String }), [
      Schema.Record(Schema.String, Schema.Json),
    ]),
  ),
);
/** A project with two laptops, `a` and `b`. */
export const team = async (label: string) => {
  const home = join(temp, label);
  await mkdir(home);
  const [mini, a, b] = ["mini", "a", "b"].map((name) => join(home, name)) as [
    string,
    string,
    string,
  ];
  /** The variables that every kalfa of this project starts with. A law may add one. */
  const env: Record<string, string | undefined> = { PATH: process.env["PATH"] };
  const room = installed({ temp: home, install: kalfa, env });
  await room.setUp(mini, a, b);
  let up: Awaited<ReturnType<typeof room.service>> | undefined;
  /** The programs the pack always leaves out, once the project has a file. Before that it has no pack. */
  let always: typeof leftOut = [];
  const serve = () => {
    const { child, ended } = room.start(
      mini,
      up ? "project serve" : "project serve invitation.json answer.json members.json",
    );
    let text = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => {
        text += data;
      });
    return {
      child,
      ended,
      text: () => text,
      /** The lines for a person, without what the programs log in between and without those about the Git folder, which is empty at first. */
      said: () => {
        const lines = text
          .split("\n")
          .slice(0, -1)
          .filter((line) => line.startsWith('{"state":'))
          .map((line) => Line(line));
        expect(lines.slice(0, always.length), text).toEqual(always);
        return lines.slice(always.length).filter(({ state }) => state !== "missing");
      },
    };
  };
  return {
    mini,
    env,
    /** Approves this file of the project, with a start file that starts nothing unless it is told what. */
    configure: (text: string, start = "") => {
      always = leftOut;
      return configure(mini, text, start);
    },
    /** Opens the project, and answers with what it said before it was ready. The laptop `a` is connected to it. */
    opens: async () => {
      const { child, ended, text, said } = serve();
      const over = ended.then(() => true);
      await until("the project", async () => {
        if (text().includes('"state":"ready"')) return true;
        if (await Promise.race([over, Promise.resolve(false)])) throw new Error(text());
        return false;
      }).catch((cause) => {
        throw new Error(text(), { cause });
      });
      const lines = said().slice(0, -1);
      if (!up) {
        await room.transfer(mini, a, "connection");
        up = await room.service(a, "up connection.json");
      }
      await up.until("sync", "synced");
      return {
        said: lines,
        text,
        stop: async () => {
          child.stdin.end("stop\n");
          expect(await ended, text()).toBe(0);
        },
        kill: async () => {
          child.kill("SIGKILL");
          await ended;
        },
      };
    },
    /** Tries to open the project, which must refuse with one line, and answers with its reason. */
    refuses: async () => {
      const { child, ended, text, said } = serve();
      const late = setTimeout(() => child.kill("SIGKILL"), 30_000);
      expect(await ended, text()).toBe(1);
      clearTimeout(late);
      expect(said(), text()).toEqual([{ state: "refused", reason: expect.any(String) }]);
      return said()[0]!["reason"];
    },
    /** The room prompt of the person at `a`. It answers with the whole room so far when it closes. */
    prompt: () => {
      const tab = room.prompt(a);
      return {
        ...tab,
        /** Types a line that starts a program under this name, and waits until the room shows it as `started` or as `running`. */
        starts: async (line: string, name: string) => {
          tab.type(`${line} as ${name}`);
          await tab.see(name + " ");
        },
      };
    },
    close: room.close,
  };
};
/** Runs the build host and the queue process until both are ready, so the merge rules of the project's file are in place. */
export const hostsRun = async (home: string) => {
  const running = [];
  for (const line of ["project serve builds", "project serve queue"]) {
    const host = run(home, line);
    await host.sees("ready");
    running.push(host);
  }
  for (const host of running.toReversed()) await host.stop();
};

/** A person's own clone, with one commit on `main` that the project's Git folder has too. */
export const clone = async (home: string, label: string) => {
  const work = join(temp, label + "-clone");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", work, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "--quiet", "-b", "main", work]);
  const commit = async (name: string) => {
    await writeFile(join(work, name), name + "\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", name);
    return CommitId.make(git("rev-parse", "HEAD"));
  };
  /** The line of the README that hands a commit to the project under a branch. */
  const push = (commit: string, branch: string) =>
    git("push", "--quiet", "--no-verify", gitOf(home), `${commit}^0:refs/heads/${branch}`);
  const base = await commit("base");
  push(base, "main");
  return { base, commit, push };
};
/** The first line of history of the project's `main`, newest first: each commit with its parents. */
export const mainOf = (home: string) =>
  execFileSync("git", ["-C", gitOf(home), "rev-list", "--first-parent", "--parents", "main"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.split(" "));

const settings = SettingGroup.make("kalfa", ...Settings.all, Changes.pollInterval);
type Pages = CodeHost.OpenWriter | CodeHost.PostCheckWriter | Changes.Reviews;
/** Does this on the project's local code host as a person at its own page could, from this process: no program is given these. */
export const atHost = <A, E>(home: string, body: Effect.Effect<A, E, Pages>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { accounts } = yield* readRows(folder(home));
      const values = yield* settings.pipe(
        Effect.provide(SettingGroup.layer(settings, { version: "0.0.0", repo: folder(home) })),
      );
      const git = Context.get(
        yield* Layer.build(Git.layer({ path: gitOf(home), settings: gitSettings })),
        Repository,
      );
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(join(folder(home), "changes.db"), { timeout: 5_000 })),
        (open) => Effect.sync(() => open.close()),
      );
      const host = yield* Layer.build(
        Changes.layer({
          database: fromNodeSqlite(db),
          repositories: new Map([[repository, git]]),
          writer: accounts.project,
          settings: values,
        }),
      );
      return yield* body.pipe(Effect.provideContext(host));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
/** The one person of the file approves this commit of the change. */
export const approves = (home: string, change: number, commit: CommitId) =>
  atHost(
    home,
    Effect.gen(function* () {
      const { accounts } = yield* readRows(folder(home)).pipe(Effect.provide(NodeServices.layer));
      const [reviewer] = accounts.people.values();
      yield* (yield* Changes.Reviews).add(
        new ChangeRequest.ChangeRequestId({
          repository,
          number: ChangeRequest.ChangeNumber.make(change),
        }),
        new Review.Approve({ reviewer: reviewer!, commit }),
        "review of " + commit,
      );
    }),
  );
/** Rows of the code host's file, read with no project. */
export const changesQuery = (home: string, sql: string, ...values: string[]) => {
  const db = new DatabaseSync(join(folder(home), "changes.db"), { timeout: 5_000 });
  try {
    return db.prepare(sql).all(...values);
  } finally {
    db.close();
  }
};

const rows = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ stream: Schema.String, type: Schema.String, body: Schema.String })),
);
/** The saved entries, read from a copy of the project's file and of the journal beside it. The project may run, and its own file is never opened. */
export const historyOf = async (home: string) => {
  const file = join(folder(home), "history.db");
  const bytes = () =>
    [file, file + "-journal"].map((path) => (existsSync(path) ? readFileSync(path) : undefined));
  // While the project runs it may write between two reads. Two equal reads are one moment of the file.
  let copy = bytes();
  for (let again = bytes(); !isDeepStrictEqual(copy, again); again = bytes()) copy = again;
  const at = await mkdtemp(join(temp, "copy-"));
  await writeFile(join(at, "history.db"), copy[0]!);
  if (copy[1]) await writeFile(join(at, "history.db-journal"), copy[1]);
  const db = new DatabaseSync(join(at, "history.db"));
  try {
    return rows(
      db.prepare("SELECT stream, type, body FROM ledger_entries ORDER BY position").all(),
    );
  } finally {
    db.close();
    await rm(at, { recursive: true });
  }
};

/**
 * Leaves the saved entries as a project leaves them that dies right after it saved this about the job of this name. What it saved in the same
 * step stays too, and arrived at the same time. The project must be down.
 */
export const cutAfter = (home: string, type: string, name: string) => {
  const db = new DatabaseSync(join(folder(home), "history.db"));
  try {
    const { changes } = db
      .prepare(
        "DELETE FROM ledger_entries WHERE arrived_at > (SELECT MAX(arrived_at) FROM ledger_entries WHERE type = ? AND stream LIKE ?)",
      )
      .run(type, `processes/%/${Buffer.from(name).toString("hex")}`);
    if (changes === 0) throw new Error("Nothing was saved after " + type);
  } finally {
    db.close();
  }
};
