import { expect, it } from "@effect/vitest";
import { Author, ChangeRequest as Change, CodeHost, Errors } from "@kalfa/codehost";
import * as Memory from "@kalfa/codehost/memory";
import * as Ref from "@kalfa/git/Ref";
import { BadEntry, EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import {
  Context,
  Deferred,
  Effect,
  Fiber,
  HashMap,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";

import { branch, cases, configuration, decisions, lab, repo } from "./BranchWrites.test-support.ts";
import { controls } from "./Control.ts";
import { BranchHosts, BranchWrites, CleanupHosts } from "./index.ts";
import { request, command } from "./Pause.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const dispatches = "os/branch-dispatches";
const outcomes = "os/branch-outcomes";
const sent = ["change", "read", "acquire", "delete"];
const denied = { _tag: "BranchRefused", reason: "denied" };
const unavailable = new Errors.HostUnavailable({ cause: Redacted.make("private") });
type Binding = Parameters<typeof BranchWrites.bind>[0];

const setup = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw);
  const { repository, target, base, context, current, runner, calls } = f;
  const change = new Change.ChangeRequestId({
    repository,
    number: Change.ChangeNumber.make(draw.id + 1),
  });
  const ask = { change, branch: target, expected: base };
  const owned = { ...ask, writer: current.id };
  const fields = {
    id: change,
    source: new Change.SourceBranch({ repository: Option.some(repository), name: target }),
    target: branch("main"),
    newest: base,
    author: Author.ghost,
    title: "",
    description: "",
  };
  const hold = (answer?: Change.ChangeRequest) =>
    Memory.update((h) =>
      Result.succeed({
        ...h,
        changeRequests: answer ? HashMap.make([change, answer]) : HashMap.empty(),
      }),
    ).pipe(Effect.provideContext(context), Effect.orDie);
  yield* hold(new Change.Closed(fields));
  yield* f.point(base);
  const history = "test/ownership";
  const save = (value: Schema.Json) =>
    runner
      .append(history, EntryId.make(crypto.randomUUID()), { type: "owner", body: value })
      .pipe(Effect.orDie);
  const restore = Effect.suspend(() =>
    save({ ...owned, change: { repository, number: change.number } }),
  );
  const host = Context.get(context, CodeHost.CodeHost);
  const writer = Context.get(context, CodeHost.DeleteBranchWriter);
  const hooks: {
    read: Effect.Effect<void, Errors.HostUnavailable>;
    acquire: Effect.Effect<void, Errors.HostUnavailable>;
    send: Effect.Effect<void, Errors.WriteError>;
  } = { read: Effect.void, acquire: Effect.void, send: Effect.void };
  const cleanup = CleanupHosts.of({
    owned: (tx, project, asked) => {
      expect(project).toBe(f.project);
      expect(asked).toEqual(change);
      const { revision } = tx.head(history);
      const last = tx.read(history, Revision.make(Math.max(0, revision - 1))).entries.at(-1);
      if (!last || last.body === null) return Result.succeed(Option.none());
      return Schema.decodeUnknownResult(CleanupHosts.Owned)(last.body).pipe(
        Result.map(Option.some),
        Result.mapError((cause) => new Errors.HostUnreadable({ cause: Redacted.make(cause) })),
      );
    },
    host: {
      get: (read) =>
        Effect.gen(function* () {
          calls.push("change");
          expect((yield* f.rows.pipe(Effect.orDie)).at(-1)?.body).toMatchObject({
            push: "allowed",
          });
          yield* hooks.read;
          return yield* host.get(read);
        }),
      watch: host.watch,
    },
    acquire: (path) =>
      Effect.gen(function* () {
        calls.push("acquire");
        expect(path).toBe(repository);
        expect((yield* read(runner, dispatches).pipe(Effect.orDie)).at(-1)?.body).toMatchObject({
          ...owned,
          change: { ...change },
        });
        yield* hooks.acquire;
        return CodeHost.DeleteBranchWriter.of({
          write: (write) =>
            Effect.gen(function* () {
              calls.push("delete");
              expect(write.attributes).toEqual({
                "kalfa.codehost.repository": repository,
                "vcs.ref.head.name": target,
                "vcs.ref.head.revision": base,
              });
              yield* hooks.send;
              return yield* writer.write(write);
            }),
        });
      }),
  });
  const run = (input: unknown = ask, b: Binding = f.binding(), log = runner) =>
    BranchWrites.bind(b)
      .cleanup(input)
      .pipe(
        Effect.provideService(Ledger, log),
        Effect.provideService(BranchHosts, f.local),
        Effect.provideService(CleanupHosts, cleanup),
      );
  const results = read(runner, outcomes);
  const last = Effect.map(results, (rows) => rows.at(-1)?.body);
  return {
    ...f,
    change,
    ask,
    owned,
    fields,
    hold,
    save,
    restore,
    run,
    results,
    last,
    control: hooks,
  };
});

