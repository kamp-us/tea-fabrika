import { existsSync, readFileSync, readdirSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { TreeRefused } from "@kalfa/kernel";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Program } from "@kalfa/program";
import { Context, Deferred, Effect, Fiber, FileSystem, Result, Schema } from "effect";

import { acquire, owner } from "./Computer.ts";
import { connect } from "./Connection.ts";
import { RoomPublication } from "./ExportRows.ts";
import { projectHost } from "./Gateway.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { open } from "./node.ts";
import { sqliteContent } from "./PostContent.ts";
import { inputs, interrupt } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { saveHistory } from "./RoomExport.ts";
import { setupOwner as setup } from "./RoomFlow.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { read, wrap } from "./Send.test-support.ts";
import { failure } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

it.effect.prop(
  "E7 publish only the complete approved file once and clean up every attempt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const path = join(dir, "history");
      const body = draw.text + "\n" + "試".repeat(draw.id % 2500);
      const file = { body, room: "public", format: "text", through: "one" } as const;
      const pending = yield* Deferred.make<void>();
      const stop = yield* saveHistory(
        path,
        Deferred.succeed(pending, undefined).pipe(Effect.andThen(Effect.never)),
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(pending);
      expect(existsSync(path)).toBe(false);
      yield* Fiber.interrupt(stop);
      expect(readdirSync(dir)).toEqual([]);
      yield* Effect.flip(saveHistory(path, Effect.fail(failure("denied"))));
      expect(readdirSync(dir)).toEqual([]);
      const loseDirectory = Effect.sync(() => {
        const [stage] = readdirSync(dir);
        rmdirSync(join(dir, stage!));
        return file;
      });
      yield* Effect.flip(saveHistory(path, loseDirectory));
      expect(readdirSync(dir)).toEqual([]);
      const race = Effect.sync(() => {
        writeFileSync(path, "existing");
        return file;
      });
      yield* Effect.flip(saveHistory(path, race));
      expect(readFileSync(path, "utf8")).toBe("existing");
      const fresh = join(dir, "fresh");
      const saved = yield* saveHistory(fresh, Effect.succeed(file));
      expect(saved).toBe(file.through);
      expect(readFileSync(fresh, "utf8")).toBe(body);
      expect(statSync(fresh).mode & 0o777).toBe(0o600);
      yield* Effect.flip(saveHistory(fresh, Effect.succeed({ ...file, body: "replacement" })));
      expect(readFileSync(fresh, "utf8")).toBe(body);
      expect(readdirSync(dir).sort()).toEqual(["fresh", "history"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "E8 installed room jobs retain failures, questions and answers through reopen and exclude stale echoes",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { computer } = f.installed;
      const file = yield* fileOf;
      const local = delivery("echo");
      const words = "deleted-" + draw.word;
      const rootOf = Effect.fnUntraced(function* () {
        const db = yield* acquire(file);
        const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
        return { db, ledger, root: yield* owner(ledger, computer) };
      });
      const send = { issuer: f.root, local };
      const at = draw.id;
      const question = "permission-" + draw.word;
      const declaration = Program.make("ci", {
        args: { ticket: Schema.NumberFromString },
        inputs: { check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }) },
        outputs: {},
        startup: { actions: [] },
        needs: [],
        events: { published: RoomPublication, internal: Schema.JsonObject },
      });
      const implementation = Program.implement(declaration, {
        inputs: {
          check: ({ commit }) =>
            Effect.gen(function* () {
              if (commit === "ask") {
                yield* Program.emit(declaration, "published", {
                  _tag: "step",
                  at,
                  result: "failed",
                  text: "old failure",
                  head: "first",
                });
                yield* Program.emit(declaration, "internal", {
                  _tag: "notice",
                  at,
                  text: "transcript-sentinel",
                  path: "worktree-sentinel",
                });
                yield* Program.emit(declaration, "published", {
                  _tag: "question",
                  at,
                  question,
                  text: "Proceed?",
                });
                yield* Program.emit(declaration, "published", {
                  _tag: "line",
                  at,
                  submission: { send, content: fingerprint([send, words]) },
                });
              } else {
                yield* Program.emit(declaration, "published", {
                  _tag: "answer",
                  at,
                  question,
                  text: "Yes",
                });
                yield* Program.emit(declaration, "published", {
                  _tag: "step",
                  at: 0,
                  result: "passed",
                  text: "later success",
                  head: "second",
                });
              }
            }),
        },
      });
      const program = Result.getOrThrow(
        Program.bind({ declaration, implementation }, { name: f.registration }),
      );
      const programs = [program] as const;
      const options = {
        ...f.installed,
        file,
        programs,
        senders: [f.host] as const,
        versions: new Map([[program, f.release]]),
      };
      const shell = { direct: new Map([[f.registration, { ...f.selected, declaration }]]) };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      send.issuer = yield* Effect.scoped(Effect.map(rootOf(), (s) => s.root));
      const { sendDoor } = yield* f.bind([f.host]);
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const choice = { format: "jsonl", includeMine: true } as const;
      const binding = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const posts = p.posts!;
          const pin = yield* posts.open(f.path);
          yield* posts.submit(pin, local, words);
          const prompt = yield* p.fabsh(shell).prompt(f.path);
          expect(yield* prompt.line(f.first)).toMatchObject({ _tag: "accepted" });
          const [saved] = yield* p.find();
          yield* Effect.repeat(p.step(saved!.send), { until: (r) => !!r });
          for (const commit of ["ask", "answer"]) {
            expect(yield* prompt.line("@after check --commit " + commit)).toMatchObject({
              _tag: "accepted",
            });
            const expected = commit === "ask" ? "Proceed?" : "later success";
            const result = yield* Effect.repeat(posts.exportRoom(pin, choice), {
              until: (file) => file.body.includes(expected),
            });
            expect(result.body).toContain(words);
          }
          yield* posts.remove(f.room, send);
          return yield* p.gateway!.register(prepared);
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
      const remote = yield* Effect.scoped(
        Effect.gen(function* () {
          const { db, ledger, root } = yield* rootOf();
          const rooms = roomHost(options, ledger, root, Context.make(Ledger, ledger));
          const paged = wrap(ledger, (tx) => ({
            ...tx,
            read: (name, after) => tx.read(name, after, { limit: draw.order ? 1 : 2 }),
          }));
          const host = yield* projectHost(
            paged,
            computer,
            root,
            programs,
            { rooms, options: shell },
            sqliteContent(db),
          );
          const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
          const calls = routing({
            ledger: a.ledger,
            computer: { project: f.project, place },
            root: binding.issuer,
            binding,
            programs: [],
            senders: [binding.sender],
            outgoingOnly: true,
          });
          const posts = calls.remote(link).posts;
          const pin = yield* posts.open(f.path);
          const pending = calls.remote(interrupt(link, "post", false).link).posts;
          yield* pending.submit(pin, delivery("pending"), "draft-sentinel");
          yield* calls.sync(link);
          const before = yield* read(ledger, "os/steps");
          const result = yield* posts.exportRoom(pin, choice);
          expect(yield* read(ledger, "os/steps")).toEqual(before);
          expect(result.body).not.toMatch(/deleted-|sentinel/u);
          expect(
            result.body
              .trimEnd()
              .split("\n")
              .map((s) => JSON.parse(s)),
          ).toMatchObject([
            { _tag: "step", result: "failed", head: "first", at },
            { _tag: "question", question, at },
            { _tag: "answer", question, at },
            { _tag: "step", result: "passed", head: "second", at: 0 },
            { _tag: "reply" },
          ]);
          const localPosts = projectPosts(
            paged,
            computer.place,
            { _tag: "project", project: f.project, root },
            [f.host],
            sqliteContent(db),
            shell,
            rooms,
          ).client;
          for (const format of ["text", "jsonl"] as const) {
            let inspected = false;
            const door = SendDoor.of((tx) =>
              Result.map(sendDoor(tx), (proof) => {
                const lost = inspected;
                inspected = true;
                return {
                  ...proof,
                  gate: {
                    ...proof.gate,
                    check: (id, action) =>
                      lost && id === "bin"
                        ? Result.fail(new TreeRefused({ reason: "denied" }))
                        : proof.gate.check(id, action),
                  },
                };
              }),
            );
            yield* Effect.flip(
              localPosts
                .exportRoom(pin, { ...choice, format })
                .pipe(Effect.provideService(SendDoor, door)),
            );
          }
          return result;
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const posts = p.posts!;
          expect(yield* posts.exportRoom(yield* posts.open(f.path), choice)).toEqual(remote);
        }).pipe(Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
