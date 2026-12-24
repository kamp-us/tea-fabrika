import { expect, it } from "@effect/vitest";
import { Ledger, Position, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Option, Queue, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { KnownPrograms } from "./Bindings.ts";
import { approvals, evidence } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { message, signalId } from "./ControlAdmission.ts";
import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const source = `from . use edit, verify
args --ticket
inputs repair writer.fix
outputs done { commit }
        stopped {}
edit --ticket $ticket as writer
verify as checks
@writer: pushed -> @checks.check { commit: head }
@writer: stuck -> stopped!
@checks: passed -> done!
@checks: failed -> stopped!`;

const blank = {
  args: {},
  inputs: {},
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const empty = Schema.Struct({});
const edit = Program.make("edit", {
  ...blank,
  args: { ticket: Schema.Int },
  inputs: { fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
  events: { pushed: Schema.Struct({ head: Schema.String }), stuck: empty },
  outputs: { head: Schema.String },
});
const lookup = {
  role: "service",
  path: ["review"],
  operation: "read",
  version: "1",
  input: Schema.String,
  answer: Schema.String,
  events: {},
} as const;
class Review extends Context.Service<Review, Program.Provider<typeof lookup>>()("script/review") {}
const verify = Program.make("verify", {
  ...blank,
  needs: [{ service: Review, contract: lookup }] as const,
  inputs: { check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }) },
  events: {
    passed: Schema.Struct({ commit: Schema.String, detail: Schema.Int }).annotate({ final: true }),
    failed: empty,
  },
});
const Head = State.make("head", { schema: Schema.String, defaultValue: () => "" });
const room = "public";
const wake = { _tag: "@wake" };
const setup = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  mode: string,
) {
  const dropped = yield* Queue.unbounded<Program.DeliveryId>();
  let cut = mode === "cut";
  const ending = { trouble: mode === "trouble", met: 0 };
  const seen: string[] = [];
  const fixes = yield* Queue.unbounded<string>();
  const commits = yield* Queue.unbounded<string>();
  const probes = yield* Queue.unbounded<string>();
  const delivered = (queue: typeof fixes, values: readonly string[], count: number) =>
    Effect.gen(function* () {
      while (values.length < count) yield* Queue.take(queue);
      expect(values).toHaveLength(count);
    });
  const log: string[] = [];
  const first = {
    declaration: edit,
    implementation: Program.implement(edit, {
      init: ({ args }) =>
        Effect.gen(function* () {
          log.push("edit" + args.ticket);
          if (mode === "first") return yield* Effect.fail("stop");
        }),
      inputs: {
        fix: ({ notes }) =>
          Effect.gen(function* () {
            if (notes === "dies") return yield* Effect.die(new TypeError("boom"));
            seen.push(notes);
            yield* Queue.offer(fixes, notes);
            yield* Program.emit(edit, "pushed", { head: notes });
            yield* Program.emit(edit, "pushed", { head: notes });
            yield* Head.set(notes + "-latest");
          }),
      },
      outputs: () => Effect.map(Head, (head) => ({ head })),
    }),
  };
  const verified: string[] = [];
  const second = {
    declaration: verify,
    implementation: Program.implement(verify, {
      init: () =>
        Effect.gen(function* () {
          log.push("verify");
          if (mode === "second") return yield* Effect.fail("stop");
        }),
      inputs: {
        check: ({ commit }) =>
          Effect.gen(function* () {
            verified.push(commit);
            yield* Queue.offer(commits, commit);
            if (verified.length === 4 && (mode === "finish" || mode === "author"))
              yield* Program.emit(verify, "passed", { commit, detail: draw.word });
          }),
      },
    }),
  };
  const text =
    mode === "nested-borrow"
      ? "use @service\n" + source
      : mode === "author"
        ? source + "\n@writer: pushed -> noticed {}"
        : mode === "handled"
          ? source.replace("stopped {}", "stopped {}\n        interrupted { reason }") +
            "\n@writer: ended -> interrupted!"
          : source;
  const outer = `from . use task
args --ticket
inputs repair job.repair
outputs complete { commit }
        aborted {}
task --ticket $ticket as job
@job: done -> complete!
@job: stopped -> aborted!`;
  const { pack, tree } = yield* install(draw, [
    script("task", text),
    script(
      "outer",
      mode === "nested-borrow"
        ? outer
            .replace("use task", "use task, edit")
            .replace("task --ticket", "edit --ticket $ticket as early\ntask --ticket") +
            "\n@early: pushed -> note {}\n@early: stuck -> note {}"
        : mode === "author"
          ? outer + "\n@job: noticed -> echoed {}"
          : outer,
    ),
    native("edit", first),
    native("verify", second, version(2)),
    script("broken", text + "\n@writer: wrong -> stopped!"),
    script("loop", "from . use loop\nloop"),
  ]);
  const select = (name: string) =>
    Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree));
  yield* Effect.flip(select("broken"));
  yield* Effect.flip(select("loop"));
  const plan = yield* select(
    ["nested", "nested-borrow", "author"].includes(mode) ? "outer" : "task",
  );
  expect(log).toEqual([]);
  const probe = Program.make("probe").pipe(
    Program.inputs(Schema.String, (value) => Queue.offer(probes, value)),
  );
  const target = Process.Name.make("task" + draw.id);
  const peer = Program.make("peer").pipe(
    Program.inputs(Schema.String, function* (value) {
      if (value === "link") expect((yield* Process.link(target))._tag).toBe("linked");
      yield* Queue.offer(probes, value);
    }),
  );
  const programs = [...plan.programs, peer, probe];
  let mayStop: ProcessLedger.MayStop = () => Result.fail("closed");
  const f = yield* lab(draw, programs, (...args) => mayStop(...args));
  for (const change of pack.changes) yield* f.change(change);
  const { runner, ledger, computer, project, guest } = f;
  const book = approvals();
  const senders = [guest] as const;
  mayStop = (yield* controls({ project, place: computer }, senders, book.authority)).mayStop;
  // A private child has no prompt alias. Submit its exact signed signal to the same exit admission.
  const kill = Effect.fnUntraced(function* (
    name: typeof Process.Name.Type,
    target: { id?: typeof Process.Id.Type; pid: typeof Process.Pid.Type },
    key: string,
  ) {
    const request = {
      action: "kill",
      local: delivery(key),
      confirmation: "confirm-" + draw.word,
      to: { name, room, computer, id: target.id!, pid: target.pid },
    } as const;
    book.approve(request, senders);
    const claim = { project, computer, senders, issuer: f.root, request };
    yield* runner.append(ProcessLedger.SIGNALS, signalId(claim), message(claim, evidence));
    expect(book.checks).toBeGreaterThan(0);
  });
  const p = commands(
    runner,
    { place: computer, project },
    [guest],
    programs,
    f.root,
    Context.make(Ledger, ledger),
  );
  const open = ProcessLedger.recover({
    programs,
    place: computer,
    // The lent process is another program, which this host knows and which does not serve the need.
    versions:
      mode === "nested-borrow" ? new Map([...plan.versions, [probe, version(7)]]) : plan.versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, {
      ...p.scripts,
      dispatch: (issuer, action) => {
        if (!cut) return p.scripts.dispatch(issuer, action);
        cut = false;
        return Effect.asVoid(Queue.offer(dropped, action.local));
      },
      verify: (metadata, room, job) =>
        ending.trouble
          ? Effect.andThen(
              Effect.sync(() => void (ending.met += 1)),
              Effect.die(new Error("trouble")),
            )
          : p.scripts.verify(metadata, room, job),
    }),
    Effect.provideService(KnownPrograms, (name) =>
      name === "probe" ? Program.make("probe", blank) : undefined,
    ),
    Effect.provideService(Review, {
      contract: mode === "provider" ? { ...lookup } : lookup,
      call: Effect.succeed,
    }),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, runner),
  );
  const scope = yield* Scope.fork(yield* Effect.scope);
  const registry = yield* open.pipe(Scope.provide(scope));
  const resume = Effect.andThen(Scope.close(scope, Exit.void), open);
  const start = Effect.fnUntraced(function* (name: string, program: typeof probe | typeof peer) {
    const known = mode === "nested-borrow" && program === probe && { version: version(7) };
    const child = { name: Process.Name.make(name), room, program, ...known };
    const answer = started(yield* registry.start(child, { id: name }));
    return { name: child.name, room, id: answer.id, computer };
  });
  const service = yield* start("service", probe);
  const sibling = yield* start("sibling", probe);
  const listener = yield* start("room", probe);
  const link = yield* start("peer", peer);
  const chosen = mode === "missing" ? { ...service, id: sibling.id } : service;
  const accepted = Result.getOrThrow(plan.spec(target, room, { ticket: draw.id }, [chosen]));
  const spec =
    mode === "stale" ? { ...accepted, args: { ...accepted.args, selections: [] } } : accepted;
  const { id } = started(yield* registry.start(spec, { id: "launch" }));
  const to = { name: target, id, room, computer };
  const submit = (key: string, message: Schema.Json) => f.run(p.submit(to, delivery(key), message));
  const writer = Script.childName(id, 0);
  const checks = Script.childName(id, 1);
  // Read the revision first so a concurrent append cannot get lost between the observation and wait.
  const observe = <A, E>(
    stream: string,
    check: Effect.Effect<A, E>,
    ready: (value: A) => boolean,
  ) =>
    Effect.gen(function* () {
      for (;;) {
        const after = yield* ledger.transaction((tx) => tx.head(stream).revision);
        const value = yield* check;
        if (ready(value)) return value;
        yield* ledger.wait(stream, after);
      }
    });
  const released = (name: typeof target) => {
    const stream = ProcessLedger.streamOf(name);
    return observe(stream, read(ledger, stream), (rows) =>
      rows.some((row) => row.type === "released"),
    ).pipe(
      Effect.tap((rows) =>
        Effect.sync(() =>
          expect(
            rows.map((r) => r.type),
            mode,
          ).toContain("released"),
        ),
      ),
    );
  };
  const child = (name: typeof target) =>
    observe(ProcessLedger.streamOf(name), registry.whereis(name), Option.isSome).pipe(
      Effect.map(Option.getOrThrow),
    );
  const receipts = (ready: (rows: Effect.Success<ReturnType<typeof read>>) => boolean) =>
    observe("os/sends", read(ledger), ready);
  const result = (name: typeof target, id: typeof to.id, slot?: number) => {
    const program = slot === undefined ? plan.program : plan.children[slot]!.program;
    const version = plan.versions.get(program)!;
    return ledger
      .transaction((tx) => ({
        read: ProcessLedger.publications(tx, {
          name,
          id,
          program,
          version,
          ...(slot === undefined ? {} : { owner: to.id }),
        }),
      }))
      .pipe(
        Effect.flatMap((snapshot) => snapshot.read),
        Effect.map(Option.getOrThrow),
      );
  };
  const pushed = (id: typeof to.id, count: number) =>
    Effect.gen(function* () {
      yield* delivered(fixes, seen, count);
      return yield* observe(
        "journal/" + writer + "#" + id,
        result(writer, id, 0),
        (snapshot) => snapshot.events.length >= 2 * count,
      );
    });
  expect((yield* submit("start", wake))._tag).toBe("accepted");
  return {
    ...f,
    resume,
    ending,
    fixes,
    kill,
    observe,
    dropped,
    p,
    start,
    probe,
    probes,
    service,
    sibling,
    listener,
    link,
    registry,
    plan,
    log,
    pushed,
    receipts,
    checked: (count: number) => delivered(commits, verified, count),
    verified,
    submit,
    writer,
    checks,
    child,
    released,
    result,
    to,
  };
});

