import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { type Ledger, StorageFailed, TooBig } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Clock, Deferred, Effect, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { passkey } from "./Approval.test-support.ts";
import { terminal } from "./ApprovalWords.ts";
import { nameOf } from "./ProjectStart.test-support.ts";
import {
  cut,
  depth,
  fields,
  keyOf,
  many,
  rootName,
  service,
  world,
} from "./RestartOffer.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const steps = ["ada", "again", "noor", "stop", "time", "reopen"] as const;
const keys = Arbitrary.schema(
  Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))).check(
    Schema.isMinLength(steps.length),
    Schema.isMaxLength(steps.length),
  ),
);
/** The same steps in a drawn order. */
const shuffled = (keys: readonly number[]) =>
  steps
    .map((step, i) => ({ step, key: keys[i]! }))
    .sort((a, b) => a.key - b.key)
    .map(({ step }) => step);

// Plants: key the saved approval by the request, and two people who say yes at once get two; let the waiting fiber start a life
// without an approval. A stop is looked for in more than one place, and M3 shows the one at the admission.
it.effect.prop(
  "M1 two approvals, a stop, old alarms and a reopen, in any order, give at most one life, and none after a stop",
  { ...draws, keys, kill: Arbitrary.schema(Schema.Boolean) },
  ({ keys, kill, ...draw }) =>
    Effect.gen(function* () {
      // Two people say yes one after the other, and at the same moment.
      for (const together of [false, true]) {
        const f = yield* world(draw);
        const failed = yield* f.exhaust;
        const offer = keyOf(f.actual.id, failed);
        const { member, owner } = f.people;
        const links = new Map<string, string>();
        const open = Effect.fnUntraced(function* (who: typeof member, name: string) {
          const page = yield* f.ask(who, name, { offer });
          if (page._tag === "restartPage") links.set(name, page.link);
          return page;
        });
        // Both pages are open before anybody says yes.
        expect((yield* open(member, "ada"))._tag).toBe("restartPage");
        expect((yield* open(owner, "noor"))._tag).toBe("restartPage");
        const mail = yield* f.stream(InboxLedger.streamOf(service));
        const [lives, starts, ran] = [yield* f.lives, yield* f.count("started"), f.ran.length];
        const done: string[] = [];
        let winner: string | undefined;
        const press = Effect.fnUntraced(function* (name: "ada" | "noor") {
          const who = name === "ada" ? member : owner;
          if (!links.has(name)) yield* open(who, name);
          const link = links.get(name);
          if (!link) return;
          const end = yield* Effect.flatMap(f.press(link, who.key), ({ answer }) => answer);
          expect(end._tag).toBe("done");
          if (!done.includes("stop")) winner ??= who === member ? f.member : f.owner;
        });
        for (const step of shuffled(keys)) {
          if (step === "ada" && together)
            yield* Effect.all([press("ada"), press("noor")], { concurrency: "unbounded" });
          else if (step === "ada" || (step === "noor" && !together)) yield* press(step);
          if (step === "again") yield* f.ask(member, "ada", { offer });
          if (step === "stop") yield* f.end(kill ? "kill" : "stop");
          if (step === "time") yield* TestClock.adjust("20 seconds");
          if (step === "reopen") {
            links.clear();
            yield* f.reopen();
          }
          done.push(step);
          yield* quiet;
        }
        yield* TestClock.adjust("1 minute");
        yield* quiet;
        const rows = yield* f.rows;
        const why = done.join(" ");
        expect(
          rows.map((row) => row.body),
          why,
        ).toMatchObject(
          winner === undefined ? [] : [{ failed, by: { _tag: "member", human: winner } }],
        );
        const added = (yield* f.lives).slice(lives.length);
        const begun = (yield* f.count("started")) - starts;
        expect(added.length, why).toBeLessThanOrEqual(rows.length);
        expect(begun, why).toBeLessThanOrEqual(added.length);
        expect(f.ran.length - ran, why).toBeLessThanOrEqual(begun);
        // A reopen may cut the life before its step, and it is then the same life that goes on.
        if (winner !== undefined && done.indexOf("stop") > done.indexOf("ada"))
          expect(added, why).toEqual([fields(rows[0]!)["next"]]);
        expect(yield* f.stream(InboxLedger.streamOf(service)), why).toEqual(mail);
      }
    }).pipe(Effect.scoped),
  many,
);