it.effect.prop(
  "D2 sender, target, registration, pattern and saved ownership gate every read",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { ask, change, repository, target, owned } = f;
      const foreign = repo(repository + "x");
      const next = { repository, number: change.number + 1 };
      for (const extra of [
        { force: true },
        { sender: f.host },
        { writer: owned.writer },
        { proof: owned },
        { state: "Closed" },
        { change: { ...change, state: "Closed" } },
        { change: undefined },
        { branch: ".." },
        { expected: "bad" },
        { expected: undefined },
      ])
        expect(yield* Effect.flip(f.run({ ...ask, ...extra }))).toMatchObject({
          reason: "invalid",
        });
      expect(yield* f.rows).toHaveLength(0);
      const refuse = Effect.fnUntraced(function* (
        reason: string,
        b: Binding = f.binding(),
        input: unknown = ask,
      ) {
        const failure = Result.getFailure(yield* Effect.result(f.run(input, b)));
        expect(failure, reason).toMatchObject(Option.some(denied));
        expect(Option.getOrThrow(failure)).not.toHaveProperty("failed");
        expect((yield* f.rows).at(-1)?.body).toMatchObject({ attempt: b.attempt, reason });
        expect((yield* f.results).at(-1)).toMatchObject({
          id: b.attempt,
          body: { _tag: "Refused", reason: "denied" },
        });
        expect(f.calls).toEqual([]);
      });
      yield* refuse("ownership");
      yield* f.save("unreadable");
      expect(yield* Effect.flip(f.run())).toMatchObject({ _tag: "HostUnreadable" });
      for (const fields of [
        { writer: id() },
        { change: next },
        { change: { number: change.number, repository: foreign } },
        { branch: target + "x" },
        { expected: f.winner },
      ]) {
        yield* f.save({ ...owned, change: { repository, number: change.number }, ...fields });
        yield* refuse("ownership");
      }
      yield* f.save(null);
      yield* refuse("ownership");
      yield* f.restore;
      yield* refuse("target", { ...f.binding(), repository: foreign });
      yield* refuse("target", { ...f.binding(), branch: branch(target + "x") });
      const broad = yield* configuration(repository, "**");
      yield* refuse(
        "main",
        { ...f.binding(), branch: branch("main"), relationships: broad },
        { ...ask, branch: "main" },
      );
      for (const relationships of [
        [],
        yield* configuration(foreign, "**"),
        yield* configuration(repository, f.prefix + "x/**"),
        yield* configuration(repository, "**", "program:fabrika/work/push"),
      ])
        yield* refuse("pattern", { ...f.binding(), relationships });
      const sibling = yield* f.start(
        Process.Name.make("sibling"),
        yield* f.resolve("/other", "changerequest"),
      );
      yield* refuse("program", { ...f.binding(), ...sibling });
      yield* refuse("program", { ...f.binding(), id: id() });
      yield* f.grant(f.room, "user", f.them, "Delete");
      for (const senders of [f.senders, [f.guest, f.host] as const])
        yield* refuse("use", { ...f.binding(), senders });
      yield* f.revoke;
      for (const senders of [f.senders, [f.guest, f.host] as const])
        yield* refuse("membership", { ...f.binding(), senders });
    }),
  depth,
);