it.effect.prop(
  "S3 one public input preserves the full chain and exact child",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "active");
      const writer = yield* f.child(f.writer);
      yield* f.child(f.checks);
      expect(f.log).toEqual(["edit" + draw.id, "verify"]);
      const agent = yield* f.summon;
      const chain = [f.guest, f.host, agent] as const;
      const sender = yield* f.install(chain);
      const send = (notes: Schema.Json, key: string) =>
        sender.run(sender.p.submit(f.to, delivery(key), { _tag: "repair", data: { notes } }));
      expect((yield* send(7, "bad"))._tag).toBe("refused");
      for (let i = 0; i < 2; i++) expect((yield* send("fresh", "same"))._tag).toBe("accepted");
      const receipt = yield* f.receipts((rows) =>
        rows.some((row) => JSON.stringify(row.body).includes(f.writer)),
      );
      expect(receipt.at(-1)?.body).toMatchObject({
        to: { id: writer.id },
        decision: { _tag: "accepted" },
      });
      yield* f.pushed(writer.id!, 1);
      const mail = yield* read(f.ledger, "inbox/" + f.writer);
      expect(mail).toHaveLength(1);
      expect(mail[0]?.body).toMatchObject({
        to: { id: writer.id },
        send: { issuer: f.to.id },
        message: { _tag: "fix", data: { notes: "fresh" } },
      });
      expect(mail[0]?.metadata.identity).toEqual({ _tag: "stamped", senders: chain });
      yield* f.leave(agent.id);
      expect(
        yield* Effect.result(send("stale", "revoked")).pipe(Effect.map(Result.isFailure)),
      ).toBe(true);
      expect(yield* read(f.ledger, "inbox/" + f.writer)).toHaveLength(1);
      yield* f.kill(f.writer, writer, "retire");
      yield* f.released(f.writer);
      const replacement = yield* f.start(f.writer, f.probe);
      expect(replacement.id).not.toBe(writer.id);
      const count = (yield* read(f.ledger)).length;
      yield* f.submit("again", { _tag: "repair", data: { notes: "new" } });
      const saved = yield* f.receipts((rows) => rows.length >= count + 2);
      expect(saved.at(-1)?.body).toMatchObject({
        to: { id: writer.id },
        decision: { _tag: "refused", reason: "NoProcess" },
      });
      expect(yield* read(f.ledger, "inbox/" + f.writer)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 saved occurrences route once with their own data and stable ids",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "active");
      const writer = yield* f.child(f.writer);
      const value = "c" + draw.word;
      for (const key of ["one", "two"])
        yield* f.submit(key, { _tag: "repair", data: { notes: value } });
      const snapshot = yield* f.pushed(writer.id!, 2);

      expect(snapshot.outputs).toEqual({ head: value + "-latest" });
      expect(snapshot.events.map((e) => e.index)).toEqual([0, 1, 0, 1]);
      expect(snapshot.events[2]!.position).toBeGreaterThan(snapshot.events[0]!.position);
      for (const key of ["later", "duplicate", "later"]) yield* f.submit(key, wake);
      yield* f.checked(4);
      expect(f.verified).toEqual([value, value, value, value]);
      const mail = yield* read(f.ledger, "inbox/" + f.checks);
      expect(mail).toHaveLength(4);
      const sent = mail.map((r) => Schema.decodeUnknownSync(ProcessLedger.Addressed)(r.body));
      expect(new Set(sent.map((s) => s.send.local)).size).toBe(4);
      const journal = yield* read(f.ledger, "journal/" + f.to.name + "#" + f.to.id);
      for (const [i, { send, message }] of sent.entries()) {
        expect(message).toEqual({ _tag: "check", data: { commit: value } });
        expect(
          journal.some(
            (row) =>
              row.position < mail[i]!.position && JSON.stringify(row.body).includes(send.local),
          ),
        ).toBe(true);
        expect((yield* f.run(f.p.lookup(send)))._tag).toBe("accepted");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S10 a cut after activation or delivery keeps one saved decision and original ids",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "active");
      const writer = yield* f.child(f.writer);
      yield* f.child(f.checks);
      const value = "c" + draw.word;
      const input = { _tag: "repair", data: { notes: value } };
      if (draw.order) {
        yield* f.submit("one", input);
        yield* f.pushed(writer.id!, 1);
        yield* f.submit("route", wake);
        yield* f.checked(2);
      }
      const before = yield* read(f.ledger);
      const recovered = yield* f.resume;
      expect(Option.getOrThrow(yield* recovered.whereis(f.writer)).id).toBe(writer.id);
      expect(yield* read(f.ledger)).toEqual(before);
      yield* f.submit("one", input);
      yield* f.pushed(writer.id!, 1);
      yield* f.submit("route-again", wake);
      yield* f.checked(2);
      expect(yield* read(f.ledger, "inbox/" + f.writer)).toHaveLength(1);
      expect(yield* read(f.ledger, "inbox/" + f.checks)).toHaveLength(2);
      expect(f.verified).toEqual([value, value]);
    }).pipe(Effect.scoped),
  depth,
);

