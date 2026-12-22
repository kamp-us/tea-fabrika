import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option, Schema } from "effect";

import { agent, memory, request, wrap } from "./Tracker.test-support.ts";
import { fact, operations, setup, startJob, trace } from "./Work.test-support.ts";

const draws = { order: Schema.Boolean, text: Schema.String, pid: Process.Pid };
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };
it.effect.prop(
  "R5 starters share landing while other work, tickets and projects proceed",
  draws,
  ({ order, text }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before, api } = env;
      const op = operations(env, db);
      const plan = yield* startJob(db, origin, 20);
      const build = yield* startJob(db, origin, 30, "build");
      const land = yield* startJob(db, origin, 40, "land");
      const translate = yield* startJob(db, origin, 50, "translate", "translation" + text);
      const secondStarter = operations(env, db, { ...origin, senders: [agent] });
      const jobs = order ? [plan, build, land] : [land, build, plan];
      const held = { _tag: "held", brief: before };
      const busy = { _tag: "busy" };
      const answers = yield* Effect.forEach(
        jobs,
        (job) => (job === build ? secondStarter : op).take("race", job, before),
        {
          concurrency: "unbounded",
        },
      );
      expect(answers).toMatchObject([held, busy, busy]);
      const winner = jobs[0]!;
      expect(yield* op.take("race", winner, before)).toEqual(held);
      expect(yield* op.take("nested", winner, before, winner.other)).toEqual(held);
      expect(yield* op.current()).toMatchObject({
        ...op.slot(),
        holder: winner.owner.id,
        version: 1,
      });
      expect(yield* op.take("translation", translate, before)).toEqual(held);
      expect(yield* op.current(1, translate.work)).toMatchObject({
        holder: translate.owner.id,
        version: 1,
      });
      expect(yield* api.rows).toHaveLength(1);
      expect(yield* env.read()).toEqual(before);
      yield* api.fileTicket(request("another"));
      const second = yield* env.read(2);
      expect(yield* secondStarter.take("second", build, second)).toEqual({
        _tag: "held",
        brief: second,
      });
      const other = { ...origin, project: ProjectId.make("other") };
      yield* env.connect(db, other).fileTicket(request("another"));
      const separate = operations(env, db, other);
      expect(yield* separate.take("race", build, before)).toEqual(held);
      expect(yield* separate.current()).toMatchObject({
        project: other.project,
        holder: build.owner.id,
      });
      expect(yield* op.current()).toMatchObject({ holder: winner.owner.id, version: 1 });
    }),
  depth,
);

it.effect.prop(
  "R6 only a final end frees the checked holder and version",
  draws,
  ({ pid, order }) =>
    Effect.gen(function* () {
      for (const reason of ["normal", "shutdown", "killed", "ended"]) {
        const env = yield* setup(order);
        const { db, origin, before } = env;
        const op = operations(env, db);
        const a = yield* startJob(db, origin, 20);
        const first = () => op.current();
        const attempted = (checked: NonNullable<Effect.Success<ReturnType<typeof first>>>) =>
          db.ledger
            .transaction((tx) => db.host.release(tx, checked))
            .pipe(Effect.flatMap(Effect.fromResult));
        yield* op.take("a", a, before);
        const original = (yield* first())!;
        expect(original).toMatchObject({ holder: a.owner.id, version: 1 });
        expect(yield* attempted(original)).toBe(false);
        yield* fact(db.ledger, a.helper, {
          _tag: "exited",
          pid: a.helper.pid,
          reason: { _tag: "normal" },
        });
        expect(yield* first()).toEqual(original);
        yield* fact(db.ledger, a.owner, {
          _tag: "exited",
          pid: a.owner.pid,
          down: true,
          reason: { _tag: "defect", class: "failure" },
        });
        expect(yield* first()).toEqual(original);
        yield* fact(db.ledger, a.owner, { _tag: "owed", pid: a.owner.pid });
        expect(yield* first()).toEqual(original);
        if (reason === "ended") {
          yield* fact(db.ledger, a.owner, {
            _tag: "stopping",
            process: a.owner.name,
            id: a.owner.id,
            operation: "stop",
          });
          expect(yield* first()).toEqual(original);
          expect(yield* attempted(original)).toBe(false);
          yield* fact(db.ledger, a.owner, { _tag: "ended", pid: a.owner.pid });
        } else {
          const fresh = Process.Pid.make("r" + pid.slice(0, 100));
          yield* a.restart(fresh);
          expect(yield* first()).toEqual(original);
          yield* fact(db.ledger, a.owner, { _tag: "exited", pid: fresh, reason: { _tag: reason } });
        }
        expect(yield* first()).toBeUndefined();
        expect(yield* op.take("dead", a, before, a.other)).toMatchObject({ _tag: "failed" });
        yield* fact(db.ledger, a.owner, {
          _tag: "released",
          id: a.owner.id,
          process: a.owner.name,
        });
        const b = yield* startJob(db, origin, 30, "build", "land", { reuse: a.owner.name });
        expect(yield* attempted({ ...original, holder: b.owner.id })).toBe(false);
        expect(yield* attempted({ ...original, version: 2 })).toBe(false);
        expect(yield* attempted({ ...original, work: "translation" })).toBe(false);
        if (order) expect(yield* attempted(original)).toBe(true);
        expect(yield* op.take("next", b, before)).toMatchObject({ _tag: "held" });
        const latest = (yield* first())!;
        expect(latest).toMatchObject({ holder: b.owner.id, version: 2 });
        expect(yield* attempted({ ...latest, holder: a.owner.id })).toBe(false);
        expect(yield* attempted({ ...latest, version: 1 })).toBe(false);
        expect(yield* first()).toEqual(latest);
      }
    }),
  depth,
);