it.effect.prop(
  "D3 only the exact closed change and unchanged head reach acquisition",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.restore;
      const { fields, change, repository, target, winner } = f;
      const other = repo(repository + "x");
      for (const answer of [
        undefined,
        new Change.Open(fields),
        new Change.Draft(fields),
        new Change.Merged({ ...fields, mergedAs: winner }),
        new Change.Closed({
          ...fields,
          id: new Change.ChangeRequestId({ ...change, repository: other }),
        }),
        new Change.Closed({
          ...fields,
          id: new Change.ChangeRequestId({
            ...change,
            number: Change.ChangeNumber.make(change.number + 1),
          }),
        }),
        ...[Option.none(), Option.some(other), Option.some(repository)].map(
          (path) =>
            new Change.Closed({
              ...fields,
              source: new Change.SourceBranch({
                repository: path,
                name: Option.contains(path, repository) ? branch(target + "x") : target,
              }),
            }),
        ),
      ]) {
        yield* f.hold(answer);
        expect((yield* Effect.result(f.run()))._tag).toBe("Failure");
        expect(f.calls.splice(0)).toEqual(["change"]);
        expect(yield* f.last).toMatchObject({ _tag: "Refused" });
      }
      yield* f.hold(new Change.Closed({ ...fields, newest: winner }));
      expect(yield* Effect.flip(f.run())).toMatchObject({
        _tag: "RefMoved",
        ref: Ref.toRef(target),
        at: Option.some(winner),
      });
      expect(f.calls.splice(0)).toEqual(["change"]);
      yield* f.hold(new Change.Closed(fields));
      f.control.read = Effect.fail(unavailable);
      expect(yield* Effect.flip(f.run())).toEqual(unavailable);
      expect(f.calls.splice(0)).toEqual(["change"]);
      f.control.read = Effect.void;
      for (const at of [undefined, winner]) {
        yield* f.point(at);
        expect(yield* Effect.flip(f.run())).toMatchObject({
          _tag: "RefMoved",
          ref: Ref.toRef(target),
          at: Option.fromUndefinedOr(at),
        });
        expect(yield* f.last).toEqual({ _tag: "RefMoved", at: at ?? null });
        expect(f.calls.splice(0)).toEqual(["change", "read"]);
      }
      yield* f.point(f.base);
      f.hooks.failRead = true;
      expect(yield* Effect.flip(f.run())).toMatchObject({ _tag: "HostUnreadable" });
      f.hooks.failRead = false;
      expect(f.calls.splice(0)).toEqual(["change", "read"]);
      for (const revoke of [
        f.save(null),
        f.grant(f.room, "user", f.them, "Delete").pipe(Effect.orDie),
      ]) {
        yield* f.restore;
        f.control.read = Effect.asVoid(revoke);
        expect(yield* Effect.flip(f.run())).toMatchObject(denied);
        expect(f.calls.splice(0)).toEqual(["change", "read"]);
        expect(yield* f.last).toEqual({ _tag: "Refused", reason: "denied" });
      }
    }),
  depth,
);

it.effect.prop(
  "D7 the runner records the snapshot before sending and joins the result once",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.restore;
      const fail = (name: string) =>
        wrap(f.runner, (tx) => ({
          ...tx,
          append: (stream, key, row) =>
            stream === name
              ? Result.fail(new BadEntry({ part: "body" }))
              : tx.append(stream, key, row),
        }));
      for (const stream of [decisions, dispatches]) {
        expect(yield* Effect.flip(f.run(f.ask, f.binding(), fail(stream)))).toMatchObject({
          reason: "unavailable",
        });
        expect(f.calls.splice(0)).toEqual(stream === decisions ? [] : ["change", "read"]);
      }
      f.control.acquire = Effect.fail(unavailable);
      expect(yield* Effect.flip(f.run())).toEqual(unavailable);
      expect(f.calls.splice(0)).toEqual(sent.slice(0, -1));
      expect(yield* f.last).toEqual({ _tag: "Refused", reason: "HostUnavailable" });
      f.control.acquire = Effect.void;
      f.control.send = Effect.fail(
        new Errors.HostRefused({ reason: "grant", cause: Redacted.make("private") }),
      );
      expect(yield* Effect.flip(f.run())).toMatchObject({ reason: "grant" });
      expect(yield* f.last).toEqual({ _tag: "Refused", reason: "grant" });
      f.control.send = f.point(f.winner);
      expect(yield* Effect.flip(f.run())).toMatchObject({
        _tag: "RefMoved",
        at: Option.some(f.winner),
      });
      expect(yield* f.last).toEqual({ _tag: "RefMoved", at: f.winner });
      yield* f.point(f.base);
      f.calls.splice(0);
      f.control.send = Effect.void;
      const b = f.binding();
      const input = { ...f.ask, change: { ...f.change } };
      const run = f.run(input, b);
      input.expected = f.winner;
      input.branch = branch("main");
      input.change.repository = repo(f.repository + "x");
      yield* run;
      expect(f.calls.splice(0)).toEqual(sent);
      expect((yield* f.rows).at(-1)?.body).toEqual({
        project: b.project,
        room: b.room,
        computer: b.computer,
        senders: [
          { _tag: "human", id: f.owner },
          { _tag: "human", id: f.member },
        ],
        name: b.name,
        id: b.id,
        program: b.entry.name,
        version: b.entry.version,
        request: b.request,
        attempt: b.attempt,
        repository: b.repository,
        branch: b.branch,
        operation: "DeleteBranch",
        change: { ...f.change },
        expected: f.base,
        at: expect.any(Number),
        sender: "allowed",
        push: "allowed",
        relationship: b.relationships[0],
      });
      expect((yield* f.results).at(-1)).toMatchObject({ id: b.attempt, body: { _tag: "Deleted" } });
      for (const stream of [dispatches, outcomes])
        expect(
          yield* Effect.flip(
            f.client.append(stream, EntryId.make("forged"), { type: "result", body: {} }),
          ),
        ).toMatchObject({ _tag: "AdmissionRefused" });
      expect(yield* Effect.flip(run)).toMatchObject({ reason: "duplicate" });
      expect(f.calls).toEqual([]);
      yield* f.point(f.base);
      expect((yield* Effect.result(f.run()))._tag).toBe("Failure");
      expect(f.calls).not.toContain("acquire");
    }),
  depth,
);