for (const mode of ["finish", "handled", "unhandled"])
  it.effect.prop(
    "S8 the declared answer wins over exit and an unanswered exit keeps its reason, " + mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, mode);
        const writer = yield* f.child(f.writer);
        const value = "c" + draw.word;
        yield* f.child(f.checks);
        yield* f.run(f.p.submit(f.link, delivery("link"), "link"));
        expect(yield* Queue.take(f.probes)).toBe("link");
        if (mode === "finish") {
          for (const key of ["one", "two"])
            yield* f.submit(key, { _tag: "repair", data: { notes: value } });
          yield* f.pushed(writer.id!, 2);
          yield* f.submit("drain", wake);
          yield* f.released(f.checks);
        } else {
          yield* f.kill(f.writer, writer, "kill");
          yield* f.released(f.writer);
        }
        yield* f.submit("exit-first", wake);
        const facts = yield* f.released(f.to.name);
        const after = yield* f.result(f.to.name, f.to.id);
        const reason = { _tag: "killed" };
        const event =
          mode === "finish"
            ? { _tag: "ending", name: "done", data: { commit: value } }
            : mode === "handled"
              ? { _tag: "ending", name: "interrupted", data: { reason } }
              : { _tag: "ended", reason };
        expect(after.events.map((e) => e.event)).toEqual([event]);
        const exit = facts.find((r) => r.type === "exited")!;
        expect(exit.body).toMatchObject({ reason: { _tag: "normal" } });
        expect(after.events[0]!.position).toBeLessThan(exit.position);
        expect((yield* f.result(f.to.name, f.to.id)).events).toEqual(after.events);
        for (const to of [f.service, f.sibling, f.listener, f.link]) {
          expect((yield* f.run(f.p.submit(to, delivery("probe-" + to.name), to.name)))._tag).toBe(
            "accepted",
          );
          expect(yield* Queue.take(f.probes)).toBe(to.name);
        }
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "S8 an enclosing script passes the untouched reason to its room once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "nested");
      const job = yield* f.child(f.writer);
      const editor = yield* f.child(Script.childName(job.id!, 0));
      yield* f.child(Script.childName(job.id!, 1));
      yield* f.kill(Script.childName(job.id!, 0), editor, "kill");
      yield* f.released(Script.childName(job.id!, 0));
      yield* f.run(
        f.p.submit({ ...f.to, name: f.writer, id: job.id! }, delivery("check-job"), wake),
      );
      yield* f.released(f.writer);
      yield* f.submit("check-outer", wake);
      yield* f.released(f.to.name);
      const notices = yield* f.result(f.to.name, f.to.id);
      expect(notices.events.map((e) => e.event)).toEqual([
        { _tag: "ended", reason: { _tag: "killed" } },
      ]);
      expect((yield* f.run(f.p.submit(f.listener, delivery("reply"), "open")))._tag).toBe(
        "accepted",
      );
      expect(yield* Queue.take(f.probes)).toBe("open");
    }).pipe(Effect.scoped),
  depth,
);

