import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as deliver from "@kalfa/fabrika/deliver";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { EntryId } from "@kalfa/ledger";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Script, SendDoor, SendFailed, Tree } from "@kalfa/os";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Duration, Effect, FileSystem, Layer, Result, Schema } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { gitSettings, repository } from "./Changes.test-support.ts";
import { database, project, read } from "./CI.test-support.ts";
import { hostAt, type Mode, Seen } from "./Delivery.process.test-support.ts";
import {
  deliveryHost,
  type File,
  landed,
  lost,
  main,
  packWith,
  prepare,
  queued,
  review,
  robot,
  seeder,
  waiting,
} from "./Delivery.test-support.ts";
import { probe } from "./Runner.test-support.ts";

const poll = Duration.millis(20);
const workflow = ".github/workflows/check.yaml";
const settings = "fabrikalfa/app/.fabrikalfa/fabrikalfa.toml";

/** One project file and one local host over memory Git. The host stays while runners come and go. */
const scene = Effect.fnUntraced(function* (others: readonly File[] = [], every = poll) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const seeded = yield* Git.tree(
    Git.empty,
    new Map(
      ["README", workflow, settings].map((path) => [
        Path.make(path),
        { mode: "100644", content: new TextEncoder().encode(path + "\n") },
      ]),
    ),
  );
  const root = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(
    Git.point(Result.getOrThrow(Git.add(seeded.store, root)), Ref.toRef(main), root.id),
  );
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  let sends = 0;
  let loses = false;
  let withdrawing: Parameters<typeof deliveryHost>[4];
  const host = yield* deliveryHost(
    git,
    fromNodeSqlite(yield* database(":memory:")),
    (request) =>
      Effect.suspend(() => {
        sends++;
        return loses ? Effect.andThen(request, lost) : request;
      }),
    undefined,
    (request) => Effect.suspend(() => withdrawing?.(request) ?? request),
  );
  yield* host.setRule(".github/**");
  const pack = yield* packWith(others);
  const installation = yield* prepare(dir + "/project.db", pack, true, every, host.hosts);
  return {
    ...installation,
    ...host,
    pack,
    /** How many requests to queue left the app. */
    sends: () => sends,
    /** What becomes of each later request to take an entry out. */
    onWithdraw: (does: typeof withdrawing) => {
      withdrawing = does;
    },
    /** From now on each reply to a request is lost, after the host did what was asked. */
    loseReplies: () => {
      loses = true;
    },
  };
});
type Scene = Effect.Success<ReturnType<typeof scene>>;
type App = Effect.Success<ReturnType<Scene["open"]>>;

const live = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Effect.Services<ReturnType<typeof scene>> | Effect.Services<ReturnType<Scene["open"]>>
  >,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    TestClock.withLive,
  );
const depth = { arbitrary: { seed: 3840, runs: runsFor({ fast: 3, full: 6 }) } };
const flag = Arbitrary.schema(Schema.Boolean);

/** Waits until the installer has read its Ledger again and again, so what is asserted after it is not only late. */
const looked = Effect.fnUntraced(function* (app: App) {
  const before = app.reads();
  yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => app.reads() > before + 12 }).pipe(
    Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die("no later look came") }),
  );
});
const ask = (
  app: App,
  to: Parameters<App["submit"]>[0],
  id: string,
  commit: string,
  kind = "ready",
) =>
  Effect.map(app.submit(to, id, { _tag: kind, data: { commit } }), ({ _tag }) => {
    expect(_tag).toBe("accepted");
  });
/** The one `landed` event of this delivery, and no second one a while later. */
const once = Effect.fnUntraced(function* (
  app: App,
  target: Parameters<App["landings"]>[0],
  commit: string | undefined,
  sender: unknown,
) {
  yield* app.landings(target, 1);
  yield* Effect.sleep(Duration.times(poll, 8));
  expect(yield* app.landings(target, 1)).toEqual([
    { data: { commit }, identity: { _tag: "stamped", senders: [sender] } },
  ]);
});