it.effect.prop(
  "R6 restart exhaustion keeps the original slot until the registration permanently ends",
  draws,
  ({ pid, order }) =>
    Effect.gen(function* () {
      for (const exhaustion of ["hold", "room", "end"] as const) {
        const env = yield* setup(order);
        const { db, origin, before } = env;
        const op = operations(env, db);
        const a = yield* startJob(db, origin, 20, "plan", "land", { exhaustion });
        const b = yield* startJob(db, origin, 30, "build");
        expect(yield* op.take("first", a, before)).toMatchObject({ _tag: "held" });
        const original = (yield* op.current())!;
        expect(original).toMatchObject({ holder: a.owner.id, version: 1 });
        yield* fact(db.ledger, a.owner, {
          _tag: "exited",
          pid: a.owner.pid,
          down: true,
          reason: { _tag: "defect", class: "failure" },
          decision: { _tag: "stop", delivery: "step", restarts: 0, at: 1 },
        });
        expect(yield* op.current()).toEqual(original);
        yield* fact(db.ledger, a.owner, { _tag: "ended", pid: a.owner.pid });
        if (exhaustion !== "end") {
          expect(yield* op.take("exhausted", b, before)).toMatchObject({ _tag: "busy" });
          expect(yield* op.current()).toEqual(original);
          expect(
            yield* db.ledger
              .transaction((tx) => db.host.release(tx, original))
              .pipe(Effect.flatMap(Effect.fromResult)),
          ).toBe(false);
        }
        if (exhaustion === "hold") {
          const next = Process.Pid.make("r" + pid.slice(0, 100));
          yield* fact(db.ledger, a.owner, {
            _tag: "owed",
            pid: a.owner.pid,
            approval: { id: a.owner.id, request: "manual", next },
          });
          expect(yield* op.current()).toEqual(original);
          yield* a.restart(next);
          expect(yield* op.take("resumed", a, before)).toMatchObject({ _tag: "held" });
          expect(yield* op.current()).toEqual(original);
          yield* fact(db.ledger, a.owner, {
            _tag: "exited",
            pid: next,
            reason: { _tag: "killed" },
          });
        } else if (exhaustion === "room") {
          yield* fact(db.ledger, a.owner, {
            _tag: "released",
            id: a.owner.id,
            process: a.owner.name,
          });
        }
        expect(yield* op.current()).toBeUndefined();
        expect(yield* op.take("next", b, before)).toMatchObject({ _tag: "held" });
        expect(yield* op.current()).toMatchObject({ holder: b.owner.id, version: 2 });
        if (exhaustion !== "end")
          expect(yield* op.take("exhausted", b, before)).toMatchObject({ _tag: "busy" });
      }
    }),
  depth,
);