for (const mode of ["first", "second", "active", "missing", "stale", "provider"])
  it.effect.prop(
    "S9 failed starts and stop release only owned steps in reverse order, " + mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, mode);
        if (mode === "active") {
          yield* f.child(f.checks);
          yield* f.registry.terminateChild(f.to.name, { id: "stop" });
        }
        yield* f.released(f.to.name);
        if (mode === "stale" || mode === "missing" || mode === "provider")
          expect(f.log).toEqual([]);
        for (const name of [f.writer, f.checks])
          expect(Option.isNone(yield* f.registry.whereis(name))).toBe(true);
        if (mode === "active") {
          const [first, last] = yield* Effect.forEach([f.writer, f.checks], (name) =>
            f.released(name),
          );
          expect(last!.at(-1)!.position).toBeLessThan(first!.at(-1)!.position);
        }
        for (const to of [f.service, f.sibling, f.listener, f.link]) {
          expect((yield* f.run(f.p.submit(to, delivery("probe-" + to.name), to.name)))._tag).toBe(
            "accepted",
          );
          expect(yield* Queue.take(f.probes)).toBe(to.name);
        }
      }).pipe(Effect.scoped),
    depth,
  );

const successFrame = Schema.Struct({
  record: Schema.Struct({
    id: Schema.String,
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      value: Schema.Struct({
        finish: Schema.optionalKey(Schema.Boolean),
        events: Schema.optionalKey(Schema.Array(Schema.Json)),
      }),
    }),
  }),
});
const appliedFrame = Schema.Struct({ record: Schema.Struct({ sourceId: Schema.String }) });

