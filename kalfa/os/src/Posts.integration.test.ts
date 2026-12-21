import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Secrets } from "@kalfa/secrets";
import { Effect } from "effect";

import { acquire, owner } from "./Computer.ts";
import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { delivery, disk, fileOf, seed } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { sqliteContent } from "./PostContent.ts";
import { interrupt } from "./Posts.test-support.ts";
import { permission, personal } from "./Preparation.ts";
import { laptop } from "./Project.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fixture } from "./Tree.test-support.ts";

it.live("P10 scenario: both SQLite hosts reopen either winner and roll deletion back", () =>
  Effect.gen(function* () {
    const f = yield* fixture({ id: 112, word: 512, order: false });
    const home = yield* fileOf;
    const { secrets } = yield* laptop(f.member);
    const client = Effect.gen(function* () {
      const ledger = yield* disk(home);
      const issuer = yield* owner(
        ledger,
        Computer.cases.personal.make({ project: f.project, place, owner: f.member }),
      );
      return yield* personal(ledger, issuer).pipe(
        Effect.provideService(Secrets.Secrets, secrets),
        Effect.provide(permission(f.member)),
      );
    });
    const file = yield* fileOf;
    const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
    const start = open({ computer, file, senders: [f.host], programs: [] });
    yield* Effect.scoped(start);
    yield* seed(file, f.ledger);
    const prepared = yield* Effect.scoped(
      Effect.flatMap(client, (p) => p.prepare(f.project, f.member, f.other)),
    );
    const binding = yield* Effect.scoped(
      Effect.flatMap(start, (p) => p.gateway!.register(prepared)),
    );
    const session = Effect.gen(function* () {
      const db = yield* acquire(file);
      const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
      const root = yield* owner(ledger, computer);
      const host = yield* projectHost(
        ledger,
        computer,
        root,
        [],
        undefined,
        sqliteContent(db),
        () => true,
      );
      const local = yield* client;
      const link = yield* connect(yield* wire(host), prepared, yield* local.signer(prepared));
      const calls = routing({
        ledger: local.ledger,
        computer: { project: f.project, place },
        root: binding.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
        outgoingOnly: true,
      });
      return { db, link, calls, posts: calls.remote(link).posts };
    });
    for (const posted of [false, true]) {
      const words = " SQLite \u0000 sentinel 🎯";
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const { calls, link } = yield* session;
          const lost = interrupt(link, "post", posted);
          const { posts } = calls.remote(lost.link);
          const room = yield* posts.open("/public");
          expect(yield* posts.submit(room, delivery("post" + posted), words)).toEqual({
            _tag: "pending",
          });
          return lost.sent.find((o) => o._tag === "post")!;
        }),
      );
      const send = original.request.send;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { db, calls, link, posts } = yield* session;
          yield* calls.sync(link);
          expect(yield* link.exchange(original)).toMatchObject({
            decision: { _tag: posted ? "posted" : "notPosted" },
          });
          if (!posted) return;
          db.exec(
            "CREATE TEMP TRIGGER reject_remove BEFORE DELETE ON post_content BEGIN SELECT RAISE(ABORT,'failed'); END",
          );
          yield* Effect.flip(posts.remove("public", send));
          expect((yield* posts.read("public")).find((r) => r._tag === "posted")?.words).toBe(words);
          db.exec("DROP TRIGGER reject_remove");
          yield* posts.remove("public", send);
        }),
      );
      yield* Effect.scoped(start);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { db, link, posts } = yield* session;
          expect(yield* link.exchange(original)).toMatchObject({
            decision: { _tag: posted ? "posted" : "notPosted" },
          });
          expect((yield* posts.read("public")).every((r) => r.words === undefined)).toBe(true);
          expect(db.prepare("SELECT * FROM post_content").all()).toEqual([]);
          expect(JSON.stringify(db.prepare("SELECT * FROM ledger_entries").all())).not.toContain(
            "sentinel",
          );
        }),
      );
    }
    for (const schema of [
      "CREATE TABLE post_content (id TEXT PRIMARY KEY, words TEXT NOT NULL) STRICT",
      "CREATE TABLE post_content (id TEXT PRIMARY KEY) STRICT",
    ]) {
      const unrelated = yield* fileOf;
      yield* Effect.scoped(disk(unrelated));
      const foreign = new DatabaseSync(unrelated);
      foreign.exec(schema);
      foreign.close();
      expect((yield* Effect.result(Effect.scoped(acquire(unrelated))))._tag).toBe("Failure");
    }
    const other = yield* fileOf;
    const db = new DatabaseSync(other);
    db.exec("CREATE TABLE post_content (id TEXT PRIMARY KEY, words TEXT NOT NULL) STRICT");
    db.close();
    expect((yield* Effect.flip(Effect.scoped(acquire(other)))).reason).toBe("history");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