/** Takes one thing away and gives it back: the sender's use of the room, the process's leave to do new work, or the program's row. */
const taking = (
  app: App,
  loss: "access" | "pause" | "row",
  { to }: Effect.Success<ReturnType<App["start"]>>,
) =>
  ({
    access: { away: app.team.close, back: app.team.reopen },
    pause: {
      away: app.control("pause", "merger", to),
      back: app.control("resume", "merger", to),
    },
    // A runner that opens without the row takes it away.
    row: { away: Effect.void, back: Effect.void },
  })[loss];

for (const loss of ["access", "pause", "row"] as const)
  // Plants: drop the sender check, the pause check or the row check from what admits a try.
  it.effect.prop(
    `D4 D10 a review that comes while something is in the way (${loss}) queues nothing, and once it is out of the way the change is queued once and lands once`,
    { reopens: flag },
    ({ reopens }) =>
      live(
        Effect.gen(function* () {
          const f = yield* scene();
          const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
          const kept = reopens || loss === "row" ? undefined : yield* f.open("caller");
          const within = <A, E, R>(
            body: (app: App) => Effect.Effect<A, E, R>,
            options: Parameters<typeof f.open>[1] = {},
          ) => (kept ? body(kept) : Effect.scoped(Effect.flatMap(f.open("caller", options), body)));
          const job = yield* within((app) =>
            Effect.gen(function* () {
              yield* app.team.add;
              const job = yield* app.start("deliver as merger", "/public/team");
              yield* ask(app, job.to, "d1", c1);
              yield* app.shows(job.target, waiting(review));
              yield* f.approve(change, c1, robot);
              yield* looked(app);
              yield* taking(app, loss, job).away;
              return job;
            }),
          );
          yield* f.approve(change, c1);
          yield* within(
            (app) =>
              Effect.gen(function* () {
                const held = loss === "row" ? waiting({ _tag: "permission" }) : waiting(review);
                yield* app.shows(job.target, held);
                // A new runner may not hand on the question of a paused process.
                if (loss === "pause") yield* Effect.sleep(Duration.times(poll, 8));
                else yield* looked(app);
                expect(yield* app.shown(job.target)).toEqual({ commit: c1, look: held });
                expect(yield* app.rows).toEqual(["found"]);
                expect([f.sends(), f.entries()]).toEqual([0, 0]);
                yield* taking(app, loss, job).back;
              }),
            loss === "row" ? { rows: [] } : {},
          );
          yield* within((app) =>
            Effect.gen(function* () {
              yield* app.shows(job.target, queued(c1));
              expect(yield* app.landings(job.target, 0)).toEqual([]);
              const m1 = yield* f.merge;
              expect(m1).toBeDefined();
              yield* once(app, job.target, m1, f.caller);
              expect(yield* app.shown(job.target)).toEqual({ commit: c1, look: landed(m1) });
              expect(yield* f.headOf(main)).toBe(m1);
              expect([f.sends(), f.entries()]).toEqual([1, 1]);
            }),
          );
        }),
      ),
    depth,
  );

// Plants: stop looking for an asker who lost access; leave the host alone for one; send again on a lost reply.
it.effect.prop(
  "D4 a merge that comes after the sender lost access is saved and told to nobody, and told once when access is back, with no new request",
  { reopens: flag, loses: flag },
  ({ reopens, loses }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        if (loses) f.loseReplies();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        const { target, m1 } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            yield* app.team.add;
            const { to, target } = yield* app.start("deliver as merger", "/public/team");
            yield* ask(app, to, "d1", c1);
            yield* app.shows(target, queued(c1));
            yield* app.team.close;
            const m1 = yield* f.merge;
            yield* looked(app);
            expect(yield* app.rows).toContain("landed");
            expect(yield* app.landings(target, 0)).toEqual([]);
            expect(yield* app.shown(target)).toEqual({ commit: c1, look: queued(c1) });
            if (reopens) return { target, m1 };
            yield* app.team.reopen;
            yield* once(app, target, m1, f.caller);
            return { target, m1 };
          }),
        );
        const app = yield* f.open("caller");
        if (reopens) yield* looked(app);
        if (reopens) expect(yield* app.landings(target, 0)).toEqual([]);
        if (reopens) yield* app.team.reopen;
        yield* once(app, target, m1, f.caller);
        expect([f.sends(), f.entries()]).toEqual([1, 1]);
      }),
    ),
  depth,
);