it.effect.prop(
  "S7 a saved ending keeps its place across an intervening exit and application",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "finish");
      const writer = yield* f.child(f.writer);
      const checks = yield* f.child(f.checks);
      for (const key of ["one", "two"])
        yield* f.submit(key, { _tag: "repair", data: { notes: "c" + draw.word } });
      const first = yield* f.pushed(writer.id!, 2);
      yield* f.submit("route", wake);
      yield* f.released(f.checks);
      const stream = "journal/" + f.checks + "#" + checks.id;
      const history = yield* read(f.ledger, stream);
      const message = history.find(
        (row) => Schema.is(successFrame)(row.body) && row.body.record.msg.value.finish,
      )!;
      const { record } = Schema.decodeUnknownSync(successFrame)(message.body);
      const applied = history.find(
        (row) =>
          row.type === "applied" &&
          Schema.is(appliedFrame)(row.body) &&
          row.body.record.sourceId === record.id,
      )!;
      expect(applied.position).toBeGreaterThan(message.position);
      const ref = {
        name: f.checks,
        id: checks.id!,
        owner: f.to.id,
        program: f.plan.children[1]!.program,
        version: f.plan.children[1]!.version,
      };
      const snap = (offset: number, cut = false, live = false) =>
        f.ledger
          .transaction((tx) => ({
            read: ProcessLedger.publications(
              {
                ...tx,
                read: (name, after) => {
                  const page = tx.read(name, after);
                  return {
                    ...page,
                    entries: page.entries
                      .filter(
                        (row) =>
                          !live ||
                          name !== ProcessLedger.streamOf(f.checks) ||
                          row.position < message.position,
                      )
                      .filter((row) => !cut || name !== stream || row.revision <= message.revision)
                      .map((row) => ({
                        ...row,
                        position: Position.make(
                          name === ProcessLedger.streamOf(f.checks) && row.type === "exited"
                            ? message.position * 3 + offset
                            : row.position * 3,
                        ),
                      })),
                  };
                },
              },
              ref,
            ),
          }))
          .pipe(Effect.flatMap((s) => s.read));
      expect(Option.getOrThrow(yield* snap(1)).events.map((e) => e.event._tag)).toEqual(["ending"]);
      expect(Option.getOrThrow(yield* snap(-1)).events.map((e) => e.event._tag)).toEqual(["ended"]);
      expect(Option.isNone(yield* snap(1, true, true))).toBe(true);
      const released = Option.getOrUndefined(yield* snap(1, true));
      expect(released?.events.map((e) => e.event._tag)).toEqual(["ending"]);
      expect(released?.events).toEqual(Option.getOrThrow(yield* snap(1)).events);
      expect(Option.getOrThrow(yield* snap(-1, true)).events.map((e) => e.event._tag)).toEqual([
        "ended",
      ]);
      const saved = Option.getOrThrow(yield* snap(1)).events[0]!;
      expect(saved.position).toBe(message.position * 3);
      expect(saved.revision).toBe(message.revision);
      const earlier = first.events.at(-1)!;
      expect(earlier.position).toBeLessThan(message.position);
      const writerRows = yield* read(f.ledger, "journal/" + f.writer + "#" + writer.id);
      expect(writerRows.find((r) => r.revision === earlier.revision)?.type).toBe("message");
      // Interleave a second source after the verifier answer but before its application.
      const between = yield* f.ledger.transaction((tx) => ({
        read: ProcessLedger.publications(
          {
            ...tx,
            read: (name, after) => {
              const page = tx.read(name, after);
              return {
                ...page,
                entries: page.entries.map((row) => ({
                  ...row,
                  position: Position.make(
                    row.position < earlier.position
                      ? row.position * 3
                      : message.position * 3 + 1 + row.position - earlier.position,
                  ),
                })),
              };
            },
          },
          {
            ...ref,
            name: f.writer,
            id: writer.id!,
            program: f.plan.children[0]!.program,
            version: f.plan.children[0]!.version,
          },
        ),
      }));
      const second = Option.getOrThrow(yield* between.read).events.at(-1)!;
      expect(second.position).toBeGreaterThan(saved.position);
      expect(second.position).toBeLessThan(applied.position * 3);
      yield* f.registry.terminateChild(f.to.name, { id: "stop-after-answer" });
      yield* f.released(f.writer);
      const writerStream = "journal/" + f.writer + "#" + writer.id;
      const stopped = yield* f.ledger.transaction((tx) => ({
        read: ProcessLedger.publications(
          {
            ...tx,
            read: (name, after) => {
              const page = tx.read(name, after);
              return {
                ...page,
                entries: page.entries.filter(
                  (row) => name !== writerStream || row.revision <= earlier.revision,
                ),
              };
            },
          },
          {
            ...ref,
            name: f.writer,
            id: writer.id!,
            program: f.plan.children[0]!.program,
            version: f.plan.children[0]!.version,
          },
        ),
      }));
      const final = Option.getOrUndefined(yield* stopped.read);
      expect(final?.events.slice(0, -1)).toEqual(first.events);
      expect(final?.events.at(-1)?.event).toEqual({ _tag: "ended", reason: { _tag: "shutdown" } });
      expect(final?.outputs).toEqual(first.outputs);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 an enclosing flow keeps each source chain across ordinary and final events",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "author");
      const job = yield* f.child(f.writer);
      const writer = Script.childName(job.id!, 0);
      const editor = yield* f.child(writer);
      const checks = Script.childName(job.id!, 1);
      yield* f.child(checks);
      const agent = yield* f.summon;
      const chain = [f.guest, f.host, agent] as const;
      const sender = yield* f.install(chain);
      const inner = { ...f.to, name: f.writer, id: job.id! };
      const input = { _tag: "repair", data: { notes: "c" + draw.word } };
      yield* f.run(f.p.submit(inner, delivery("first-author"), input));
      yield* sender.run(sender.p.submit(inner, delivery("second-author"), input));
      const stream = "journal/" + writer + "#" + editor.id;
      yield* f.observe(stream, read(f.ledger, stream), (rows) => {
        const messages = rows.flatMap(({ body }) =>
          Schema.is(successFrame)(body) && body.record.msg.value.events ? [body.record.id] : [],
        );
        return (
          messages.length === 2 &&
          messages.every((id) =>
            rows.some(
              (row) =>
                row.type === "applied" &&
                Schema.is(appliedFrame)(row.body) &&
                row.body.record.sourceId === id,
            ),
          )
        );
      });
      yield* f.run(f.p.submit(inner, delivery("different-waker"), wake));
      yield* f.released(checks);
      yield* f.run(f.p.submit(inner, delivery("final-wake"), wake));
      yield* f.released(f.writer);
      yield* f.submit("enclosing-wake", wake);
      yield* f.released(f.to.name);
      for (const snapshot of [
        yield* f.result(f.writer, job.id!, 0),
        yield* f.result(f.to.name, f.to.id),
      ]) {
        expect(snapshot.events.map((e) => e.event._tag)).toEqual([
          "event",
          "event",
          "event",
          "event",
          "ending",
        ]);
        expect(snapshot.events.map((e) => e.metadata.identity)).toEqual(
          [[f.guest], [f.guest], chain, chain, chain].map((senders) => ({
            _tag: "stamped",
            senders,
          })),
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S9 a mismatched nested actor prevents acquisition of every sibling",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "nested-borrow");
      yield* Effect.race(f.released(f.to.name), f.child(f.writer));
      expect(f.log).toEqual([]);
      expect(yield* read(f.ledger, ProcessLedger.streamOf(f.writer))).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S10 recovery dispatches an already saved choice exactly once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "cut");
      const writer = yield* f.child(f.writer);
      yield* f.child(f.checks);
      const input = { _tag: "repair", data: { notes: "c" + draw.word } };
      yield* f.submit("after-save", input);
      const local = yield* Queue.take(f.dropped);
      expect(yield* read(f.ledger, "inbox/" + f.writer)).toHaveLength(0);
      const before = yield* read(f.ledger, "journal/" + f.to.name + "#" + f.to.id);
      expect(
        before.some((r) => r.type === "applied" && JSON.stringify(r.body).includes(local)),
      ).toBe(true);
      yield* f.resume;
      yield* f.pushed(writer.id!, 1);
      yield* f.submit("after-save", input);
      const mail = yield* read(f.ledger, "inbox/" + f.writer);
      expect(mail).toHaveLength(1);
      expect(mail[0]?.body).toMatchObject({
        send: { issuer: f.to.id, local },
        message: { _tag: "fix", data: input.data },
      });
    }).pipe(Effect.scoped),
  depth,
);