it.effect.prop(
  "D7 an outstanding or uncertain dispatch survives a fresh binding",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const missing of [false, true]) {
        const f = yield* setup(draw);
        yield* f.restore;
        const started = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        f.control.send = Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(finish)),
          Effect.andThen(
            missing
              ? Effect.void
              : Effect.fail(new Errors.WriteMayHaveApplied({ cause: Redacted.make("private") })),
          ),
        );
        const log = wrap(f.runner, (tx) => ({
          ...tx,
          append: (stream, key, row) =>
            missing && stream === outcomes
              ? Result.fail(new BadEntry({ part: "body" }))
              : tx.append(stream, key, row),
        }));
        const b = f.binding();
        const run = f.run(f.ask, b, log);
        const pending = yield* Effect.forkChild(Effect.result(run));
        yield* Deferred.await(started);
        expect(yield* Effect.flip(run)).toMatchObject({ reason: "duplicate" });
        f.control.send = Effect.void;
        expect((yield* Effect.result(f.run()))._tag).toBe("Failure");
        yield* Deferred.succeed(finish, undefined);
        const result = yield* Fiber.join(pending);
        expect(Result.getFailure(result)).toMatchObject(
          Option.some({ _tag: "WriteMayHaveApplied" }),
        );
        expect((yield* f.results).find((r) => r.id === b.attempt)?.body).toEqual(
          missing ? undefined : { _tag: "Uncertain" },
        );
        yield* f.point(f.base);
        expect((yield* Effect.result(f.run()))._tag).toBe("Failure");
        expect(yield* read(f.runner, dispatches)).toHaveLength(1);
        expect(f.calls.filter((c) => c === "acquire" || c === "delete")).toEqual([
          "acquire",
          "delete",
        ]);
      }
    }),
  depth,
);

it.effect.prop(
  "D7 interruption before dispatch records refusal and after dispatch leaves the attempt unresolved",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.restore;
      for (const stage of ["read", "send"] as const) {
        const b = f.binding();
        const started = yield* Deferred.make<void>();
        f.control[stage] = Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
        const run = f.run(f.ask, b);
        const pending = yield* Effect.forkChild(run);
        yield* Deferred.await(started);
        yield* Fiber.interrupt(pending);
        f.control[stage] = Effect.void;
        expect(yield* Effect.flip(run)).toMatchObject({ reason: "duplicate" });
        expect(f.calls.splice(0)).toEqual(stage === "read" ? ["change"] : sent);
        expect((yield* f.rows).at(-1)?.id).toBe(b.attempt);
        expect((yield* read(f.runner, dispatches)).some((row) => row.id === b.attempt)).toBe(
          stage === "send",
        );
        expect((yield* f.results).find((row) => row.id === b.attempt)?.body).toEqual(
          stage === "read" ? { _tag: "Refused", reason: "interrupted" } : undefined,
        );
      }
      expect((yield* Effect.result(f.run()))._tag).toBe("Failure");
      expect(f.calls).not.toContain("acquire");
    }),
  depth,
);

it.effect.prop(
  "P6 a pause during branch inspection holds dispatch until a fresh ownership check",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.restore;
      const { project, computer, room, current, runner, issuer } = f;
      const submit = (yield* controls({ project, place: computer }, [f.host])).forRunner(
        runner,
        issuer,
      );
      const to = { name: current.name, id: current.id, room, computer };
      const pause = request(to, "pause", "hold");
      const resume = request(to, "resume", "clear");
      const paused = yield* Deferred.make<void>();
      f.control.read = Effect.gen(function* () {
        expect((yield* submit(command(pause), "exec", pause))._tag).toBe("accepted");
        yield* Deferred.succeed(paused, undefined);
      }).pipe(Effect.orDie);
      const task = yield* Effect.forkChild(f.run());
      yield* Deferred.await(paused).pipe(Effect.raceFirst(Fiber.join(task)));
      yield* Effect.repeat(Effect.yieldNow, { times: 10 });
      expect(yield* read(runner, dispatches)).toEqual([]);
      if (draw.order) yield* f.save(null);
      expect((yield* submit(command(resume), "exec", resume))._tag).toBe("accepted");
      const outcome = yield* Effect.result(Fiber.join(task));
      expect(Result.isSuccess(outcome)).toBe(!draw.order);
      expect(f.calls.includes("delete")).toBe(!draw.order);
    }).pipe(Effect.scoped),
  depth,
);