// Plant: send again on a lost reply.
it.effect.prop(
  "D8 a merge of a request sent before the pause is told once though the process is paused, and nothing new is sent then or after",
  { reopens: flag, loses: flag },
  ({ reopens, loses }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        if (loses) f.loseReplies();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        const { job, m1 } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const job = yield* app.start("deliver as merger");
            yield* ask(app, job.to, "d1", c1);
            yield* app.shows(job.target, queued(c1));
            yield* taking(app, "pause", job).away;
            const m1 = yield* f.merge;
            if (!reopens) yield* once(app, job.target, m1, f.caller);
            return { job, m1 };
          }),
        );
        const app = yield* f.open("caller");
        yield* taking(app, "pause", job).back;
        yield* once(app, job.target, m1, f.caller);
        expect([f.sends(), f.entries()]).toEqual([1, 1]);
      }),
    ),
  depth,
);

for (const when of ["the review", "the merge"] as const)
  // Plants: read held as gone; look at the host for a held process; look again each poll while it is held.
  it.effect.prop(
    `D11 a process that is down when ${when} comes asks nothing of the host and is told nothing, without access too, and once when it is back`,
    { without: flag },
    ({ without }) =>
      live(
        Effect.gen(function* () {
          const f = yield* scene();
          const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
          const early = when === "the review";
          if (!early) yield* f.approve(change, c1);
          const app = yield* f.open("caller");
          yield* app.team.add;
          const { to, target } = yield* app.start("deliver as merger", "/public/team");
          yield* ask(app, to, "d1", c1);
          yield* app.shows(target, early ? waiting(review) : queued(c1));
          const before = yield* app.told(target);
          yield* app.fall(target);
          if (without) yield* app.team.close;
          yield* Effect.sleep(Duration.times(poll, 8));
          const [looks, reads] = [app.looks(), app.reads()];
          if (early) yield* f.approve(change, c1);
          const m1 = early ? undefined : yield* f.merge;
          yield* Effect.sleep(Duration.times(poll, 16));
          expect(app.looks()).toBe(looks);
          expect(app.reads(), "it waits for the process's facts, not for a clock").toBe(reads);
          expect(yield* app.rows).not.toContain("landed");
          expect(yield* app.told(target)).toEqual(before);
          expect(f.sends()).toBe(early ? 0 : 1);
          yield* app.rise(target);
          if (without) yield* app.team.reopen;
          yield* Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), app.told(target)), {
            until: (all) => all.length > before.length,
          }).pipe(Effect.timeout("8 seconds"));
          yield* Effect.sleep(Duration.times(poll, 8));
          // Its next life reads this answer. The runner that saw it go down runs it no more, so no new question comes.
          expect(yield* app.told(target)).toEqual([...before, early ? queued(c1) : landed(m1)]);
          expect([f.sends(), f.entries()]).toEqual([1, 1]);
        }),
      ),
    depth,
  );

// Plant: read held as gone, and the first one's work ends while it is down.
it.effect.prop(
  "D12 while one process is down another is told of the landing, and the first hears of it once when it is back, though its question is sent again around the restart",
  { again: Arbitrary.schema(Schema.Literals(["while down", "once back", "both"])) },
  ({ again }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        const app = yield* f.open("caller");
        const first = yield* app.start("deliver as first");
        yield* ask(app, first.to, "d1", c1);
        yield* app.shows(first.target, queued(c1));
        const before = yield* app.told(first.target);
        yield* Effect.repeat(Effect.sleep("5 millis"), {
          until: () => app.questions.length > before.length,
        }).pipe(Effect.timeout("8 seconds"));
        const question = app.questions.at(-1)!;
        const resend = app
          .follow(question)
          .pipe(Effect.provideService(ProcessLedger.Recipient, first.target.id));
        yield* app.fall(first.target);
        const second = yield* app.start("deliver as second");
        yield* ask(app, second.to, "d2", c1, "observe");
        yield* app.shows(second.target, queued(c1));
        const m1 = yield* f.merge;
        yield* once(app, second.target, m1, f.caller);
        if (again !== "once back") yield* resend;
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.told(first.target), "nothing while it is down").toEqual(before);
        yield* app.rise(first.target);
        if (again !== "while down") yield* resend;
        yield* Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), app.told(first.target)), {
          until: (all) => all.length > before.length,
        }).pipe(Effect.timeout("8 seconds"));
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.told(first.target), "once").toEqual([...before, landed(m1)]);
        expect([f.sends(), f.entries()]).toEqual([1, 1]);
      }),
    ),
  depth,
);

