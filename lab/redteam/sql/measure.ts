// What size costs. Usage: node --no-warnings redteam/sql/measure.ts processes|history   (from lab/)
import { Effect, Exit, Scope } from "effect";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Process } from "../../contenders/sql/kernel.ts";
import { Notes } from "../../contenders/sql/programs/notes.ts";

const dir = mkdtempSync(join(tmpdir(), "redteam-measure-"));
const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect);
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const save = (p: Process<any, any>, id: string) => p.sendEncoded({ id, input: "save", payload: JSON.stringify({ text: `note ${id}` }) });

if (process.argv[2] === "processes") {
  for (const many of [100, 500]) {
    const sub = mkdtempSync(join(dir, "p"));
    const open = async () => {
      const scope = Scope.makeUnsafe();
      const t0 = performance.now();
      const all: Array<Process<any, any>> = [];
      for (let i = 0; i < many; i++) all.push(await run(Process.open(Notes, { filename: join(sub, `${i}.db`) }).pipe(Scope.provide(scope))));
      return { all, scope, each: (performance.now() - t0) / many };
    };
    globalThis.gc?.();
    const before = process.memoryUsage().rss;
    const first = await open();
    for (const [i, p] of first.all.entries()) await run(save(p, `s${i}`));
    const disk = readdirSync(sub).reduce((sum, name) => sum + statSync(join(sub, name)).size, 0);
    const files = readdirSync("/proc/self/fd").length;
    console.log(`${many} processes, one note each: first open ${first.each.toFixed(1)} ms each, ${mb(process.memoryUsage().rss - before)} MB more memory, ${mb(disk)} MB on disk while open, ${files} open file handles`);
    await run(Scope.close(first.scope, Exit.void));
    const closed = readdirSync(sub).reduce((sum, name) => sum + statSync(join(sub, name)).size, 0);
    const again = await open();
    console.log(`  after a restart: open ${again.each.toFixed(1)} ms each, ${(closed / many / 1024).toFixed(0)} KB on disk each when closed`);
    await run(Scope.close(again.scope, Exit.void));
  }
} else {
  const filename = join(dir, "history.db");
  const scope = Scope.makeUnsafe();
  const p = await run(Process.open(Notes, { filename }).pipe(Scope.provide(scope)));
  let n = 0;
  for (const goal of [1_000, 5_000, 20_000]) {
    // Old, handled messages are what a long life leaves. They are written straight in, so that the clock sees 500 saves only.
    const db = new DatabaseSync(filename);
    db.exec("PRAGMA busy_timeout = 5000; BEGIN");
    const inbox = db.prepare("INSERT INTO kalfa_inbox (id, input, payload, state) VALUES (?, 'save', '{\"text\":\"old\"}', 'handled')");
    const outbox = db.prepare("INSERT INTO kalfa_outbox (step, event, payload) VALUES (?, 'saved', '{\"note\":{\"id\":0,\"text\":\"old\"}}')");
    for (; n < goal; n++) outbox.run(Number(inbox.run(`old${n}`).lastInsertRowid));
    db.exec("COMMIT");
    db.close();
    const t0 = performance.now();
    for (let i = 0; i < 500; i++) await run(save(p, `${goal}-${i}`));
    n += 500;
    console.log(`${goal} old inputs: ${((performance.now() - t0) / 500).toFixed(2)} ms for each save`);
  }
  const plan = new DatabaseSync(filename);
  const explain = (sql: string) => plan.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((row) => row["detail"]).join("; ");
  console.log("next input:", explain("SELECT seq FROM kalfa_inbox WHERE state = 'pending' ORDER BY seq LIMIT 1"));
  console.log("a step's events:", explain("SELECT event FROM kalfa_outbox WHERE step = 1 ORDER BY seq"));
  plan.exec("CREATE INDEX i1 ON kalfa_inbox (state, seq); CREATE INDEX i2 ON kalfa_outbox (step)");
  plan.close();
  const t0 = performance.now();
  for (let i = 0; i < 500; i++) await run(save(p, `indexed-${i}`));
  console.log(`the same ${n} inputs with two indexes: ${((performance.now() - t0) / 500).toFixed(2)} ms for each save`);
  await run(Scope.close(scope, Exit.void));
}
rmSync(dir, { recursive: true, force: true });