const moment = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })));
// Plant: admit the approved life without a look at the saved stop.
it.effect.prop(
  "M3 a stop saved before the approved life is admitted leaves no life, and one saved after it leaves that one alone",
  { ...draws, moment },
  ({ moment: drawn, ...draw }) =>
    Effect.gen(function* () {
      // The first two are before the life is admitted. The others are at it or after it.
      for (const moment of new Set([0, 1, drawn])) {
        const hook = { left: Infinity, act: Effect.void as Effect.Effect<void> };
        const f = yield* world(draw, {
          over: (ledger): Ledger["Service"] => ({
            ...ledger,
            transaction: (run) =>
              Effect.suspend(() => (hook.left-- === 0 ? hook.act : Effect.void)).pipe(
                Effect.andThen(ledger.transaction(run)),
              ),
          }),
        });
        yield* f.exhaust;
        yield* quiet;
        const before = yield* f.lives;
        // The person who stops it is no part of the life's own work, so the stop comes from this fiber.
        const reached = yield* Deferred.make<void>();
        const stopped = yield* Deferred.make<void>();
        hook.act = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(stopped));
        const ran = f.ran.length;
        const ended = yield* f.count("ended");
        hook.left = moment;
        yield* f.approve(f.people.member, "r1");
        // The approved life dies on the same message and rests. A moment after that never comes by itself, so the stop comes at rest.
        const came = yield* Effect.raceFirst(
          Effect.as(Deferred.await(reached), true),
          Effect.as(Effect.andThen(f.reaches("ended", ended + 1), quiet), false),
        );
        if (moment < 2) expect(came, "at " + moment).toBe(true);
        yield* f.end();
        const admitted = (yield* f.lives).length - before.length;
        // The first look is after the stop, and the second one is the admission itself.
        if (moment < 2) expect(admitted, "at " + moment).toBe(0);
        yield* Deferred.succeed(stopped, undefined);
        yield* TestClock.adjust("1 minute");
        yield* quiet;
        const lives = (yield* f.lives).length - before.length;
        expect(lives).toBe(admitted);
        expect(f.ran.length - ran).toBeLessThanOrEqual(admitted);
        yield* until(Effect.map(f.facts, (all) => all.at(-1)?.type === "released"));
        expect((yield* f.facts).at(-1)?.type).toBe("released");
      }
    }).pipe(Effect.scoped),
  many,
);