// Plant: send for `observe`.
it.effect.prop(
  "D3 `observe` alone queues nothing, and it hears of the merge that `ready` asked for under its own asker",
  { swap: flag },
  ({ swap }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        const [a, b] = swap
          ? (["alternate", "caller"] as const)
          : (["caller", "alternate"] as const);
        const { to, target } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open(a);
            const job = yield* app.start("deliver as merger");
            yield* ask(app, job.to, "d1", c1, "observe");
            yield* app.shows(job.target, waiting());
            yield* looked(app);
            expect([f.sends(), f.entries()]).toEqual([0, 0]);
            return job;
          }),
        );
        const app = yield* f.open(b);
        yield* ask(app, to, "d2", c1);
        yield* app.shows(target, queued(c1));
        const m1 = yield* f.merge;
        const told = yield* app.landings(target, 2);
        expect(told.map(({ data }) => data)).toEqual([{ commit: m1 }, { commit: m1 }]);
        expect(new Set(told.map(({ identity }) => JSON.stringify(identity)))).toEqual(
          new Set([a, b].map((who) => JSON.stringify({ _tag: "stamped", senders: [f[who]] }))),
        );
        expect([f.sends(), f.entries()]).toEqual([1, 1]);
      }),
    ),
  depth,
);

// Plants: forget what was told when the project opens again; save a patch set as told and tell it in a later step.
it.effect(
  "RP8 scenario: one push takes the place of a commit that two requests follow, the project closes after an end is saved and before it is told, and `replaced` is told once; a third request that hears of it later ends without a word and shows its end",
  () =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1, push } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        let reached = false;
        f.onWithdraw(() =>
          Effect.gen(function* () {
            reached = true;
            return yield* Effect.never;
          }),
        );
        const { to, target, c2 } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const { to, target } = yield* app.start("deliver as merger");
            yield* ask(app, to, "d1", c1);
            yield* app.shows(target, queued(c1));
            yield* ask(app, to, "d2", c1, "observe");
            yield* app.shows(target, queued(c1));
            const c2 = yield* push;
            yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => reached }).pipe(
              Effect.timeout("8 seconds"),
            );
            return { to, target, c2 };
          }),
        );
        f.onWithdraw(undefined);
        const end = { _tag: "replaced", commit: c2, change: change.number, patchSet: 2 };
        const said = [{ data: { commit: c2 }, identity: { _tag: "stamped", senders: [f.caller] } }];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            yield* app.shows(target, end);
            expect(yield* app.saidOf(target, 1, "replaced")).toEqual(said);
          }),
        );
        const app = yield* f.open("caller");
        yield* ask(app, to, "d3", c1, "observe");
        yield* app.shows(target, end);
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.saidOf(target, 1, "replaced")).toEqual(said);
        expect((yield* app.rows).filter((type) => type === "left")).toHaveLength(3);
      }),
    ),
);

