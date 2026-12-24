import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

import { beforeAll, inject, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as BuildChange from "./BuildChange.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { probe }: typeof BuildChange = load("./BuildChange.test-support.ts");
const { passes }: typeof ScriptStage = load("./ScriptStage.test-support.ts");
let pack: any;
beforeAll(async () => {
  pack = await Effect.runPromise(loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)));
});
const which = process.env["PROBE"]!;
const out = (text: string) => appendFileSync(process.env["PROBE_OUT"]!, text + "\n");
const say = (what: string, x: unknown) => out(`${what}: ${JSON.stringify(x)}`);
const live = TestClock.withLive;
const rowsAt = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = db.prepare("select name from sqlite_master where type='table'").all().map((r: any) => r.name);
    return { db: tables };
  } finally { db.close(); }
};
void rowsAt;

const publication = (f: BuildChange.Scene, life: any) =>
  Effect.gen(function* () {
    const { rows } = yield* Effect.succeed(f);
    void rows;
    const { read } = load("./CI.test-support.ts");
    const pub = (yield* read(life.ledger, "os/branch-outcomes")) as any[];
    const dec = (yield* read(life.ledger, "os/branch-writes")) as any[];
    const looks = yield* read(life.ledger, "os/sends").pipe(Effect.orElseSucceed(() => []));
    void looks;
    say("publication rows", pub.map(({ type, body }: any) => [type, body.id?.slice(0, 8), body.branch, body.answer ?? body.commit?.slice(0, 7) ?? body.change ?? null, body.recovered ?? null]));
    say("decisions", dec.map(({ body }: any) => [body.operation, body.sender, body.push, body.reason ?? null]));
  });
const world = (f: BuildChange.Scene) =>
  Effect.gen(function* () {
    const o = yield* f.outside;
    const names = yield* f.ours("git for-each-ref --format='%(refname:short) %(objectname:short)' refs/heads/fabrikalfa");
    say("world", { branches: names.trim().split("\n"), commits: o.commits.map((c) => c.map((x) => x.slice(0, 7))), changes: (o.changes as any[]).map((c) => ({ number: c.number ?? c.id, state: c.state ?? null, source: c.source ?? null })), paid: f.paid.length, reviews: f.reviews.map((r) => r.slice(0, 7)) });
  });

/** Every reason to wait that the person's own screen has, wherever it is in there. */
const reasons = (x: any, at = ""): string[] =>
  x && typeof x === "object"
    ? Object.entries(x).flatMap(([k, v]) =>
        k === "waits" && Array.isArray(v) && v.length ? [`${at}: ${JSON.stringify(v)}`] : reasons(v, `${at}/${(x as any).name ?? k}`))
    : [];
const second = (f: BuildChange.Scene, life: any, seconds = 200) =>
  Effect.gen(function* () {
    const job = yield* f.start(life, "again");
    for (let n = 0; n < seconds && f.reviews.length === 0; n++) {
      yield* passes(1);
      if (which.endsWith("-red") && (yield* life.told(job)).length) break;
    }
    say("second land told", yield* life.told(job));
    const list = (what: string) =>
      Effect.gen(function* () {
        const screen: any = yield* life.display;
        const seen = yield* Effect.exit(screen.inspect("again"));
        say(what, (seen as any).value?.jobs?.map((j: any) => [j.name, j.state, j.next, j.waits]) ?? String((seen as any).cause));
      });
    yield* list("the job list");
    if (how === "byhand") {
      const o = yield* f.ours("git for-each-ref --format='%(refname:short) %(objectname)' refs/heads/fabrikalfa");
      const [branch, head] = o.trim().split(" ");
      const { target } = load("./SessionFiles.test-support.ts");
      say("typed", (yield* life.type("from /packs/fabrika use changerequest", "use-cr"))._tag);
      say("typed", (yield* life.type(`changerequest --repository ${target.repository} --branch ${branch} --target main as change`, "cr"))._tag);
      yield* passes(5);
      const typed: any = yield* life.type(`@change propose --job hand --turn 1 --base ${head} --title "By hand"`, "propose");
      say("propose typed", typed._tag);
      yield* passes(20);
      yield* world(f);
      yield* publication(f, life);
      yield* list("the job list after the propose");
      yield* f.ours(`git update-ref -d refs/heads/${branch}`);
      out("-- the person deleted the branch");
      for (let n = 0; n < 150 && f.reviews.length === 0; n++) yield* passes(1);
      yield* list("the job list after the delete");
    }
    yield* world(f);
    yield* publication(f, life);
  });
