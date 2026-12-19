// Only @kalfa/github/test answers requests. No credentials, live client, server or network.
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const [, , dir, mode, fault] = process.argv;
const load = (pkg) => {
  const require = createRequire(join(process.cwd(), "kalfa", pkg, "package.json"));
  return (specifier) => import(pathToFileURL(require.resolve(specifier)));
};
const program = load("program");
const host = load("codehost");
const { Effect, Layer, Option, Result, Schedule, Schema, Stream } = await program("effect");
const { Program, Tool, State } = await program("@kalfa/program");
const { JournalLedger, SupervisorLedger } = await program("@kalfa/program/ledger");
const { Ledger, EntryId } = await program("@kalfa/ledger");
const Sqlite = await program("@kalfa/ledger/sqlite");
const { CodeHost, Comment, Write } = await host("@kalfa/codehost");
const GitHubHost = await host("@kalfa/codehost/github");
const Fake = await host("@kalfa/github/test");
const { GetIssue, PostComment } = await host("./src/github/Routes.ts");

const local = new DatabaseSync(join(dir, "local.db"));
const target = new DatabaseSync(join(dir, "target.db"));
target.exec("CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY, body TEXT)");
const note = (row) => appendFileSync(join(dir, "trace.jsonl"), JSON.stringify(row) + "\n");
const request = { issuer: "process-11", repository: "example/sandbox", number: 7, text: "Review complete." };
const input = Schema.Struct({
  issuer: Schema.String, repository: Schema.String, number: Schema.Int, text: Comment.Text,
});

const fake = Fake.layer([
  Fake.answer(GetIssue, () => ({ number: 7 })),
  Fake.answer(PostComment, ({ params, payload }) => {
    assert.deepEqual({ ...params }, { owner: "example", repo: "sandbox", issue_number: "7" });
    assert.deepEqual({ ...payload }, { body: request.text });
    note({ event: "POST", payload });
    if (fault === "exit-after-accept") {
      // Branch from the exact same local state, before the fake accepts anything.
      assert.equal(local.isTransaction, false);
      copyFileSync(join(dir, "local.db"), join(dir, "before.db"));
    }
    const id = target.prepare("INSERT INTO comments (body) VALUES (?)").run(payload.body).lastInsertRowid;
    assert.equal(target.isTransaction, false);
    if (fault === "exit-after-accept") process.exit(71);
    if (fault === "defect-after-accept" && id === 1) throw new Error("lost before reply");
    if (fault === "malformed-reply") return { id };
    return { id, html_url: "https://example.invalid/issues/7#comment-" + id };
  }, { status: 201 }),
]);
const services = Layer.mergeAll(
  JournalLedger.layer(), SupervisorLedger.layer,
  GitHubHost.layer({ most: 500 }).pipe(Layer.provide(fake)),
).pipe(Layer.provideMerge(Sqlite.layer(Sqlite.fromNodeSqlite(local))));

// Experimental guard only. It records a possible dispatch, never proof of acceptance.
// One stable issuer and delivery per trial. Mismatching parameters are a test failure.
const claim = (ledger, ask, key) => ledger.transaction((tx) => {
  const stream = "dispatch/" + ask.issuer;
  const id = EntryId.make(key);
  const old = tx.get(stream, id);
  if (Option.isSome(old)) {
    assert.deepEqual({ ...old.value.body }, { ...ask });
    return false;
  }
  const saved = tx.append(stream, id, { type: "posting", body: ask });
  assert(Result.isSuccess(saved));
  return true;
});
const post = Tool.make("Post", {
  parameters: input,
  success: Schema.String,
  execute: (ask, key) => Effect.gen(function* () {
    note({ event: "execute", key });
    // Positive control. A different target can atomically deduplicate a stable key.
    if (mode === "keyed") {
      const result = yield* Ledger.use((ledger) =>
        ledger.append("posts/" + ask.issuer, EntryId.make(key), { type: "comment", body: ask }),
      ).pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(target))));
      if (fault === "exit-after-accept") process.exit(71);
      return "posted-" + result.revision;
    }
    if (mode === "guard" && !(yield* claim(yield* Ledger, ask, key))) return "unknown";
    const on = Schema.decodeUnknownSync(Comment.Target)({
      _tag: "OnIssue", id: { repository: ask.repository, number: ask.number },
    });
    const writer = yield* CodeHost.CommentWriter;
    const outcome = yield* Effect.result(writer.write(Write.Write.comment(on, ask.text)));
    if (Result.isFailure(outcome)) {
      assert.equal(outcome.failure._tag, "WriteMayHaveApplied");
      note({ event: outcome.failure._tag });
      return "unknown";
    }
    return "posted-" + outcome.success.id;
  }),
});
const status = State.make("status", { schema: Schema.String, defaultValue: () => "new" });
const announce = Program.make("announce").pipe(
  Program.inputs(input, function* (ask) {
    note({ event: "step", delivery: (yield* Program.Step).id });
    const answer = yield* post(ask);
    if (fault === "exit-after-answer") process.exit(72);
    yield* status.set(answer);
  }),
  Program.outputs(Schema.String, function* () { return yield* status; }),
);
const supervised = Program.supervise(announce, { restart: Schedule.recurs(1) });
const stream = fault === "recover"
  ? Stream.empty
  : Stream.make(Program.deliver(request, { id: Program.DeliveryId.make("review-7") }));
const shown = await Effect.runPromise(
  stream.pipe(supervised(), Stream.runCollect, Effect.provide(services)),
);
note({ event: "output", shown });
target.close();
local.close();