// Plants: tell the replacement before the entry is out; start again with nothing saved; look at the process no more after the project closed.
it.effect.prop(
  "RP8 scenario: a person pushes while the change is queued, the project closes before or after the entry is out, and `replaced` is told once under its asker",
  { after: flag },
  ({ after }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1, push, undo } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        let reached = false;
        // The project closes here: the withdrawal never left, or its reply never came.
        f.onWithdraw((request) =>
          Effect.gen(function* () {
            if (after) yield* request;
            reached = true;
            return yield* Effect.never;
          }),
        );
        const { target, c2 } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            const { to, target } = yield* app.start("deliver as merger");
            yield* ask(app, to, "d1", c1);
            yield* app.shows(target, queued(c1));
            const c2 = yield* push;
            yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => reached }).pipe(
              Effect.timeout("8 seconds"),
            );
            expect(yield* app.rows).toEqual(["found", "asked", "answered", "leaving"]);
            expect(yield* app.shown(target)).toEqual({ commit: c1, look: queued(c1) });
            expect(yield* app.saidOf(target, 0, "replaced")).toEqual([]);
            return { target, c2 };
          }),
        );
        f.onWithdraw(undefined);
        // The push is undone while nobody looks. The end was saved, so it stands.
        yield* undo(c2);
        if (after) expect(yield* f.merge).toBeUndefined();
        const app = yield* f.open("caller");
        yield* app.saidOf(target, 1, "replaced");
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(yield* app.saidOf(target, 1, "replaced")).toEqual([
          { data: { commit: c2 }, identity: { _tag: "stamped", senders: [f.caller] } },
        ]);
        const end = { _tag: "replaced", commit: c2, change: change.number, patchSet: 2 };
        expect(yield* app.shown(target)).toEqual({ commit: c1, look: end });
        expect(yield* f.merge).toBeUndefined();
        expect(yield* f.headOf(main)).not.toBe(c1);
        expect(yield* app.landings(target, 0)).toEqual([]);
        expect(f.sends()).toBe(1);
      }),
    ),
  depth,
);

// Plant: give a delivery no way to know its own job.
it.effect(
  "RP8 scenario: a push of the delivery's own job ends it with no event, and the entry is out",
  () =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1, name, push } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        const app = yield* f.open("caller");
        const { to, target } = yield* app.start("deliver as merger");
        yield* ask(app, to, "d1", c1);
        yield* app.shows(target, queued(c1));
        // The rows a publish of this job leaves. Here the job is the process itself, which sits inside itself.
        const { to: inbox, target: other } = yield* app.start("deliver as writer");
        yield* ask(app, inbox, "w1", "f".repeat(40), "observe");
        yield* app.shows(other, waiting({ _tag: "commit" }));
        const writer = { name: inbox.name, id: inbox.id };
        // The request of the push is that saved message again, sent by this job.
        const stream = InboxLedger.streamOf(inbox.name);
        const [saved] = yield* read(app.ledger, stream);
        const sent = Schema.decodeUnknownSync(ProcessLedger.Addressed)(saved?.body);
        const append = (to: string, id: string, type: string, body: Schema.JsonObject) =>
          app.ledger.append(to, EntryId.make(id), { type, body, metadata: saved!.metadata });
        yield* append(stream, "own", "addressed", {
          ...sent,
          send: { issuer: target.id, local: "own" },
        });
        const at = { project, repository, branch: name, ...writer, request: "own" };
        yield* append("os/branch-outcomes", "asked", "asked", {
          _tag: "asked",
          ...at,
          content: "content",
          program: "/packs/fabrika/changerequest",
          version: "v",
          job: target.id,
          turn: "turn",
          senders: [],
          target: main,
          title: null,
          branchIs: "held",
          parent: c1,
          edit: null,
          commits: [],
        });
        const c2 = yield* push;
        yield* looked(app);
        expect(yield* app.rows).not.toContain("leaving");
        yield* append("os/branch-outcomes", "answered", "answered", {
          _tag: "answered",
          ...at,
          content: "content",
          answer: {
            _tag: "pushed",
            change: change.number,
            patchSet: 2,
            commit: c2,
            account: "bot",
          },
          cause: null,
        });
        yield* app.shows(target, { _tag: "own", commit: c2 });
        yield* Effect.sleep(Duration.times(poll, 8));
        for (const event of ["landed", "replaced", "withdrawn", "failed"])
          expect(yield* app.saidOf(target, 0, event), event).toEqual([]);
        expect(yield* f.merge).toBeUndefined();
        expect(yield* app.rows).toEqual(["found", "asked", "answered", "leaving", "left"]);
      }),
    ),
);

