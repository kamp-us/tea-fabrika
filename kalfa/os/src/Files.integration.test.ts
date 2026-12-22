import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Sender } from "@kalfa/identity";
import { Effect } from "effect";

import { acquire } from "./Computer.ts";
import { bin, create, edit, profile } from "./Files.test-support.ts";
import { delivery, fileOf } from "./node.test-support.ts";
import { Computer, open, prepare } from "./node.ts";
import { contentTable, fileTable } from "./PostContent.ts";
import { place } from "./Routing.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

it.live(
  "F11 scenario: a prepared laptop saves offline and SQLite reopens only a complete change",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ id: 318, word: 84, order: false });
      const file = yield* fileOf;
      const prepared = yield* prepare(f.project, f.member, f.other, dirname(file));
      const computer = Computer.cases.personal.make({ project: f.project, place, owner: f.member });
      const sender = Sender.cases.computer.make({ key: prepared.key, actsFor: f.member });
      const start = open({ file, computer, programs: [], senders: [sender] });
      const session = Effect.gen(function* () {
        const runner = yield* start;
        const run = <A, E, R>(effect: Effect.Effect<A, E, R | SendDoor>) =>
          effect.pipe(Effect.provideService(SendDoor, runner.fileDoor!));
        return {
          files: runner.files!,
          run,
          exec: () => run(runner.fabsh({}).exec("/public", "land")),
        };
      });
      const at = bin("land");
      const change = create(at, "// private-sentinel \u0000\ud800🎯");
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const { run, files, exec } = yield* session;
          const first = yield* run(files.save(change));
          const second = yield* run(files.save(edit(first, change.text)));
          expect(second.id).toBe(first.id);
          expect(second.revision).not.toBe(first.revision);
          expect(yield* run(files.save(change))).toEqual(first);
          const good = yield* run(files.save(create(profile, "from ~/bin use land")));
          yield* run(files.save(edit(good, "from . use other\nfrom ~/bin use")));
          expect(yield* exec()).toEqual({ _tag: "pending" });
          return second;
        }),
      );
      const sql = (statement: string) =>
        Effect.scoped(Effect.map(acquire(file), (db) => db.exec(statement)));
      const after = edit(saved, "bad // secret");
      for (const stage of [
        "INSERT ON personal_content WHEN NEW.id!='state'",
        "DELETE ON personal_content",
        "INSERT ON personal_content WHEN NEW.id='state'",
        "INSERT ON ledger_entries WHEN NEW.stream='os/files'",
      ]) {
        yield* sql("CREATE TRIGGER fail BEFORE " + stage + " BEGIN SELECT RAISE(ABORT,'no'); END");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { run, files } = yield* session;
            yield* Effect.flip(run(files.save(after)));
          }),
        );
        yield* sql("DROP TRIGGER fail");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { run, files, exec } = yield* session;
            expect(yield* run(files.read(at))).toEqual({ ...saved, text: change.text });
            expect(yield* exec()).toEqual({ _tag: "pending" });
          }),
        );
      }
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { run, files, exec } = yield* session;
          const broken = yield* run(files.save(after));
          expect(yield* exec()).toMatchObject({ _tag: "refused" });
          yield* run(files.remove(delivery("delete"), broken));
          expect(yield* exec()).toMatchObject({ _tag: "refused" });
          const recreated = yield* run(files.save(create(at, "")));
          expect(recreated.id).not.toBe(saved.id);
          expect(yield* exec()).toEqual({ _tag: "pending" });
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const db = yield* acquire(file);
          const raw = JSON.stringify(db.prepare("SELECT * FROM ledger_entries").all());
          const live = JSON.stringify(db.prepare("SELECT * FROM personal_content").all());
          for (const word of ["private-sentinel", "bad // secret", "from ~/bin use land"]) {
            expect(raw).not.toContain(word);
            expect(live).not.toContain(word);
          }
          expect(raw).not.toContain(at.name);
        }),
      );
      yield* sql("DELETE FROM personal_content WHERE id!='state'");
      yield* Effect.flip(Effect.scoped(start));
      yield* sql(contentTable);
      expect(yield* Effect.result(Effect.scoped(Effect.asVoid(acquire(file))))).toMatchObject({
        _tag: "Failure",
        failure: { reason: "history" },
      });
      const projectFile = yield* fileOf;
      const project = open({
        file: projectFile,
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
        programs: [],
        senders: [f.host],
      });
      expect((yield* Effect.scoped(project)).files).toBeUndefined();
      yield* Effect.scoped(Effect.map(acquire(projectFile), (db) => db.exec(fileTable)));
      yield* Effect.flip(Effect.scoped(project));
      for (const schema of [
        fileTable,
        "CREATE TABLE personal_content (id TEXT PRIMARY KEY) STRICT",
        "CREATE TABLE foreign_table (id TEXT)",
      ]) {
        const other = yield* fileOf;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const db = yield* Effect.acquireRelease(
              Effect.sync(() => new DatabaseSync(other)),
              (db) => Effect.sync(() => db.close()),
            );
            db.exec(schema);
          }),
        );
        yield* Effect.flip(Effect.scoped(acquire(other)));
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
