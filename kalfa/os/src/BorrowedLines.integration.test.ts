import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, FileSystem, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { mail, programs, sync, words } from "./BorrowedLines.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { comes, observeOn } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const Started = Schema.Struct({
  result: Schema.TaggedStruct("started", { to: ProcessLedger.Addressed.fields.to }),
});

// B4. Plants: as for the crash law in BorrowedLines.test.ts.
it.effect.prop(
  "B4 on SQLite: a host that is killed while a borrowed provider is in the middle of an update answers it once when it opens again, and the script hears that once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const made = programs();
      const of = version(20);
      const [declaration, implementation] = [made.provider, made.provides];
      const pack = yield* build([
        script("catalog", "from . use sync_tickets, provider"),
        script("sync_tickets", sync),
        native("provider", { declaration, implementation }, of),
        ...Object.entries(made.steps).map(([name, step]) => native("tickets/" + name, step)),
      ]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const actor = { declaration, registration: root + "/provider", version: of, room: "public" };
      const plan = yield* Script.prepare(
        pack,
        root,
        "catalog",
        new Map([["provider", actor]]),
      ).pipe(Effect.provideService(Tree, tree));
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = (at: string) =>
        openWith(
          { ...f.installed, file: at, programs: plan.programs, versions: plan.versions },
          (active) => {
            ledger = active.ledger;
            return Effect.context<Tree>();
          },
        ).pipe(Effect.provideService(Tree, tree));
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host(file));
      yield* seed(file, f.ledger);
      const update = 3 * draw.id;
      const killed = file + "-killed";
      const { board, job, log } = yield* session(
        Effect.gen(function* () {
          const p = yield* host(file);
          const observe = observeOn(ledger!);
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: ({ name }) =>
                Effect.succeed(plan.imports.get(root + "/" + name)!.declaration),
            })
            .prompt(f.path);
          const started = (alias: string) =>
            comes(
              "the start of " + alias,
              Effect.map(read(ledger!, "os/steps"), (rows) =>
                Option.fromUndefinedOr(
                  rows.flatMap(({ body }) =>
                    Option.toArray(Schema.decodeUnknownOption(Started)(body)),
                  )[alias === "board" ? 0 : 1]?.result.to,
                ),
              ),
            );
          status(yield* prompt.line("from /packs/sample use sync_tickets, provider"), "local");
          status(yield* prompt.line("provider as board", delivery("board")), "accepted");
          const board = yield* started("board");
          status(
            yield* prompt.line("sync_tickets with { provider: @board } as tracker", f.key),
            "accepted",
          );
          const job = yield* started("tracker");
          const child = (slot: number) => {
            const name = Script.childName(job.id, slot);
            return Effect.map(
              observe(ProcessLedger.streamOf(name), p.whereis(name), Option.isSome),
              (found) => ({ ...job, name, id: Option.getOrThrow(found).id! }),
            );
          };
          const [updates, log] = [yield* child(0), yield* child(1)];
          // The provider has taken the update, and has not answered.
          const reached = yield* Deferred.make<void>();
          made.holding.at = reached;
          const word = { _tag: "look", data: { update } };
          expect((yield* p.submit(updates, delivery("look"), word))._tag).toBe("accepted");
          yield* comes(
            "the update at the provider",
            Effect.map(Deferred.isDone(reached), (done) =>
              done ? Option.some(true) : Option.none(),
            ),
            TestClock.adjust(recheck),
          );
          // What the disk holds now is what a killed host leaves.
          const fs = yield* FileSystem.FileSystem;
          for (const part of ["", "-wal"])
            if (yield* fs.exists(file + part)) yield* fs.copyFile(file + part, killed + part);
          return { board, job, log };
        }),
      );
      delete made.holding.at;
      const before = made.heard.length;
      yield* session(
        Effect.gen(function* () {
          yield* host(killed);
          const told = (to: typeof board) => Effect.map(mail(ledger!, to, job), words);
          expect(yield* told(log)).toEqual([]);
          yield* comes(
            "the answer at the log",
            Effect.map(told(log), (all) => (all.length ? Option.some(true) : Option.none())),
            TestClock.adjust(recheck),
          );
          for (let i = 0; i < 6; i++) yield* TestClock.adjust(recheck);
          expect(yield* told(board)).toEqual([["apply", update]]);
          expect(yield* told(log)).toEqual([["confirm", update]]);
          expect(made.heard.slice(before)).toEqual([
            { id: board.id, input: "apply", update },
            { id: log.id, input: "confirm", update },
          ]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 240_000 },
);