// Plants: leave the app's own settings off the list, or the project's file.
it.effect.prop(
  "R2 a change to the app's own settings or to the project's file waits until the host's rule asks a listed person for it, and that person says yes",
  { first: flag, project: flag },
  ({ first, project }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const path = project ? ".kalfa/kalfa.toml" : settings;
        const { change, c1 } = yield* f.change({ [path]: "relationships = []\n" });
        yield* f.approve(change, c1, robot);
        const app = yield* f.open("caller");
        const { to, target } = yield* app.start("deliver as merger");
        yield* ask(app, to, "d1", c1);
        yield* app.shows(target, waiting({ _tag: "rule", paths: [path] }));
        const paths = [".github/**", ".kalfa/kalfa.toml", "fabrikalfa/app/.fabrikalfa/**"] as const;
        if (first) yield* f.setRule(...paths);
        if (first) yield* app.shows(target, waiting({ _tag: "review", paths, person: true }));
        yield* looked(app);
        expect(f.sends()).toBe(0);
        yield* f.approve(change, c1);
        if (first) return yield* app.shows(target, queued(c1));
        yield* looked(app);
        expect(f.sends()).toBe(0);
        yield* f.setRule(...paths);
        yield* app.shows(target, queued(c1));
        expect(f.sends()).toBe(1);
      }),
    ),
  depth,
);

// Plants: look again after a conflict; end the delivery on an answer that did not go out; answer with a look it had seen; let a defect end the work.
it.effect.prop(
  "D6 a question that is answered already is over when a runner hands it on again, and an answer that does not go out is tried again with no new request",
  { times: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))) },
  ({ times }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        let left = times;
        const app = yield* f.open("caller", {
          answering: (answer) =>
            Effect.suspend(() =>
              left-- <= 0
                ? answer
                : left % 2
                  ? Effect.fail(new SendFailed({ reason: "too-large" }))
                  : Effect.die("private"),
            ),
        });
        const { to, target } = yield* app.start("deliver as merger");
        yield* ask(app, to, "d1", c1);
        yield* app.shows(target, waiting(review));
        expect(left).toBeLessThan(0);
        yield* f.approve(change, c1);
        left = times;
        yield* app.shows(target, queued(c1));
        const m1 = yield* f.merge;
        yield* once(app, target, m1, f.caller);
        expect(f.sends()).toBe(1);
        // One question for each new look, and none for a look it had seen.
        expect(app.questions.map(({ seen }) => seen)).toEqual([null, waiting(review), queued(c1)]);
        const [question] = app.questions;
        yield* app
          .follow(question!)
          .pipe(Effect.provideService(ProcessLedger.Recipient, target.id));
        // One look finds the answer taken. After that nothing reads for it any more.
        yield* Effect.sleep(Duration.times(poll, 8));
        const reads = app.reads();
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(app.reads()).toBe(reads);
        expect(yield* app.landings(target, 1)).toHaveLength(1);
      }),
    ),
  depth,
);

// Plant: end the delivery on an answer that is denied.
it.effect.prop(
  "D4 a sender who loses access between the look and its answer is told nothing then, and all of it once access is back",
  { reopens: flag },
  ({ reopens }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        yield* f.approve(change, c1);
        let close: Effect.Effect<unknown, unknown> = Effect.void;
        let cuts = 0;
        const { target, m1 } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller", {
              answering: (answer) =>
                Effect.suspend(() => {
                  const first = close;
                  close = Effect.void;
                  if (first !== Effect.void) cuts++;
                  return Effect.andThen(Effect.orDie(first), answer);
                }),
            });
            yield* app.team.add;
            const { to, target } = yield* app.start("deliver as merger", "/public/team");
            yield* ask(app, to, "d1", c1);
            yield* app.shows(target, queued(c1));
            close = app.team.close;
            const m1 = yield* f.merge;
            yield* looked(app);
            expect(cuts).toBe(1);
            expect(yield* app.landings(target, 0)).toEqual([]);
            if (reopens) return { target, m1 };
            yield* app.team.reopen;
            yield* once(app, target, m1, f.caller);
            return { target, m1 };
          }),
        );
        const app = yield* f.open("caller");
        if (reopens) yield* app.team.reopen;
        yield* once(app, target, m1, f.caller);
        expect([f.sends(), f.entries()]).toEqual([1, 1]);
      }),
    ),
  depth,
);