// S11. Plant: save no end for a step that dies, and neither script hears of it.
for (const mode of ["active", "handled", "nested"])
  it.effect.prop(
    "S11 a step whose own code dies ends its script, one with a line for it and the scripts around it, " +
      mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, mode);
        const first = yield* f.child(f.writer);
        const step = mode === "nested" ? Script.childName(first.id!, 0) : f.writer;
        yield* f.child(step);
        yield* f.child(mode === "nested" ? Script.childName(first.id!, 1) : f.checks);
        yield* f.submit("go", { _tag: "repair", data: { notes: "dies" } });
        const reason = { _tag: "defect", class: "TypeError" };
        const names = mode === "nested" ? [step, f.writer, f.to.name] : [step, f.to.name];
        for (const name of names)
          yield* Effect.raceFirst(
            f.released(name),
            Effect.andThen(
              Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow), {
                times: 300,
              }),
              Effect.die(new Error(name + " never ended")),
            ),
          );
        const ends = yield* f.released(step);
        expect(ends.map((row) => row.type)).toEqual(["starting", "started", "exited", "released"]);
        expect(ends[2]!.body).toMatchObject({ reason });
        const notices = yield* f.result(f.to.name, f.to.id);
        expect(notices.events.at(-1)?.event).toEqual(
          mode === "handled"
            ? { _tag: "ending", name: "interrupted", data: { reason } }
            : { _tag: "ended", reason },
        );
      }).pipe(Effect.scoped),
    depth,
  );

// S12. Plant: take the mark off the script runner, and the script ends for good.
for (const at of ["first", "later", "wake"])
  it.effect.prop(
    "S12 trouble of the host in the script runner saves no end, and the script goes on at the next open, " +
      at,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, at === "first" ? "trouble" : "active");
        const input = { _tag: "repair", data: { notes: "c" + draw.word } };
        if (at !== "first") {
          yield* f.child(f.checks);
          f.ending.trouble = true;
          yield* f.submit("go", at === "later" ? input : wake);
        }
        while (f.ending.met === 0) yield* Effect.yieldNow;
        yield* Effect.repeat(Effect.yieldNow, { times: 200 });
        const stream = ProcessLedger.streamOf(f.to.name);
        const ended = Effect.map(read(f.ledger, stream), (rows) =>
          rows.filter((row) => row.type === "exited" || row.type === "released"),
        );
        expect(yield* ended).toEqual([]);
        f.ending.trouble = false;
        const again = yield* f.resume;
        yield* f.observe(ProcessLedger.streamOf(f.writer), again.whereis(f.writer), Option.isSome);
        if (at === "later") yield* Queue.take(f.fixes);
        expect(yield* ended).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );
