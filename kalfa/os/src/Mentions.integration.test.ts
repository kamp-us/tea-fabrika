import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { Context, Effect } from "effect";

import { acquire, owner } from "./Computer.ts";
import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { receiver } from "./Mentions.test-support.ts";
import { recovery } from "./Mentions.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { open } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { sqliteContent } from "./PostContent.ts";
import { laptop } from "./Project.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

it.live(
  "M9 scenario: a reopened project finishes a rolled back placement before either client returns",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ id: 41, word: 42, order: true });
      const file = yield* fileOf;
      const { program, declaration, registration } = receiver();
      const name = Process.Name.make("personal");
      const release = version(123);
      const computer = { _tag: "project", project: f.project, place: f.computer } as const;
      const room = "public";
      const options = {
        file,
        programs: [program],
        versions: new Map([[program, release]]),
        computer,
        senders: [f.host],
        mentionTargets: [
          { name, program, room, scope: { _tag: "personal", human: f.owner, requires: [] } },
        ],
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const left = yield* laptop(f.member);
      const right = yield* laptop(f.owner);
      const first = yield* left.home.prepare(f.project, f.member, f.other);
      const second = yield* right.home.prepare(f.project, f.owner, f.device);
      const { id, binding } = yield* Effect.scoped(
        Effect.gen(function* () {
          const project = yield* open(options);
          const binding = yield* project.gateway!.register(first);
          yield* project.gateway!.register(second);
          const answer = yield* project
            .start(
              { room, name, id: delivery("login") },
              { name, program, role: "flow", version: release },
            )
            .pipe(Effect.provideService(Door, (yield* f.bind([f.host])).door));
          return { id: started(answer).id, binding };
        }),
      );
      const to = { name, room, computer: f.computer, id };
      const inbox = "inbox/" + name;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const db = yield* acquire(file);
          const ledger = yield* Ledger.pipe(
            Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))),
          );
          const root = yield* owner(ledger, computer);
          const rooms = roomHost(
            { ...options, build: undefined },
            ledger,
            root,
            Context.make(Ledger, ledger),
          );
          const content = sqliteContent(db);
          const host = yield* projectHost(
            ledger,
            computer,
            root,
            [program],
            {
              rooms,
              options: { top: () => ({ to, registration, declaration, version: release }) },
            },
            content,
          );
          const request = yield* Effect.scoped(
            Effect.gen(function* () {
              const a = yield* connect(yield* wire(host), first, yield* left.home.signer(first));
              yield* connect(yield* wire(host), second, yield* right.home.signer(second));
              const { posts } = routing({
                ledger: left.ledger,
                computer: { project: f.project, place },
                root: binding.issuer,
                binding,
                programs: [],
                senders: [binding.sender],
                outgoingOnly: true,
              }).remote(a);
              expect(
                yield* posts.submit(yield* posts.open("/public"), delivery("post"), "@personal"),
              ).toMatchObject({ _tag: "posted" });
              const row = (yield* posts.read(room))[0];
              if (row?._tag !== "posted" || !row.mentions?.[0] || !("target" in row.mentions[0]))
                return expect.fail("missing mention");
              expect(row.mentions[0].target).toMatchObject({ addressee: f.owner, to });
              return { post: row.send, send: row.mentions[0].send };
            }),
          );
          db.exec(
            "CREATE TEMP TRIGGER reject_link BEFORE INSERT ON ledger_entries WHEN NEW.stream='os/post-mentions' BEGIN SELECT RAISE(ABORT,'failed'); END",
          );
          yield* Effect.flip(
            recovery(ledger, computer, root, content, rooms, [f.host]).recover(
              request.post,
              request.send,
            ),
          );
          for (const s of [inbox, "os/sends", "os/post-mentions"])
            expect(yield* read(ledger, s)).toEqual([]);
        }),
      );
      for (let i = 0; i < 2; i++) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* open(options);
            yield* Effect.yieldNow;
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ledger = yield* disk(file);
            expect(yield* read(ledger, inbox)).toMatchObject([
              {
                body: { to },
                metadata: { identity: { _tag: "stamped", senders: [binding.sender] } },
              },
            ]);
            expect(yield* read(ledger)).toHaveLength(1);
            expect(yield* read(ledger, "os/post-mentions")).toHaveLength(1);
          }),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