// Plant: treat a process that is gone as one that is held.
it.effect.prop(
  "D11 a process that ended is followed no further, and a review that comes after it queues nothing",
  { type: Arbitrary.schema(Schema.Literals(["closing", "released"])) },
  ({ type }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const { change, c1 } = yield* f.change({ [workflow]: "on: push\n" });
        const app = yield* f.open("caller");
        const { to, target } = yield* app.start("deliver as merger");
        yield* ask(app, to, "d1", c1);
        yield* app.shows(target, waiting(review));
        yield* app.close(target, "closing");
        if (type === "released") yield* app.close(target, "released");
        yield* f.approve(change, c1);
        yield* Effect.sleep(Duration.times(poll, 8));
        const reads = app.reads();
        yield* Effect.sleep(Duration.times(poll, 8));
        expect(app.reads()).toBe(reads);
        expect([f.sends(), f.entries()]).toEqual([0, 0]);
      }),
    ),
  depth,
);

it.effect.prop(
  "D6 the installer refuses a pack whose program is not the reviewed one",
  { part: Arbitrary.schema(Schema.Literals(["declaration", "implementation"])) },
  ({ part }) =>
    live(
      Effect.gen(function* () {
        const f = yield* scene();
        const answer = yield* Effect.flip(
          f.select({
            ...f.pack,
            resolve: (selection) =>
              Effect.map(f.pack.resolve(selection), (loaded) => ({
                ...loaded,
                [part]: { ...deliver[part] },
              })),
          }),
        );
        expect(answer).toMatchObject({ _tag: "PackRefused", reason: "mismatch" });
      }),
    ),
  depth,
);

// Plants: wait one poll before the first round; let a defect end the loop; fork it past the runner's scope; start it from a question.
it.effect(
  "DW4 scenario: the rounds over the ended jobs start by themselves as the project opens, the first at once, go on after one that breaks, and stop with the project",
  () =>
    live(
      Effect.gen(function* () {
        for (const every of [poll, Duration.hours(1)]) {
          const f = yield* scene([], every);
          let rounds = 0;
          const upTo = (count: number) =>
            Effect.repeat(Effect.sleep("5 millis"), { until: () => rounds >= count }).pipe(
              Effect.timeoutOrElse({
                duration: "8 seconds",
                orElse: () => Effect.die(`${rounds} of ${count} rounds came`),
              }),
            );
          yield* Effect.gen(function* () {
            const app = yield* f.open("caller", {
              settling: (round) =>
                Effect.suspend(() => (++rounds === 2 ? Effect.die("broken") : round)),
            });
            yield* upTo(every === poll ? 5 : 1);
            expect(app.questions).toEqual([]);
          }).pipe(Effect.scoped);
          const last = rounds;
          yield* Effect.sleep(Duration.times(poll, 8));
          expect(rounds).toBe(last);
          if (every !== poll) expect(rounds).toBe(1);
        }
      }),
    ),
);

const hidden = /QueueHosts|QueueWriter|RefRules|Reviews|codehost|Repository/u;
// Plants: return `QueueHosts` with the port; provide it to the whole runner, as asking for it in `services` would force.
it.effect(
  "P3b scenario: the installer hands over the port of `deliver` alone, and a program finds nothing of the host, from a prompt or from a script",
  () =>
    live(
      Effect.gen(function* () {
        const probed = probe([{ service: deliver.Follow, contract: deliver.follow }]);
        const f = yield* scene([
          probed.file,
          {
            path: "wrap.fab",
            bytes: new TextEncoder().encode("from . use probe\n\nprobe as inner\n"),
          },
        ]);
        // The host's services are there to be found, under names this law would see.
        const names = [...f.local.mapUnsafe.keys()].filter((name) => name.startsWith("@kalfa/"));
        expect(names.filter((name) => hidden.test(name))).toEqual(names);
        expect(names).toHaveLength(10);
        const plan = yield* Script.prepare(f.pack, "/packs/fabrika", "wrap").pipe(
          Effect.provideService(Tree, f.tree),
        );
        const given: string[][] = [];
        const app = yield* f
          .open("caller", {
            beside: plan,
            given: (context) => given.push([...context.mapUnsafe.keys()]),
          })
          .pipe(Effect.provideService(Tree, f.tree));
        expect(given).toEqual([[deliver.Follow.key]]);
        const prompt = yield* app.runner
          .fabsh({
            packs: new Map([["fabrika", f.pack]]),
            script: () => Effect.succeed(plan.declaration),
          })
          .prompt("/public")
          .pipe(Effect.provideService(SendDoor, app.door));
        const type = (line: string) =>
          prompt.line(line).pipe(Effect.provideService(SendDoor, app.door));
        for (const [count, name] of ["probe", "wrap"].entries()) {
          expect((yield* type("from /packs/fabrika use " + name))._tag).toBe("local");
          const started = yield* type(`${name} as at-${name}`);
          expect(started, JSON.stringify(started)).toMatchObject({ _tag: "accepted" });
          yield* probed.found(count + 1);
        }
        for (const keys of yield* probed.found(2)) {
          expect(keys).toContain(deliver.Follow.key);
          expect(keys.filter((key) => hidden.test(key))).toEqual([]);
        }
      }),
    ),
);

