// The three processes in L5. Node runs this file directly, outside Vitest.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import * as Local from "@kalfa/ci/local";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Duration, Effect, Layer } from "effect";

import { buildFor, JobName, RequestId } from "../Build.ts";
import { BuildHost } from "../BuildHost.ts";

if (import.meta.main) {
  const [role = "", root = "", sha = ""] = process.argv.slice(2);
  const wait = async (name: string) => {
    while (!existsSync(`${root}/${name}`)) await setTimeout(10);
  };
  if (role === "first" || role === "second") {
    if (role === "first") {
      writeFileSync(`${root}/ready`, "");
      await wait("release");
    }
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    appendFileSync(
      `${root}/observed`,
      [role, head, readFileSync("tracked", "utf8"), existsSync(`${root}/release`)].join(" ") + "\n",
    );
    writeFileSync("tracked", "changed by job");
    process.exitCode = role === "first" ? 7 : 0;
  } else {
    const jobs = [JobName.make("first"), JobName.make("second")] as const;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const db = yield* Effect.acquireRelease(
            Effect.sync(() => new DatabaseSync(`${root}/db`, { timeout: 5000 })),
            (db) => Effect.sync(() => db.close()),
          );
          const options = { database: fromNodeSqlite(db), poll: Duration.millis(20) };
          if (role === "host") {
            yield* Effect.raceFirst(
              Local.serve({
                ...options,
                gitDirectory: `${root}/repo/.git`,
                commands: new Map(
                  jobs.map((job) => [
                    job,
                    [process.execPath, import.meta.filename, job, root] as const,
                  ]),
                ),
              }),
              Effect.promise(() => wait("stop")),
            );
          } else {
            yield* BuildHost.use((host) =>
              host.start(buildFor(RequestId.make("original")), CommitId.make(sha), jobs),
            ).pipe(
              Effect.provide(Local.layer(options).pipe(Layer.provide(Layer.mock(Repository, {})))),
            );
            yield* Effect.promise(() => wait("leave"));
          }
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
    );
  }
}
