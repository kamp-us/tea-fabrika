import { lstat, mkdir, mkdtemp, realpath, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { AgentId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as SQLite from "@kalfa/ledger/sqlite";
import { Effect } from "effect";

import { fixture } from "./Mac.test-support.ts";
import { inspect, storage } from "./mac.ts";
import { services } from "./Program.test-support.ts";

it.effect("scenario: M7 disk observations agree with the host after a SQLite restart", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(tmpdir() + "/mac-").then((p) => realpath(p))),
      (d) => Effect.promise(() => rm(d, { recursive: true })),
    );
    const prepare = Effect.fnUntraced(function* (path: string) {
      yield* Effect.promise(() => mkdir(path, { mode: 0o700 }));
      const stats = yield* Effect.promise(() => lstat(path, { bigint: true }));
      return { path, device: String(stats.dev), inode: String(stats.ino) };
    });
    const folder = yield* prepare(dir + "/work");
    yield* prepare(folder.path + "/.git");
    const objects = yield* prepare(folder.path + "/.git/objects");
    const home = yield* prepare(dir + "/home");
    const service = yield* prepare(dir + "/service");
    const book = yield* prepare(dir + "/book");
    const f = yield* fixture({
      human: "owner",
      name: "helper",
      n: 99,
      id: AgentId.make("worker"),
      text: "start",
    });
    const place = { ...f.place, uid: process.getuid!(), folder, objects, home };
    const config = { ...f.job.config, place };
    expect(yield* storage({ service, book })).toEqual({ service, book });
    yield* Effect.flip(inspect(config, { service, book, workers: [] }));
    yield* Effect.flip(
      inspect(config, { service: { ...service, path: dir + "/missing" }, book, workers: [] }),
    );
    yield* Effect.promise(() => symlink(dir, dir + "/alias"));
    yield* Effect.flip(storage({ service: { ...service, path: dir + "/alias/service" }, book }));
    yield* Effect.promise(() => rename(book.path, dir + "/old"));
    yield* prepare(book.path);
    yield* Effect.flip(storage({ service, book }));
    const open = Effect.gen(function* () {
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(dir + "/private.db")),
        (db) => Effect.sync(() => db.close()),
      );
      return yield* f.connect(
        yield* Effect.provide(Ledger, SQLite.layer(SQLite.fromNodeSqlite(db))),
      );
    });
    const ref = yield* Effect.scoped(Effect.flatMap(open, (h) => h.issue(f.origin, f.prompt)));
    const again = yield* open;
    expect(yield* again.state(ref.reference)).toMatchObject({ _tag: "closed" });
    yield* Effect.flip(again.issue({ ...f.origin, work: { ...f.work, job: "new" } }, f.prompt));
  }).pipe(Effect.provide(services)),
);