// Plants: count the bot as a person; send again on a lost reply.
it.live(
  "D7 scenario: a bot's yes waits, the starter's own review counts, and killed after the request, in the queue and before the answer, one entry lands c1 as m1",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const git = (args: readonly string[], input = "") =>
        execFileSync("git", ["--git-dir", root + "/repo.git", ...args], {
          encoding: "utf8",
          input,
        }).trim();
      git(["init", "--quiet", "--bare"]);
      const blob = git(["hash-object", "-w", "--stdin"], "on: pull_request\n");
      git(["update-index", "--add", "--cacheinfo", `100644,${blob},${workflow}`]);
      const identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
      const base = git([...identity, "commit-tree", git(["write-tree"]), "-m", "seed"]);
      git(["update-ref", "refs/heads/main", base]);
      const host = yield* hostAt(root);
      yield* host.setRule(".github/**");
      const { change, c1 } = yield* host.change({ [workflow]: "on: push\n" });
      yield* host.approve(change, c1, robot);
      const reached = (key: string) => existsSync(root + "/" + key);
      // Node's own handle signals this one child and nothing else: no pid read back, and no process group.
      const start = (mode: typeof Mode.Type) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const child = spawn(
              process.execPath,
              [import.meta.dirname + "/Delivery.process.test-support.ts", mode, root, c1],
              { stdio: ["ignore", "inherit", "inherit"] },
            );
            const ended = new Promise<string>((resolve) => {
              child.once("exit", (code, signal) => resolve(signal ?? String(code)));
            });
            const running = () => child.exitCode === null && child.signalCode === null;
            const until = (key: string) =>
              Effect.promise(async () => {
                while (!reached(key)) {
                  if (!running()) throw new Error(mode + " ended by itself");
                  await setTimeout(10);
                }
              });
            const kill = Effect.promise(async () => {
              expect(child.kill("SIGKILL")).toBe(true);
              expect(await ended).toBe("SIGKILL");
            });
            return { ended, running, until, kill, child };
          }),
          ({ child, ended, running }) =>
            Effect.promise(async () => {
              if (running()) child.kill("SIGKILL");
              await ended;
            }),
        );
      const asked = yield* start("asked");
      // It is written once the program shows that a person's review is missing.
      yield* asked.until("target");
      expect([reached("sends"), host.entries()]).toEqual([false, 0]);
      yield* host.approve(change, c1);
      yield* asked.until("asked");
      yield* asked.kill;
      expect(host.entries()).toBe(1);
      const waits = yield* start("queued");
      yield* waits.until("queued");
      yield* waits.kill;
      const m1 = yield* host.merge;
      const tells = yield* start("saved");
      yield* tells.until("saved");
      yield* tells.kill;
      const last = yield* start("finish");
      expect(yield* Effect.promise(() => last.ended)).toBe("0");

      expect(readFileSync(root + "/sends", "utf8")).toBe("queue\n");
      expect(host.entries()).toBe(1);
      expect(m1).not.toBe(c1);
      expect(git(["rev-parse", "refs/heads/main"])).toBe(m1);
      expect(git(["log", "-1", "--format=%P", m1!])).toBe(`${base} ${c1}`);
      expect(git(["cat-file", "blob", `${m1}:${workflow}`])).toBe("on: push");
      expect(Schema.decodeUnknownSync(Seen)(readFileSync(root + "/seen", "utf8"))).toEqual({
        landings: [{ commit: m1 }],
        shown: { commit: c1, look: landed(m1) },
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