// PROBE=<ref>-<mode>-<nth>-<how>: ref branch|change, mode before|after|late, how open|reopen|twice
const [ref, mode, nth, how] = which.split("-") as [string, any, string, string];
it.effect(which, () =>
  probe((f, git) =>
    Effect.gen(function* () {
      const cut = Effect.gen(function* () {
        const life = yield* f.open;
        yield* f.files(life);
        const job = yield* f.start(life);
        const clock = yield* Effect.forkScoped(passes(1000));
        yield* live(Effect.repeat(Effect.sleep("20 millis"), { until: git.isHeld }));
        out("-- the write is held");
        yield* world(f);
        yield* publication(f, life);
        return { job, life, clock };
      });
      const kill = (life: any) => Effect.map(life.type("kill @tea --yes", "kill"), (r: any) => say("kill", r._tag));
      if (how === "open") {
        const { job, life, clock } = yield* cut;
        yield* Fiber.interrupt(clock);
        yield* kill(life);
        yield* live(Effect.sleep("500 millis"));
        git.release();
        say("first job", yield* life.ends(job));
        out("-- released, first job over");
        yield* world(f);
        yield* publication(f, life);
        yield* second(f, life);
        return;
      }
      const { job } = yield* Effect.scoped(cut);
      out("-- the project is closed");
      yield* world(f);
      say("known", yield* f.known);
      if (how === "twice" || how === "thirdtwice") {
        yield* Effect.scoped(Effect.flatMap(f.open, kill));
        out("-- killed, and the project died again at once");
        say("known", yield* f.known);
      }
      const life = yield* f.open;
      if (how !== "twice" && how !== "thirdtwice") yield* kill(life);
      say("first job", yield* life.ends(job));
      out("-- first job over");
      yield* publication(f, life);
      const list = (name: string) => Effect.gen(function* () {
        const seen = yield* Effect.exit((yield* life.display as any).inspect(name)) as any;
        say("the job list of " + name, (seen as any).value?.jobs?.map((j: any) => [j.name, j.state, j.waits]) ?? "none");
      }) as any;
      if (how === "third" || how === "thirdtwice") {
        const job2 = yield* f.start(life, "again");
        for (let n = 0; n < 220 && f.reviews.length === 0; n++) yield* passes(1);
        yield* list("again");
        yield* world(f);
        git.release();
        yield* live(Effect.sleep("500 millis"));
        out("-- the late write went on: exit " + readFileSync(git.bin + "/orphan.code", "utf8"));
        yield* world(f);
        say("kill again", (yield* life.type("kill @again --yes", "kill2") as any)._tag);
        say("second job", yield* life.ends(job2));
        const job3 = yield* f.start(life, "third");
        for (let n = 0; n < 60; n++) yield* passes(1);
        yield* list("third");
        say("third told", yield* life.told(job3));
        yield* world(f);
        return;
      }
      if (how === "gone") {
        const names = yield* f.ours("git for-each-ref --format='%(refname:short)' refs/heads/fabrikalfa");
        yield* f.ours("git update-ref -d refs/heads/" + names.trim());
        out("-- the person deleted the branch first");
      }
      if (mode === "late") {
        if (how === "moved") {
          const names = yield* f.ours("git for-each-ref --format='%(refname:short)' refs/heads/fabrikalfa");
          say("someone moves the branch first", (yield* f.pushesByHand(names.trim())).slice(0, 7));
        }
        git.release();
        yield* live(Effect.sleep("500 millis"));
        out("-- the late write went on: exit " + readFileSync(git.bin + "/orphan.code", "utf8"));
        yield* world(f);
      }
      yield* second(f, life);
    }) as any, pack, mode, ref === "branch" ? "refs/heads/fabrikalfa/" : "refs/changes/", Number(nth)), 190_000);
