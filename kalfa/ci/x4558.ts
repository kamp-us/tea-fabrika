// Ticket 4558. node x4558.ts <data folder> [repeats]. Kills only children this file started.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { setTimeout as real } from "node:timers/promises";
import { NodeServices } from "@effect/platform-node";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Context, Duration, Effect, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { acquire } from "../os/src/Computer.ts";
import { Build, BuildHost, CI, Read, Settings } from "./src/index.ts";
import * as Local from "./src/local/index.ts";

const say = (value: object) => void writeSync(1, JSON.stringify(value) + "\n");
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
const job = Build.JobName.make("job");
const poll = Duration.millis(20);

// ---- a child: the project (CI over its ledger file) or the build host ----
const child = async ([role, root, cut, clock, lose]: string[]) => {
  // The barrier: say so, then block the whole process. Only a kill ends it.
  const hold = (at: string) => {
    if (at !== cut) return;
    say({ here: at });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  };
  const nameOf = (query: string, p: ReadonlyArray<unknown>) =>
    query.startsWith("INSERT INTO ledger_entries") ? String(p[5])
    : query.startsWith("UPDATE builds SET claimed=1") ? "claimed"
    : query.startsWith("INSERT INTO builds") ? (/HostEnded/.test(String(p[1])) ? "result" : /"actual"/.test(String(p[1])) ? "checkout" : "accepted")
    : query.startsWith("INSERT INTO changes") && /HostWaiting/.test(String(p[1])) ? "asked" : undefined;
  // `written` is inside the open transaction, `saved` is right after its COMMIT.
  const barriers = (db: DatabaseSync): Sqlite.Database => {
    const inner = Sqlite.fromNodeSqlite(db);
    let mark: string | undefined;
    return {
      run: (query, p) => { const rows = inner.run(query, p); mark ??= nameOf(query, p); return rows; },
      transaction: (body) => {
        mark = undefined;
        const answer = inner.transaction(() => { const a = body(); if (mark) hold(mark + ":written"); return a; });
        if (mark) hold(mark + ":saved");
        return answer;
      },
    };
  };
  const open = (file: string) => Effect.acquireRelease(Effect.sync(() => new DatabaseSync(file, { timeout: 5000 })), (db) => Effect.sync(() => db.close()));
  const wait = (ms: number) => Effect.promise(() => real(ms));
  const test = clock === "test";
  const tick = Effect.andThen(test ? TestClock.adjust(poll) : Effect.void, wait(20));
  const settle = Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 300 }), wait(5));
  const stdin = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const body = Effect.gen(function* () {
    if (test) yield* TestClock.setTime(Date.now());
    const options = { database: barriers(yield* open(root + "/host.db")), poll };
    if (role === "host") {
      const script = `echo "$(git rev-parse HEAD) $$" >> ${root}/ran; until [ -e ${root}/release ]; do sleep 0.02; done`;
      yield* Local.serve({ ...options, gitDirectory: root + "/repo/.git", logBytes: 1024, logWait: Duration.seconds(1),
        commands: new Map([[job, ["/bin/sh", "-c", script] as const]]) }).pipe(Effect.forkScoped);
      if (test) yield* TestClock.adjust("1 hour");
      say({ ready: true });
      yield* Effect.raceFirst(Effect.promise(() => stdin.next()), Effect.forever(tick));
      return;
    }
    const file = root + "/project.db";
    const db = lose === "shared" ? yield* open(file) : yield* acquire(file); // `acquire` is how the app opens it: one process only
    const ledger = Context.get(yield* Layer.build(Sqlite.layer(barriers(db))), RemoteLedger);
    const limits = { commits: 10, refs: 10, bytes: 4096, files: 10, diff: 4096, blob: 4096, time: "10 seconds", remote: "10 seconds", kill: "1 second", stale: "1 day" } as const;
    const git = Git.layer({ path: root + "/repo/.git", settings: { limits, committer: { name: "test", email: "test@example.invalid" } } });
    const host = Context.get(yield* Layer.build(Local.layer(options).pipe(Layer.provide(git))), BuildHost.BuildHost);
    let toLose = lose;
    const lost = (what: string) => Effect.suspend(() => { if (toLose !== what) return Effect.void; toLose = ""; return Effect.never; });
    const sent: string[] = [];
    const counted = { ...host, start: (...a: Parameters<typeof host.start>) => Effect.gen(function* () {
      hold("start:before");
      sent.push(a[1]);
      appendFileSync(root + "/attempts", a[1] + "\n");
      yield* lost("start");
      yield* host.start(...a);
      yield* lost("reply");
      hold("start:after");
    }) };
    const losing = { ...ledger, append: ((stream, id, entry, o) => Effect.andThen(entry.type === "Seated" ? lost("seat") : Effect.void, ledger.append(stream, id, entry, o))) as typeof ledger.append };
    const values = { classes: [Build.PriorityClass.make("normal")] as const, slots: Settings.SlotCount.make(1), jobs: [{ name: job, counts: true }] as const, conflicts: Settings.ConflictLimit.make(10) };
    const ci = Context.get(yield* Layer.build(CI.layer(values, Build.Repository.make("sample")).pipe(Layer.provide([Layer.succeed(RemoteLedger, losing), Layer.succeed(BuildHost.BuildHost, counted)]))), CI.CI);
    const facts = Stream.runCollect(ledger.read("ci/sample", Revision.make(0))).pipe(Effect.map((all) => all.map((e) => e.type + ":" + e.id.split(/[^\w]/).at(-1))));
    say({ ready: true });
    while (true) {
      const [word, id = "", commit = ""] = String((yield* Effect.promise(() => stdin.next())).value ?? "end").split(" ");
      const request = Build.RequestId.make(id || "none");
      if (word === "end") return;
      if (word === "ask" || word === "quit") {
        const fiber = yield* ci.request(new Build.BuildRequest({ commit: CommitId.make(commit), class: values.classes[0] }), request).pipe(Effect.result, Effect.forkScoped);
        for (let i = 0; i < 100 && !fiber.pollUnsafe() && !(word === "quit" && toLose === ""); i++) yield* wait(20);
        if (word === "quit") { yield* settle; yield* Fiber.interrupt(fiber); }
        say({ [word]: fiber.pollUnsafe() ? (word === "ask" ? (yield* Fiber.join(fiber))._tag : "gave up") : "no answer" });
        hold("ack");
      }
      if (word === "look") {
        // Nothing is asked here. The clock stood still since the open, so `started` is the test-clock second, of one hour,
        // by which this process had sent a start for this commit.
        let at = 0;
        let started: number | undefined;
        for (const to of [0, 1, 2, 5, 10, 60, 600, 3600]) {
          yield* TestClock.adjust(Duration.seconds(to - at));
          yield* settle;
          at = to;
          if (sent.includes(id)) started ??= to;
        }
        say({ look: { started, facts: (yield* facts).filter((f) => !f.startsWith("Ended")) } });
      }
      if (word === "finish") {
        let state = "";
        for (let i = 0; i < Number(commit || 400) && !/Passed|Failed|Canceled/.test(state); i++) { yield* tick; state = (yield* Effect.result(ci.get(Read.Read.build(Build.buildFor(request))))).pipe((r) => (r._tag === "Success" ? r.success._tag : r.failure._tag)); }
        say({ finish: state });
      }
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  await Effect.runPromise(test ? Effect.provide(body, TestClock.layer()) : (body as Effect.Effect<void>));
  process.exit(0);
};

// ---- the parent ----
type Said = Record<string, any>;
const mine = new Map<number, ReturnType<typeof begin>>();
let ended = 0;
const begin = (root: string, role: string, cut = "-", clock = "live", lose = "-") => {
  const p = spawn(process.execPath, [import.meta.filename, "child", role, root, cut, clock, lose], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, TMPDIR: root } });
  const said: Said[] = [];
  let errors = "";
  p.stderr.on("data", (d) => (errors += d));
  createInterface({ input: p.stdout }).on("line", (l) => (l.startsWith("{") ? said.push(JSON.parse(l)) : (errors += l + "\n")));
  const gone = new Promise<string>((done) => p.on("close", (code, signal) => { mine.delete(p.pid!); ended++; done(signal ?? String(code)); }));
  const until = async (key: string): Promise<any> => {
    for (let i = 0; i < 3000; i++) {
      const at = said.findIndex((s) => key in s);
      if (at >= 0) return said.splice(at, 1)[0]![key];
      if (p.exitCode !== null || p.signalCode !== null) break;
      await real(10);
    }
    throw new Error(`${role} never said ${key} (exit ${p.exitCode}): ${errors.slice(-1500)}`);
  };
  const self = {
    until, gone,
    tell: (text: string) => (p.stdin.write(text + "\n"), until(text.split(" ")[0]!)),
    end: async () => { p.stdin.write("end\n"); assert.equal(await gone, "0", errors); },
    kill: async () => {
      // Ours: still in the map, still our child, still this very command.
      const stat = readFileSync(`/proc/${p.pid}/stat`, "utf8");
      const command = readFileSync(`/proc/${p.pid}/cmdline`, "utf8");
      assert.ok(mine.has(p.pid!) && Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === process.pid && command.includes(root));
      process.kill(p.pid!, "SIGKILL");
      assert.equal(await gone, "SIGKILL");
    },
  };
  mine.set(p.pid!, self);
  return self;
};
const till = async (what: string, ok: () => boolean) => { for (let i = 0; i < 2000; i++) { if (ok()) return; await real(10); } throw new Error("never: " + what); };
let cases = 0;
const scene = (data: string) => {
  const root = `${data}/${++cases}`;
  mkdirSync(root + "/repo", { recursive: true });
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...a], { cwd: root + "/repo", encoding: "utf8" }).trim();
  git("init", "--quiet");
  const commit = (m: string) => (git("commit", "--quiet", "--allow-empty", "-m", m), git("rev-parse", "HEAD"));
  return { root, c1: commit("one"), c2: commit("two") };
};
/** What the files hold, read from a copy, so the look heals nothing in the originals. */
const saved = (root: string) => {
  const to = `${root}/copy-${Date.now()}`;
  mkdirSync(to);
  let journal = "";
  for (const f of ["project.db", "project.db-journal", "host.db", "host.db-journal"]) if (existsSync(`${root}/${f}`)) { copyFileSync(`${root}/${f}`, `${to}/${f}`); if (f.endsWith("journal")) journal += " +" + f; }
  const rows = (f: string, q: string) => { const db = new DatabaseSync(`${to}/${f}`); try { assert.equal(db.prepare("PRAGMA integrity_check").get()!["integrity_check"], "ok"); return db.prepare(q).all().map((r) => Object.values(r).join("/")); } finally { db.close(); } };
  const ci = rows("project.db", "SELECT type FROM ledger_entries WHERE stream='ci/sample' ORDER BY position").join("+") || "nothing";
  const host = rows("host.db", "SELECT json_extract(evidence,'$.state._tag') || CASE claimed WHEN 1 THEN ' taken' ELSE '' END FROM builds").join("+") || rows("host.db", "SELECT json_extract(evidence,'$.state._tag') FROM changes").join("+") || "nothing";
  return `CI: ${ci}; host: ${host}${journal}`;
};
const workers = (root: string, commit: string) => lines(root + "/ran").filter((l) => l.startsWith(commit)).length;
const attemptsOf = (root: string, commit: string) => lines(root + "/attempts").filter((l) => l === commit).length;
const hostEnded = (root: string) => { const db = new DatabaseSync(root + "/host.db", { timeout: 5000, readOnly: true }); try { return db.prepare("SELECT 1 FROM builds WHERE evidence LIKE '%HostEnded%'").all().length > 0; } finally { db.close(); } };
const release = (root: string) => writeFileSync(root + "/release", "");
/** After the cut: the same request again, another request, and one more restart. No count of the first may move but by a real new worker. */
const after = async (s: ReturnType<typeof scene>, p: ReturnType<typeof begin>) => {
  const again = await p.tell(`ask a ${s.c1}`);
  await p.tell(`ask b ${s.c2}`);
  const b = await p.tell("finish b");
  await p.end();
  const last = begin(s.root, "project", "-", "test");
  await last.until("ready");
  await last.tell(`look ${s.c1}`);
  const a = await last.tell("finish a");
  await last.end();
  return { again, "other request": b, "at the end": a, attempts: attemptsOf(s.root, s.c1), workers: workers(s.root, s.c1), "other workers": workers(s.root, s.c2) };
};

