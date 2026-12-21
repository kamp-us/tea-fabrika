// Throwaway prototype. Can a private Kalfa job resume after an Apple VM restart,
// while another caller or job is refused before the scripted agent sees it?
import { DatabaseSync } from "node:sqlite";

import { Ledger } from "@kalfa/ledger";
import * as SQLite from "@kalfa/ledger/sqlite";
import { Effect, Stream } from "effect";

import { makeHistory } from "./ledger.ts";
import { layer, options, peer, handshake } from "./Peer.test-support.ts";

process.umask(0o077);
const phase = process.argv[2];
if (!["open", "caller", "job", "resume"].includes(phase)) throw Error("unknown phase");
const first = phase === "open";
const p = peer(
  1,
  first
    ? [...handshake(1), { stopReason: "end_turn" }]
    : [{ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } }, {}],
);
const run = Effect.gen(function* () {
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync("PROTOTYPE.sqlite")),
    (db) => Effect.sync(() => db.close()),
  );
  const book = yield* Effect.provide(Ledger, SQLite.layer(SQLite.fromNodeSqlite(db)));
  const h = yield* makeHistory(book, () =>
    Effect.succeed({
      caller: phase === "caller" ? "other" : "owner",
      job: phase === "job" ? "other" : "original",
    }),
  );
  const opts = { ...options(1), folder: process.cwd(), servers: [] };
  const sessions = yield* Stream.runCollect(book.streams("session/"));
  if (first) {
    if (sessions.length) return false;
    const { id } = yield* h.open(opts);
    yield* h.prompt(id, { text: "disposable scripted turn" });
    return true;
  }
  if (sessions.length !== 1) return false;
  const id = sessions[0].slice("session/".length);
  const result = yield* Effect.result(h.reopen(id, opts));
  if (phase !== "resume") return result._tag === "Failure" && result.failure._tag === "NoSession";
  return result._tag === "Success" && !!result.success.last && result.success.remote === p.remote;
}).pipe(Effect.provide(layer({ first: p.row })), Effect.scoped);
const ok = await Effect.runPromise(Effect.catchCause(run, () => Effect.succeed(false)));
const count = (method) => p.calls.filter((c) => c.method === method).length;
const opens = count("session/new"),
  resumes = count("session/resume"),
  prompts = count("session/prompt");
const pass =
  ok &&
  opens === Number(first) &&
  prompts === Number(first) &&
  resumes === Number(phase === "resume") &&
  (phase === "resume" || first || p.calls.length === 0);
console.log({ phase, pass, opens, resumes, prompts });
if (!pass) process.exitCode = 1;