const faults = [
  "another member's passkey",
  "a passkey the project does not have",
  "nobody touched the passkey",
  "another pid",
  "another process",
  "another project",
  "another request",
  "access ended",
  "the passkey was removed",
] as const;
// Plants: skip the check of the proof; read the approver's access only before the page.
it.effect.prop(
  "M4 a proof that is not this person's, for this failure, in this project now, saves nothing",
  { ...draws, fault: Arbitrary.schema(Schema.Literals(faults)) },
  ({ fault: drawn, ...draw }) =>
    Effect.gen(function* () {
      for (const fault of new Set([drawn, "access ended", "another member's passkey"] as const)) {
        const f = yield* world(draw);
        const failed = yield* f.exhaust;
        const page = yield* f.ask(f.people.member, "r1");
        if (page._tag !== "restartPage") return expect.fail(page._tag);
        const other = Process.Pid.make(crypto.randomUUID());
        const changes: Partial<Record<typeof fault, readonly [string, string]>> = {
          "another pid": [failed, other],
          "another process": [f.actual.id, other],
          "another project": [f.project, "elsewhere"],
          "another request": ["r1", "r2"],
        };
        const swap = changes[fault];
        // The member's own device signs both: a project lets nobody else remove a person's passkey.
        const drop = (key: Parameters<typeof Change.Revoked.make>[0]["key"]) =>
          f.h.submit(Change.Revoked.make({ project: f.project, key }), f.other);
        if (fault === "access ended") yield* drop(f.h.mine.prepared.key);
        if (fault === "the passkey was removed") yield* drop(f.people.member.key.key);
        const stranger = passkey();
        const { answer } = yield* f.press(
          page.link,
          fault === "another member's passkey"
            ? f.people.owner.key
            : fault === "a passkey the project does not have"
              ? stranger
              : f.people.member.key,
          swap && ((body) => body.replaceAll(...swap)),
          fault === "nobody touched the passkey" ? 0 : undefined,
        );
        const end = yield* answer;
        expect(JSON.stringify(end), fault).not.toContain("runs again");
        yield* quiet;
        expect(yield* f.rows, fault).toEqual([]);
        expect(
          (yield* f.facts).filter((row) => "approval" in fields(row)),
          fault,
        ).toEqual([]);
        expect(yield* f.offers(f.people.owner), fault).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  many,
);

// Plant: key the saved approval by the process alone, and nobody can approve the next failure.
it.effect.prop(
  "M5 a late copy of an old approval starts nothing, and the next failure needs its own",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const failed = yield* f.exhaust;
      const { member, owner } = f.people;
      const old = yield* f.ask(owner, "late");
      if (old._tag !== "restartPage") return expect.fail(old._tag);
      yield* f.approve(member, "r1");
      yield* f.reaches("ended", 2);
      const next = (yield* f.pidsOf("started")).at(-1)!;
      expect(next).not.toBe(failed);
      const saved = Effect.all([f.rows, f.facts, f.lives]);
      const before = yield* saved;
      const offer = keyOf(f.actual.id, failed);
      expect(yield* f.ask(member, "r1", { offer })).toMatchObject({ next, mine: true });
      expect(yield* f.ask(owner, "r3", { offer })).toMatchObject({ next, mine: false });
      const late = yield* Effect.flatMap(f.press(old.link, owner.key), ({ answer }) => answer);
      expect(late).toMatchObject({ _tag: "done" });
      yield* TestClock.adjust("1 minute");
      yield* quiet;
      expect(yield* saved).toEqual(before);
      expect(yield* f.offers()).toMatchObject([{ failed: next }]);
      f.state.broken = false;
      yield* f.approve(owner, "r4");
      yield* until(Effect.map(f.rows, (all) => all.length === 2));
      expect((yield* f.rows).map(fields)).toMatchObject([{ failed }, { failed: next }]);
      yield* f.reaches("started", (yield* f.pidsOf("ended")).length + 1);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: give each request a pid of its own; ask for a passkey before the look for an attempt; answer a removed person.
it.effect.prop(
  "M6 a lost reply and a second member meet the one attempt with no passkey, and a person without access learns nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.exhaust;
      const { member, owner } = f.people;
      const at = yield* Clock.currentTimeMillis;
      yield* f.approve(member, "r1");
      yield* until(Effect.map(f.rows, (all) => all.length === 1));
      const [row] = yield* f.rows;
      const { next } = fields(row!);
      const attempt = { _tag: "restarted", name: service, human: f.member, at, next };
      // Before and after the life that dies again: the request was for the first failure.
      expect(yield* f.ask(member, "r1")).toEqual({ ...attempt, mine: true });
      expect(yield* f.ask(owner, "r2", { offer: row!.id })).toEqual({ ...attempt, mine: false });
      yield* f.reaches("ended", 2);
      expect(yield* f.ask(member, "r1")).toEqual({ ...attempt, mine: true });
      expect(yield* f.rows).toHaveLength(1);
      expect((yield* f.lives).filter((pid) => pid === next)).toHaveLength(1);
      yield* f.h.submit(
        Change.Revoked.make({ project: f.project, key: f.h.theirs.prepared.key }),
        f.device,
      );
      const refused = yield* Effect.flip(
        f.h.reach(owner.computer, {
          _tag: "restart",
          request: f.id("r5"),
          name: service,
          offer: row!.id,
        }),
      );
      expect(refused).toMatchObject({ _tag: "ConnectionFailed", reason: "access" });
      for (const secret of [next, f.member, f.actual.id])
        expect(JSON.stringify(refused)).not.toContain(secret);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take the first approval that names the last life.
it.effect.prop(
  "M6 a request that names no failure meets the newest attempt, also before its life begins",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { member, owner } = f.people;
      yield* f.exhaust;
      yield* f.approve(member, "r1");
      yield* f.reaches("ended", 2);
      // The project's computer stops, so the second approval waits for its life.
      yield* f.now.at.close;
      yield* f.approve(owner, "r2");
      const all = (yield* f.rows).map(fields);
      expect(all).toHaveLength(2);
      expect(all[1]!.failed).toBe(all[0]!.next);
      expect(yield* f.ask(member, "r3")).toMatchObject({
        _tag: "restarted",
        next: all[1]!.next,
        mine: false,
      });
      expect(yield* f.rows).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: approve a process whose build is not installed.
it.effect.prop(
  "M7 the same process comes back on the same build, with its journal, its pause, its mail and its one send",
  { ...draws, gone: Arbitrary.schema(Schema.Boolean) },
  ({ gone, ...draw }) =>
    Effect.gen(function* () {
      const marks: string[] = [];
      const last = yield* Deferred.make<void>();
      const paused = yield* Deferred.make<void>();
      const f = yield* world(draw, {
        work: Effect.fnUntraced(function* (n, build) {
          marks.push(n + " on " + build);
          if (n !== cut) return;
          yield* Process.send(nameOf("board"), { _tag: "work", data: { n: 60 } }).pipe(
            Effect.orDie,
          );
          if (marks.length !== 3) return;
          yield* Deferred.succeed(last, undefined);
          yield* Deferred.await(paused);
        }),
      });
      // A person pauses it in the last life it has of its own.
      yield* Deferred.await(last).pipe(
        Effect.andThen(f.hold("pause")),
        Effect.andThen(Deferred.succeed(paused, undefined)),
        Effect.forkScoped,
      );
      yield* f.exhaust;
      const sent = () => f.seen.work.filter(({ n }) => n === 60).length;
      yield* until(Effect.sync(() => sent() > 0));
      expect(sent()).toBe(1);
      const journals = Effect.map(Stream.runCollect(f.ledger.streams("journal/")), (all) =>
        all.filter((stream) => stream.startsWith("journal/tracker")),
      );
      const journal = yield* journals;
      expect(journal).toHaveLength(1);
      f.state.broken = false;
      if (gone) {
        // The build it ran is not installed: nobody can approve, and the offer stays.
        const page = yield* f.ask(f.people.member, "r0");
        if (page._tag !== "restartPage") return expect.fail(page._tag);
        yield* f.reopen(yield* f.newer(false));
        expect(yield* f.ask(f.people.member, "r1")).toMatchObject({ reason: "missing" });
        expect(yield* f.rows).toEqual([]);
        expect(yield* f.offers()).toHaveLength(1);
      }
      yield* f.reopen(yield* f.newer(true));
      marks.length = 0;
      yield* f.approve(f.people.member, "r2");
      yield* until(Effect.sync(() => marks.length > 0));
      yield* quiet;
      expect(marks).toEqual([cut + " on 0"]);
      const facts = yield* f.facts;
      expect(facts.filter((row) => row.type === "starting")).toHaveLength(1);
      const [row] = yield* f.rows;
      expect(facts.findLast((row) => row.type === "started")?.body).toMatchObject({
        id: f.actual.id,
        pid: fields(row!)["next"],
      });
      expect(fields(row!)["version"]).toBe(
        fields(facts.find(({ type }) => type === "starting")!)["version"],
      );
      expect(yield* journals).toEqual(journal);
      // The pause lets the request finish that had begun, and still holds back the next one.
      expect((yield* f.now.at.project.work(f.actual, 8))._tag).toBe("accepted");
      yield* quiet;
      expect(marks).toEqual([cut + " on 0"]);
      yield* f.hold("resume");
      yield* until(Effect.sync(() => marks.length > 1));
      expect(marks).toEqual([cut + " on 0", "8 on 0"]);
      expect(sent()).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let the waiting fiber start the life of any held service.
it.effect.prop(
  "M10 a deploy, a timer, a reopen, new mail and a wake start nothing while no member approved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.exhaust;
      const saved = Effect.all([f.lives, f.count("started")]);
      const before = yield* saved;
      const nothing = Effect.fnUntraced(function* (after: string) {
        yield* quiet;
        expect(yield* saved, after).toEqual(before);
        expect(yield* f.offers(), after).toHaveLength(1);
      });
      yield* f.now.at.project.deploy(f.file("again", f.lines));
      yield* nothing("a deploy");
      yield* TestClock.adjust("1 hour");
      yield* nothing("an hour");
      expect((yield* f.now.at.project.work(f.actual, 9))._tag).toBe("refused");
      yield* nothing("mail");
      yield* f.reopen();
      yield* TestClock.adjust("1 minute");
      yield* nothing("a reopen");
      yield* f.now.at.project.deploy(f.file("more", [...f.lines, "summon board as other"]));
      yield* nothing("a new line in the start file");
      expect(f.ran.every((n) => n === cut)).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: write one more row under the approver's name.
it.effect.prop(
  "M11 the approver's name is on the approval alone: the rerun has the rights of the message it runs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.exhaust;
      const senders = () => f.seen.work.filter(({ n }) => n === cut).map((w) => w.metadata);
      const all = f.history(f.ledger);
      const before = yield* all;
      const first = senders()[0];
      f.state.broken = false;
      yield* f.approve(f.people.owner, "r1");
      yield* f.reaches("started", (yield* f.count("ended")) + 3);
      yield* until(Effect.sync(() => senders().length === 4));
      yield* quiet;
      expect(senders()).toEqual([first, first, first, first]);
      const added = (yield* all).slice(before.length);
      const named = JSON.stringify(f.owner);
      const theirs = added.filter((row) => JSON.stringify(row.metadata).includes(named));
      expect(theirs.map((row) => row.stream + " " + row.type).toSorted()).toEqual([
        "os/restarts restart",
        "processes/tracker owed",
      ]);
      expect(added.some((row) => row.stream === "os/lives")).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: offer a service that still runs; say when it was asked and not when it failed. The facts take an offer away in more
// than one place, so no single fault keeps it after an approval or a stop.
it.effect.prop(
  "M12 one offer for one failure, read from what is saved: the same after a reopen, on both ways in, and gone after an approval or a stop",
  { ...draws, stopped: Arbitrary.schema(Schema.Boolean) },
  ({ stopped, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      expect(yield* f.offers()).toEqual([]);
      yield* f.exhaust;
      const failed = (yield* f.pidsOf("started")).at(-1)!;
      const offer = {
        project: f.project,
        computer: f.computer,
        name: service,
        id: f.actual.id,
        failed,
        since: 0,
      };
      expect(yield* f.offers()).toEqual([offer]);
      expect(yield* f.offers(f.people.owner)).toEqual([offer]);
      yield* f.reopen();
      expect(yield* f.offers()).toEqual([offer]);
      expect(yield* f.ask(f.people.member, "r1")).toMatchObject({ _tag: "restartPage", offer });
      for (const [i, name] of ["board", "nobody", "rooms/public", "root"].entries())
        expect(yield* f.ask(f.people.member, "n" + i, { name: nameOf(name) })).toEqual({
          _tag: "noRestart",
          name,
          reason: "nothing",
        });
      if (stopped) yield* f.end();
      else {
        f.state.broken = false;
        yield* f.approve(f.people.member, "r2");
        yield* until(Effect.sync(() => f.ran.length === 4));
      }
      yield* until(Effect.map(f.offers(), (all) => all.length === 0));
      expect(yield* f.offers()).toEqual([]);
      // Once the work that failed is done, the service just runs.
      yield* quiet;
      expect(yield* f.ask(f.people.owner, "r3")).toMatchObject({ reason: "nothing" });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: wait for the wake alone.
it.effect.prop(
  "M1 a wake that is lost only delays the approved life until the next look",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const state = { deaf: false };
      const f = yield* world(draw, {
        over: (ledger): Ledger["Service"] => ({
          ...ledger,
          wait: (...args) =>
            Effect.suspend(() => {
              const heard = ledger.wait(...args);
              return args[0] === ProcessLedger.streamOf(service)
                ? Effect.flatMap(heard, () => (state.deaf ? Effect.never : heard))
                : heard;
            }),
        }),
      });
      yield* f.exhaust;
      yield* quiet;
      state.deaf = true;
      f.state.broken = false;
      const before = yield* f.count("started");
      yield* f.approve(f.people.member, "r1");
      yield* quiet;
      expect(yield* f.count("started")).toBe(before);
      yield* TestClock.adjust("10 seconds");
      yield* f.reaches("started", before + 1);
    }).pipe(Effect.scoped),
  depth,
);

/** What `ps` says of the service to a member in its room. */
const psOf = Effect.fnUntraced(function* (f: Effect.Success<ReturnType<typeof world>>) {
  const { jobs } = yield* f.ps;
  const job = jobs.find(({ id }) => id === f.actual.id);
  return job && { state: job.state, next: job.next };
});
// Plants: say `wait` for every held job; work the next step out from an idle inbox alone.
it.effect.prop(
  "A6 `ps` names the one step that moves a held service: a restart where a member can approve, else a stop and a start under a new name, which then works",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const page of [true, false]) {
        const f = yield* world(draw, page ? {} : { page: false });
        expect(yield* psOf(f)).toEqual({ state: "idle", next: "send input" });
        yield* f.exhaust;
        expect(yield* psOf(f)).toEqual({
          state: "exhausted",
          next: page ? "restart" : "stop, then start it under a new name",
        });
        f.state.broken = false;
        if (page) {
          yield* f.approve(f.people.member, "r1");
          yield* until(Effect.map(psOf(f), (job) => job?.state === "idle"));
          expect(yield* psOf(f)).toEqual({ state: "idle", next: "send input" });
          continue;
        }
        // The advice as a member follows it, at a prompt in the service's room.
        const p = yield* f.prompt(f.people.member, () => {});
        const prompt = yield* p.run(p.shell.prompt("/packs/sample"));
        const say = (line: string, id: string) => p.run(prompt.line(line, f.id(id)));
        expect(yield* say("stop @tracker", "ask")).toMatchObject({
          _tag: "confirmationRequired",
          question: { line: "stop @tracker --yes" },
        });
        expect(yield* say("stop @tracker --yes", "yes")).toMatchObject({ _tag: "ending" });
        yield* until(Effect.map(f.facts, (all) => all.at(-1)?.type === "released"));
        expect((yield* f.facts).at(-1)?.type).toBe("released");
        expect((yield* psOf(f))?.state ?? "ended").toBe("ended");
        // The same name keeps its answer, so the person gives the line a new name.
        const same = yield* f.now.at.project.deploy(f.file("same", f.lines));
        expect(same.find(({ name }) => name === service)?.status).toBe("stopped");
        const reports = yield* f.now.at.project.deploy(
          f.file("new", ["summon tracker as tracker2", "summon board as board"]),
        );
        const again = reports.find(({ name }) => name === "tracker2");
        expect(again?.status).toBe("started");
        expect((yield* f.now.at.project.work(again!.actual!, 11))._tag).toBe("accepted");
        yield* until(Effect.sync(() => f.ran.includes(11)));
        expect(f.ran).toContain(11);
      }
    }).pipe(Effect.scoped),
  depth,
);

const died = Effect.die(new Error("the service failed"));
const trouble = ProcessLedger.hostWork(Effect.die(new Error("the host failed")));
const [own, theirs] = ["own", "host"] as const;
/** A service that dies of these faults in turn, one for each life, and then works. */
const dying = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  faults: ReadonlyArray<typeof own | typeof theirs>,
  options: Parameters<typeof world>[1] = {},
) {
  const left = [...faults];
  const f = yield* world(draw, {
    ...options,
    work: (n) =>
      Effect.suspend(() => {
        const fault = n === cut ? left.shift() : undefined;
        return fault === undefined ? Effect.void : fault === own ? died : trouble;
      }),
  });
  f.state.broken = false;
  return { f, left };
});
/** What a member meets: the service is held on this one failure, and only an approval moves it. */
const waits = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof world>>,
  request: string,
  why: string,
) {
  const [failed, started] = [(yield* f.pidsOf("ended")).at(-1)!, yield* f.pidsOf("started")];
  expect(failed, why).toBe(started.at(-1));
  expect(yield* psOf(f), why).toEqual({ state: "exhausted", next: "restart" });
  expect(yield* f.offers(), why).toMatchObject([{ name: service, id: f.actual.id, failed }]);
  expect((yield* f.ask(f.people.member, request))._tag, why).toBe("restartPage");
  yield* TestClock.adjust("1 minute");
  yield* quiet;
  expect(yield* f.pidsOf("started"), why).toEqual(started);
});

// Plant: save the end of a held service only when it is at fault itself, and `ps` says `working` of a service that nothing runs.
for (const [what, faults] of [
  ["the host's trouble alone", [theirs, theirs, theirs]],
  ["its own error and then the host's trouble", [own, theirs, theirs]],
  ["the host's trouble and then its own error", [theirs, theirs, own]],
] as const)
  it.effect.prop(
    `M20 a service whose restarts ran out on ${what} waits for a member, before and after a reopen, and so does the approved life that meets the host's trouble`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        for (const between of [false, true]) {
          const { f, left } = yield* dying(draw, [...faults, theirs]);
          yield* f.exhaust;
          expect(left, "one life for each").toHaveLength(1);
          yield* waits(f, "r1", "out of restarts");
          yield* f.reopen();
          yield* quiet;
          yield* waits(f, "r2", "opened again");
          // The approved life meets trouble too. It is one life, and the next one needs its own approval.
          yield* f.approve(f.people.member, "r3");
          yield* f.reaches("ended", 2);
          expect(left).toHaveLength(0);
          yield* waits(f, "r4", "the approved life");
          if (between) {
            yield* f.reopen();
            yield* quiet;
            yield* waits(f, "r5", "the approved life, opened again");
          }
          const before = yield* f.count("started");
          yield* f.approve(f.people.member, "r6");
          yield* until(Effect.map(psOf(f), (job) => job?.state === "idle"));
          expect(yield* psOf(f)).toEqual({ state: "idle", next: "send input" });
          expect(yield* f.count("started")).toBe(before + 1);
          expect(yield* f.offers()).toEqual([]);
          expect(f.ran).toEqual(Array.from({ length: faults.length + 2 }, () => cut));
        }
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: save an end at the first trouble of the host.
it.effect.prop(
  "M21 trouble of the host while a service has restarts left ends nothing and offers nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* dying(draw, [theirs, theirs]);
      yield* f.now.at.project.work(f.actual, cut);
      yield* until(Effect.map(psOf(f), (job) => job?.state === "idle"));
      expect(yield* psOf(f)).toEqual({ state: "idle", next: "send input" });
      expect(f.ran).toHaveLength(3);
      expect(yield* f.count("ended")).toBe(0);
      expect(yield* f.offers()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let the guard's `unsaved` call storage that is down a failure for good, and the service is dead with no end saved.
it.effect.prop(
  "M22 storage that is down when the last end of a service is saved leaves it unsaved, and it is saved once storage is back, in the same open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const state = { down: false, met: 0, last: () => false };
      const { f, left } = yield* dying(draw, [theirs, theirs, theirs], {
        over: (ledger): Ledger["Service"] => ({
          ...ledger,
          transaction: (run) =>
            Effect.suspend(() => {
              if (!state.down) return ledger.transaction(run);
              state.met += 1;
              return Effect.fail(new StorageFailed({ cause: Redacted.make("down") }));
            }),
          append: (...args) =>
            Effect.suspend(() => {
              // The last life has begun, so what is saved of the service now is its end.
              if (state.last() && state.met === 0 && args[0] === ProcessLedger.streamOf(service))
                state.down = true;
              if (!state.down) return ledger.append(...args);
              state.met += 1;
              return Effect.fail(new StorageFailed({ cause: Redacted.make("down") }));
            }),
        }),
      });
      state.last = () => left.length === 0;
      yield* f.now.at.project.work(f.actual, cut);
      yield* until(Effect.sync(() => state.met > 0));
      yield* TestClock.adjust("20 seconds");
      yield* quiet;
      expect(state.met).toBeGreaterThan(1);
      expect(yield* f.count("ended")).toBe(0);
      state.down = false;
      yield* TestClock.adjust("1 minute");
      yield* until(Effect.map(f.count("ended"), (n) => n > 0));
      yield* waits(f, "r1", "storage is back");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: keep only a room's flow that is not ready yet, and the approved life, or the next open, ends the service for good.
it.effect.prop(
  "M23 an approved life whose new state is too large to save does not end the service: it keeps its id and its work, also after a reopen, and goes on at an open where the state fits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const state = { large: false, met: 0 };
      const { f } = yield* dying(draw, [theirs, theirs, own], {
        over: (ledger): Ledger["Service"] => ({
          ...ledger,
          append: (...args) =>
            Effect.suspend(() => {
              // The save of what the step made, and no other write of the journal.
              if (!state.large || !args[0].startsWith("journal/" + service + "#") || !f.ran.length)
                return ledger.append(...args);
              if (f.ran.length === 3 + state.met) return ledger.append(...args);
              state.met += 1;
              return Effect.fail(new TooBig({ bytes: 2, limit: 1 }));
            }),
        }),
      });
      yield* f.exhaust;
      state.large = true;
      yield* f.approve(f.people.member, "r1");
      yield* until(Effect.sync(() => state.met > 0));
      yield* quiet;
      expect(state.met, "the approved life").toBeGreaterThan(0);
      const over = Effect.map(f.facts, (all) =>
        all.map(({ type }) => type).filter((type) => type === "closing" || type === "released"),
      );
      expect(yield* over, "the approved life").toEqual([]);
      const met = state.met;
      yield* f.reopen();
      yield* until(Effect.sync(() => state.met > met));
      yield* quiet;
      expect(state.met, "opened again").toBeGreaterThan(met);
      expect(yield* over, "opened again").toEqual([]);
      state.large = false;
      yield* f.reopen();
      yield* until(Effect.map(psOf(f), (job) => job?.state === "idle"));
      expect(yield* psOf(f)).toEqual({ state: "idle", next: "send input" });
      expect(yield* over).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: answer the list of offers on a host with no page.
it.effect.prop(
  "M17 a project with no approval page lists no restart and answers no request for one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { page: false });
      yield* f.exhaust;
      for (const op of [
        { _tag: "restarts" },
        { _tag: "restart", request: f.id("r1"), name: service },
      ] as const) {
        const reply = yield* Effect.result(f.h.reach(f.people.member.computer, op));
        expect(reply._tag === "Success" ? reply.success._tag : "none").toMatch(
          /^(?:none|noPage)$/u,
        );
      }
      const { said, opened } = yield* f.terminal(f.people.member);
      expect(opened).toEqual([]);
      expect(said).toEqual(["this project has no approval page"]);
      expect(yield* f.rows).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: look a name up among the start file's own lines alone.
it.effect.prop(
  "M16 `restart @root` reaches the same kind of offer under the project's own id, for both saved shapes, and starts nothing here",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of ["local", "hosted"] as const) {
        const f = yield* world(draw);
        const { member, owner } = f.people;
        yield* f.exhaust;
        const none = yield* f.terminal(member, rootName);
        expect(none).toEqual({ said: ["root · nothing to restart"], opened: [] });
        const failed = yield* f.heldRoot(kind);
        const offers = yield* f.offers();
        const offer = offers.find(({ name }) => name === rootName);
        expect(offer, kind).toMatchObject({ id: f.root, failed, computer: f.computer });
        expect(Object.keys(offer!), kind).toEqual(Object.keys(offers.find((o) => o !== offer)!));
        const { said, opened } = yield* f.terminal(member, rootName);
        expect(opened).toHaveLength(1);
        const rows = yield* f.rows;
        expect(rows.map((row) => [row.id, row.body])).toMatchObject([
          [keyOf(f.root, failed), { id: f.root, failed, by: { human: f.member } }],
        ]);
        const { next } = fields(rows[0]!);
        expect(said.at(-1)).toBe("approved · root runs again as pid " + next);
        const facts = yield* f.stream(ProcessLedger.streamOf(rootName));
        expect(facts.filter((row) => "approval" in fields(row))).toHaveLength(1);
        const second = yield* f.terminal(owner, rootName);
        expect(second.opened).toEqual([]);
        expect(second.said.map((line) => line.replace(/ \d+[sm] ago/u, " 2m ago"))).toEqual([
          `root · same attempt in progress · approved by ${f.member} 2m ago · pid ${next}`,
        ]);
        yield* TestClock.adjust("1 minute");
        yield* quiet;
        // No runner here supervises the root, so the approval waits for one that does.
        expect(yield* f.stream(ProcessLedger.streamOf(rootName))).toEqual(facts);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: give a person without access the words of a service that has nothing to restart.
it.effect.prop(
  "M12 the command says each state in the agreed words",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { member, owner } = f.people;
      expect(yield* f.terminal(member)).toEqual({
        said: ["tracker · nothing to restart"],
        opened: [],
      });
      const failed = yield* f.exhaust;
      yield* TestClock.adjust("12 minutes");
      const { said, opened } = yield* f.terminal(member);
      expect(opened).toHaveLength(1);
      expect(said.slice(0, 2)).toEqual([
        `tracker · tea-fabrika · id ${f.actual.id} · failed pid ${failed} · exhausted 12m ago`,
        "approve one more attempt with your passkey",
      ]);
      const { next } = fields((yield* f.rows)[0]!);
      expect(said.at(-1)).toBe(`approved · tracker runs again as pid ${next}`);
      // It died again. The first request still means the first failure, and this one is a new question.
      yield* f.reaches("ended", 2);
      expect((yield* f.terminal(owner, service, () => Effect.void)).said[0]).toMatch(
        new RegExp(
          `^tracker · tea-fabrika · id ${f.actual.id} · failed pid ${String(next)} · exhausted \\d+[sm] ago$`,
          "u",
        ),
      );
      yield* f.h.submit(
        Change.Revoked.make({ project: f.project, key: f.h.mine.prepared.key }),
        f.other,
      );
      expect(yield* f.terminal(member)).toEqual({
        said: ["to you · you may not restart tracker"],
        opened: [],
      });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: open the page without asking whether this computer trusts it.
it.effect.prop(
  "M19 on a Mac that does not trust the page the command opens nothing and names the step, and still tells of a saved attempt",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { member, owner } = f.people;
      yield* f.exhaust;
      f.state.broken = false;
      const untrusted = f.terminal(member, service, () => Effect.void, false);
      expect(yield* untrusted).toEqual({ said: [terminal.nextTrust], opened: [] });
      expect(yield* f.rows).toEqual([]);
      const trusts = yield* f.terminal(owner, service, undefined, true);
      expect(trusts.opened).toHaveLength(1);
      const { said, opened } = yield* untrusted;
      expect(opened).toEqual([]);
      expect(said).toHaveLength(1);
      expect(said[0]).not.toBe(terminal.nextTrust);
    }).pipe(Effect.scoped),
  depth,
);