const projectCut = async (data: string, cut: string, mode: "up" | "late" | "running" | "done" | "forgets") => {
  const s = scene(data);
  if (mode !== "running") release(s.root);
  let host = mode === "late" ? undefined : begin(s.root, "host");
  await host?.until("ready");
  const first = begin(s.root, "project", cut);
  await first.until("ready");
  if (cut === "none") {
    assert.equal(await first.tell(`ask a ${s.c1}`), "Success");
    const state = await first.tell("finish a");
    const row = { "before the kill": "no kill", look: state, ...(await after(s, first)) };
    await host!.end();
    return row;
  }
  first.tell(`ask a ${s.c1}`).catch(() => {});
  assert.equal(await first.until("here"), cut);
  if (mode === "running") await till("worker", () => workers(s.root, s.c1) === 1);
  if (mode === "done" || mode === "forgets") await till("host ended", () => hostEnded(s.root));
  const attemptsBefore = attemptsOf(s.root, s.c1);
  const workersBefore = workers(s.root, s.c1);
  await first.kill();
  const state = saved(s.root);
  if (mode === "forgets") { const db = new DatabaseSync(s.root + "/host.db", { timeout: 5000 }); db.exec("DELETE FROM builds; DELETE FROM changes"); db.close(); } // planted fault: two workers must be seen
  const second = begin(s.root, "project", "-", "test");
  await second.until("ready");
  const look = await second.tell(`look ${s.c1}`); // before any request, any restart, and (late) any host
  host ??= begin(s.root, "host");
  await (mode === "late" ? host.until("ready") : undefined);
  release(s.root);
  const alone = await second.tell("finish a"); // still nothing asked
  const alonePair = [attemptsOf(s.root, s.c1), workers(s.root, s.c1)].join("/");
  const row = { saved: state, "before the kill": `${attemptsBefore}/${workersBefore}`, look, alone, alonePair, ...(await after(s, second)) };
  await host.end();
  return row;
};
const hostCut = async (data: string, cut: string) => {
  const s = scene(data);
  if (cut !== "worker") release(s.root);
  const first = begin(s.root, "host", cut);
  await first.until("ready");
  const p = begin(s.root, "project", "-", "test");
  await p.until("ready");
  await p.tell(`ask a ${s.c1}`);
  if (cut === "worker") await till("worker", () => workers(s.root, s.c1) === 1);
  else assert.equal(await first.until("here"), cut);
  const before = `${attemptsOf(s.root, s.c1)}/${workers(s.root, s.c1)}`;
  await first.kill();
  release(s.root);
  const pid = Number(lines(s.root + "/ran")[0]?.split(" ")[1]);
  if (pid) await till("the worker to leave by itself", () => !existsSync(`/proc/${pid}`));
  const second = begin(s.root, "host", "-", "test"); // its clock runs one hour ahead before it answers
  await second.until("ready");
  const look = await p.tell(`look ${s.c1}`);
  const alone = await p.tell("finish a 150");
  const again = await p.tell(`ask a ${s.c1}`);
  await p.tell(`ask b ${s.c2}`);
  const other = await p.tell("finish b 150");
  await p.end();
  const last = begin(s.root, "project", "-", "test");
  await last.until("ready");
  const look2 = await last.tell(`look ${s.c1}`);
  const end = await last.tell("finish a 150");
  await last.end();
  await second.end();
  return { saved: saved(s.root), "before the kill": before, look, alone, again, "other request": other, look2, "at the end": end, attempts: attemptsOf(s.root, s.c1), workers: workers(s.root, s.c1), "other workers": workers(s.root, s.c2) };
};
/** 4258: a copy that stays open, and a second one killed. Only with a plain open; the app's own open is tried first. */
const twoCopies = async (data: string, cut: string) => {
  const s = scene(data);
  release(s.root);
  const host = begin(s.root, "host");
  await host.until("ready");
  const only = begin(s.root, "project");
  await only.until("ready");
  const refused = await begin(s.root, "project").until("ready").then(() => "opened", (e: Error) => (/OpenFailed/.test(e.message) ? "refused" : e.message));
  await only.end();
  const stays = begin(s.root, "project", "-", "test", "shared");
  await stays.until("ready");
  const dies = begin(s.root, "project", cut, "live", "shared");
  await dies.until("ready");
  dies.tell(`ask a ${s.c1}`).catch(() => {});
  assert.equal(await dies.until("here"), cut);
  await dies.kill();
  const state = saved(s.root);
  const look = await stays.tell(`look ${s.c1}`);
  const again = await stays.tell(`ask a ${s.c1}`);
  const look2 = await stays.tell(`look ${s.c1}`);
  const stuckWorkers = workers(s.root, s.c1);
  await stays.tell(`ask b ${s.c2}`);
  const healedByOther = await stays.tell("finish a 150");
  await stays.end();
  const last = begin(s.root, "project", "-", "test");
  await last.until("ready");
  const look3 = await last.tell(`look ${s.c1}`);
  const end = await last.tell("finish a");
  await last.tell("finish b");
  await last.end();
  await host.end();
  return { "second copy, the app's way": refused, saved: state, look, again, look2, stuckWorkers, healedByOther, look3, "at the end": end, attempts: attemptsOf(s.root, s.c1), workers: workers(s.root, s.c1), "other workers": workers(s.root, s.c2) };
};
/** 4163: a caller that gives up. A simulated interruption first, then a real kill of that same process. */
const gaveUp = async (data: string, lose: string) => {
  const s = scene(data);
  release(s.root);
  const host = begin(s.root, "host");
  await host.until("ready");
  const first = begin(s.root, "project", "-", "test", lose);
  await first.until("ready");
  const quit = await first.tell(`quit a ${s.c1}`);
  const look = await first.tell(`look ${s.c1}`);
  const alone = await first.tell("finish a 150");
  const before = `${attemptsOf(s.root, s.c1)}/${workers(s.root, s.c1)}`;
  await first.kill();
  const state = saved(s.root);
  const second = begin(s.root, "project", "-", "test");
  await second.until("ready");
  const look2 = await second.tell(`look ${s.c1}`);
  const row = { quit, "simulated: look": look, "simulated: alone": alone, "before the kill": before, saved: state, look2, ...(await after(s, second)) };
  await host.end();
  return row;
};

