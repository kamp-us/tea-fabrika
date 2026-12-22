import { expect, it } from "@effect/vitest";
import { Ledger, Position, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Option, Queue, Result, Schema, Scope } from "effect";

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
    Script.prepare(
      pack,
      root,
      name,
      new Map([
        ["service", { room, version: "unmatched", registration: "unmatched", declaration: edit }],
      ]),
    ).pipe(Effect.provideService(Tree, tree));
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
    versions: plan.versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, {
      ...p.scripts,
      dispatch: (issuer, action) => {
        if (!cut) return p.scripts.dispatch(issuer, action);
        cut = false;
        return Effect.asVoid(Queue.offer(dropped, action.local));
      },
    }),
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
    const child = { name: Process.Name.make(name), room, program };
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


it.effect.prop(
  "LOCAL: where the flow's exited row sits against its children's",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, "active");
      const second = yield* f.child(f.checks);
      const first = yield* f.child(f.writer);
      yield* f.registry.terminateChild(f.to.name, { id: "stop" });
      yield* f.released(f.to.name);
      const rows = [];
      for (const [label, name] of [["flow", f.to.name], ["writer", f.writer], ["checks", f.checks]] as const)
        for (const e of yield* read(f.ledger, "processes/" + name)) rows.push({ label, type: e.type, position: e.position });
      rows.sort((a, b) => a.position - b.position);
      const writer = yield* Effect.exit(f.result(f.writer, first.id!, 0));
      const checks = yield* Effect.exit(f.result(f.checks, second.id!, 1));
      const flow = yield* Effect.exit(f.result(f.to.name, f.to.id));
      const told = (label: string, x: unknown) => label + " " + JSON.stringify(x, (k, v) => (k === "outputs" || k === "metadata" ? undefined : v)).slice(0, 400);
      process.stderr.write("TOLD " + told("flow", flow) + " | " + told("checks", checks) + " | " + told("writer", writer) + "\n");
      process.stderr.write("LOCAL " + rows.filter((r) => ["stopping", "closing", "exited", "ended", "released"].includes(r.type)).map((r) => r.label + ":" + r.type + "@" + r.position).join(" ") + "\n");
    }).pipe(Effect.scoped),
  { fastCheck: { numRuns: 1 } },
);
