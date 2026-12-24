// cluster only: is a message whose step died answered after the bug is fixed? The caller here is a fiber that is left
// waiting (no timeout interrupts it), so that giving up on the caller's side cannot be the cause.
import { Effect, Fiber } from "effect";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { model } from "../uniform/cluster.ts";

const rows = (file: string) =>
  SqlClient.SqlClient.use((sql) => sql`SELECT m.tag AS tag, m.kind AS kind, r.payload AS reply FROM cluster_messages m LEFT JOIN cluster_replies r ON r.request_id = m.request_id`).pipe(
    Effect.provide(SqliteClient.layer({ filename: file })),
  );
for (const [title, giveUp] of [["the caller gives up", true], ["the caller stays until the process goes", false]] as const)
  it(`a step that dies, then the fix: ${title}`, async () => {
    const home = { kind: "sqlite", file: join(mkdtempSync(join(tmpdir(), "atlas-poison-")), "p.sqlite") } as const;
    let tries = 0;
    const bad = Effect.suspend(() => (tries++, Effect.die(new Error("bug"))));
    await Effect.runPromise(
      model.life(home, { bad, bump: model.bump }, (copy) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(copy.send("bad", "1"));
          yield* Effect.sleep(1200);
          if (giveUp) yield* Fiber.interrupt(fiber);
        }),
      ) as Effect.Effect<unknown>,
    );
    const between = await Effect.runPromise(rows(home.file) as Effect.Effect<ReadonlyArray<unknown>>);
    let total = -1;
    const answer = await Effect.runPromise(
      model.life(home, { bad: model.bump, bump: model.bump, look: Effect.asVoid(Effect.tap(model.total, (n) => Effect.sync(() => (total = n)))) }, (copy) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(copy.send("bad", "1")).pipe(Effect.timeoutOption(3000));
          yield* copy.send("look", "2");
          return exit._tag === "None" ? "no answer" : exit.value._tag;
        }),
      ) as Effect.Effect<string>,
    );
    console.log(title, { tries, answer, total }, JSON.stringify(between).slice(0, 500));
    expect({ triedMoreThanOnce: tries > 1, answer, total }).toMatchSnapshot();
  }, 60_000);