const parent = async (data: string, repeats: number, only?: string) => {
  mkdirSync(data, { recursive: true });
  const all: [string, () => Promise<Said>][] = [["control", () => projectCut(data, "none", "up")]];
  for (const cut of ["asked:written", "asked:saved", "Requested:written", "Requested:saved", "Seated:written", "Seated:saved", "start:before", "accepted:written"]) all.push([cut, () => projectCut(data, cut, "up")]);
  for (const cut of ["accepted:saved", "start:after", "ack"]) for (const mode of ["late", "running", "done"] as const) all.push([`${cut}, worker ${mode}`, () => projectCut(data, cut, mode)]);
  all.push(["PLANTED host forgets", () => projectCut(data, "ack", "forgets")]);
  for (const cut of ["Ended:written", "Ended:saved"]) all.push([cut, () => projectCut(data, cut, "up")]);
  for (const cut of ["claimed:written", "claimed:saved", "worker", "result:written", "result:saved"]) all.push(["host " + cut, () => hostCut(data, cut)]);
  for (const cut of ["Requested:saved", "Seated:saved"]) all.push(["4258 " + cut, () => twoCopies(data, cut)]);
  for (const lose of ["seat", "start", "reply"]) all.push(["4163 " + lose, () => gaveUp(data, lose)]);
  try {
    for (const [name, run] of all) {
      if (only && !name.includes(only)) continue;
      const seen = new Set<string>();
      for (let i = 0; i < repeats; i++) seen.add(JSON.stringify(await run()));
      for (const row of seen) say({ cut: name, runs: repeats, answers: seen.size, ...JSON.parse(row) });
    }
  } finally {
    const left = mine.size;
    for (const each of [...mine.values()]) await each.kill();
    const workersLeft = Array.from({ length: cases }, (_, i) => lines(`${data}/${i + 1}/ran`)).flat().filter((l) => { const pid = l.split(" ")[1]; return existsSync(`/proc/${pid}`) && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(data); });
    say({ children: ended, "killed at the end": left, "still alive": mine.size, "workers alive": workersLeft.length });
  }
};
const [first = "", ...rest] = process.argv.slice(2);
await (first === "child" ? child(rest) : parent(first, Number(rest[0] ?? 1), rest[1]));