it.effect.prop(
  "R7 uncertain saves and corrupt history cannot grant a second reservation",
  draws,
  ({ order, text }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before } = env;
      const a = yield* startJob(db, origin, 20);
      const b = yield* startJob(db, origin, 30, "build");
      const op = operations(env, db);
      const unavailable = { _tag: "unavailable" };
      const cut = wrap(db.ledger, (tx) => ({
        ...tx,
        append: (...args) => {
          tx.append(...args);
          throw new Error("rollback");
        },
      }));
      expect(yield* operations(env, { ...db, ledger: cut }).take("a", a, before)).toEqual(
        unavailable,
      );
      expect(yield* op.rows).toEqual([]);
      const silent = Ledger.of({
        ...db.ledger,
        transaction: (step) => db.ledger.transaction(step).pipe(Effect.andThen(Effect.die("lost"))),
      });
      expect(yield* operations(env, { ...db, ledger: silent }).take("a", a, before)).toEqual(
        unavailable,
      );
      expect(yield* op.take("a", a, before)).toEqual({ _tag: "held", brief: before });
      const [row] = yield* op.rows;
      const { stream, type, body } = row!;
      expect(
        (yield* Effect.flip(db.ledger.append(stream, EntryId.make("fake"), { type, body })))._tag,
      ).toBe("AdmissionRefused");
      for (const mode of ["row", "body", "gap", "head", "missing", "parent", "takeover"]) {
        const ledger = wrap(db.ledger, (tx) => ({
          ...tx,
          head: (name) => {
            const head = tx.head(name);
            return mode === "head" && name === stream
              ? { ...head, revision: Revision.make(head.revision + 1) }
              : head;
          },
          read: (name, ...args) => {
            const page = tx.read(name, ...args);
            if (name === stream && mode === "gap")
              return { ...page, entries: [], next: Option.some(Revision.make(0)) };
            if (mode === "missing" && name.endsWith(a.owner.name)) return { ...page, entries: [] };
            return {
              ...page,
              entries: page.entries.map((entry) => {
                if (name === stream && mode === "row") return { ...entry, type: "wrong" + text };
                if (name === stream && mode === "body")
                  return {
                    ...entry,
                    body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(body), version: 99 },
                  };
                if (name.endsWith(b.helper.name) && mode === "parent")
                  return { ...entry, body: null };
                return entry;
              }),
            };
          },
        }));
        if (mode === "takeover")
          yield* fact(db.ledger, a.owner, { _tag: "taken_over", pid: a.owner.pid });
        expect(yield* operations(env, { ...db, ledger }).take(mode, b, before)).toEqual(
          unavailable,
        );
      }
      expect(yield* op.rows).toHaveLength(1);
      expect(yield* env.api.rows).toHaveLength(1);
    }),
  depth,
);
it.effect("R8 scenario: ticket 7 keeps the assignee and historical receipts in memory", () =>
  Effect.gen(function* () {
    const store = yield* memory;
    yield* trace(Effect.succeed(store));
  }),
);

it.effect.prop(
  "P6 a held job keeps historical receipts but cannot reserve or assign fresh work",
  draws,
  ({ order }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before } = env;
      const op = operations(env, db);
      const job = yield* startJob(db, origin, 20);
      const first = yield* startJob(db, origin, 30, "build", "test");
      const held = yield* op.take("original", first, before);
      const change = { _tag: "if_empty", brief: before } as const;
      const prior = yield* op.prepare("original", change, first);
      const answer = yield* prior.assigning.call(prior.input);
      const fresh = yield* op.prepare("next", change, job);
      const control = Effect.fnUntraced(function* (target: typeof job, action: "pause" | "resume") {
        const { project, computer, room, senders } = origin;
        const { name, id } = target.owner;
        const { issuer, local } = request(action + id);
        const key = EntryId.make(issuer + ":" + local);
        const claim = {
          issuer,
          project,
          computer,
          senders,
          request: { _tag: action, local, name, to: { name, id, room, computer } },
        };
        const policy = { room, project: "allow", everyone: "neutral", roles: [], individuals: [] };
        const metadata = { writer: { _tag: "runner" }, identity: { _tag: "stamped", senders } };
        const prior = action === "pause" ? null : EntryId.make(issuer + ":pause" + id);
        const { revision, position } = yield* db.ledger.append("os/pauses", key, {
          type: action,
          body: { claim, policy, prior },
          metadata,
        });
        yield* db.ledger.append("os/controls", key, {
          type: "pause",
          metadata,
          body: { claim, policy, decision: { _tag: "accepted", entry: key, revision, position } },
        });
      });
      yield* control(first, "pause");
      yield* control(job, "pause");
      expect(yield* op.take("original", first, before)).toEqual(held);
      expect(yield* prior.assigning.call(prior.input)).toEqual(answer);
      const previous = yield* env.api.rows;
      expect(yield* op.take("next", job, before)).toEqual({ _tag: "unavailable" });
      expect(yield* fresh.assigning.call(fresh.input)).toEqual({ _tag: "unavailable" });
      expect(yield* op.current()).toBeUndefined();
      expect(yield* env.api.rows).toEqual(previous);
      yield* control(job, "resume");
      expect(yield* op.take("next", job, before)).toMatchObject({ _tag: "held" });
      expect(yield* fresh.assigning.call(fresh.input)).toMatchObject({ _tag: "landing" });
      expect(yield* op.current()).toMatchObject({ holder: job.owner.id, version: 1 });
    }),
  depth,
);
