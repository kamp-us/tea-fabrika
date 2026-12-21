import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Ledger, RemoteLedger, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Fiber, Layer, Redacted } from "effect";
import { Command } from "effect/cli";

import { commands, release, room, setup, status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { started } from "./node.test-support.ts";
import { id, lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "L5 only public actors in scope accept a direct input to their exact registration",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { binding, actor, mail, register, prompt } = f;
      const second = yield* register("second", binding.registration);
      const top = () => ({ ...binding, to: second.to });
      const line = "@after check --commit c" + draw.word;
      const p = yield* prompt("/public", { top, route: () => Effect.succeed(undefined) });
      status(yield* p.line(line), "accepted");
      status(yield* (yield* prompt(room, { top })).line(line), "accepted");
      const closed = yield* prompt();
      for (const alias of [
        "absent",
        actor.to.name,
        actor.pid,
        actor.to.id,
        "flow/after",
        "/proc/" + actor.to.id,
      ])
        status(yield* closed.line("@" + alias + " check --commit c1"), "refused");
      status(yield* (yield* prompt(room)).line(line), "refused");
      for (const patch of [
        { id: id() },
        { name: second.to.name },
        { room: "bin" },
        { computer: Process.Place.make("wrong") },
      ]) {
        const bad = yield* prompt("/public", {
          local: () => ({ ...binding, to: { ...binding.to, ...patch } }),
          top,
        });
        status(yield* bad.line(line), "refused");
      }
      for (const patch of [{ version: "other" }, { registration: "sink" }]) {
        const bad = yield* prompt("/public", { local: () => ({ ...binding, ...patch }), top });
        status(yield* bad.line(line), "refused");
      }
      yield* actor.emit({
        _tag: "exited",
        pid: actor.pid,
        down: true,
        reason: { _tag: "defect", class: "Stop" },
      });
      yield* actor.emit({ _tag: "owed", pid: actor.pid });
      yield* actor.emit({
        ...actor.life,
        _tag: "started",
        pid: Process.Pid.make(crypto.randomUUID()),
      });
      status(yield* p.line(line), "accepted");
      expect(yield* mail(actor.to.name)).toHaveLength(2);
      expect(yield* mail(second.to.name)).toHaveLength(1);
      expect(f.routeCalls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L6 admission authenticates the full chain and checks access again after selection",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { host, guest, options, bind, mail, actor, ledger, project, computer } = f;
      const agent = yield* f.summon;
      const chain = [guest, agent, host] as const;
      const installed = yield* f.install(chain);
      const line = "@after check --commit c" + draw.word;
      const exec = installed.p.fabsh(options).exec("/public", line);
      status(yield* installed.run(exec), "accepted");
      const [entry] = yield* mail(actor.to.name);
      expect(entry?.metadata.identity).toEqual({ _tag: "stamped", senders: chain });
      expect(entry?.body).toMatchObject({
        to: actor.to,
        message: { _tag: "check", data: { commit: "c" + draw.word } },
        senders: [
          { _tag: "human", id: guest.actsFor },
          { _tag: "agent", id: agent.id, owner: agent.actsFor },
          { _tag: "human", id: host.actsFor },
        ],
      });
      for (const proof of [
        bind([]),
        bind([host, agent, host]),
        bind([guest, agent, guest]),
        bind([guest, host, agent]),
        bind(chain, ledger, ProjectId.make("another"), computer),
        bind(chain, ledger, project, Process.Place.make("another")),
      ]) {
        status(yield* Effect.provideService(exec, SendDoor, (yield* proof).sendDoor), "refused");
      }
      expect(yield* mail(actor.to.name)).toHaveLength(1);
      const restricted = () =>
        f.change({ _tag: "restricted", room: f.selected }).pipe(Effect.orDie, Effect.asVoid);
      const p = yield* f.prompt("/public", {
        route: (at, kind) => restricted().pipe(Effect.andThen(options.route!(at, kind))),
      });
      status(yield* p.line("from " + room + " use " + f.name), "local");
      status(yield* p.line(f.name), "refused");
      expect(yield* mail()).toEqual([]);
      yield* f.setup(f.selected);
      yield* f.grant(f.selected, "agentReader", "agent:" + encodeURIComponent(agent.id));
      status(yield* installed.run(installed.p.fabsh(options).exec(room, line)), "refused");
      yield* f.revoke;
      status(yield* installed.run(exec), "refused");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L7 every route answers privately and controls never become mail",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { mail, prompt, name, actor } = f;
      const p = yield* prompt();
      for (const source of ["stop @after", "kill @after --yes"])
        status(yield* p.line(source), "confirmationRequired");
      for (const source of ["stop --request r1", "pause @after", "resume @after", "ps"])
        status(yield* p.line(source), "refused");
      const handled: string[] = [];
      const control = yield* prompt("/public", {
        control: (line) =>
          Effect.sync(() => {
            handled.push(line.source);
            return { _tag: "local" } as const;
          }),
      });
      status(yield* control.line("kill @after --yes"), "local");
      expect(handled).toEqual(["kill @after --yes"]);
      status(
        yield* (yield* prompt("/public", { route: () => Effect.succeed(undefined) })).line(name),
        "refused",
      );
      expect(yield* read(f.ledger)).toEqual([]);
      status(yield* p.line("@after: ready -> @next.fix"), "refused");
      const post = " raw @after check -- " + draw.id;
      for (const source of [
        "#" + post,
        "summon " + name + " as nightly",
        "@after: ready -> @after.check",
        "@after pause",
      ])
        status(yield* p.line(source), "accepted");
      expect((yield* mail("room")).map((e) => e.body)).toMatchObject([
        { message: { _tag: "post", text: post } },
      ]);
      expect((yield* mail("root")).map((e) => e.body)).toMatchObject([
        { message: { _tag: "summon", alias: "nightly" } },
      ]);
      expect((yield* mail()).map((e) => e.body)).toMatchObject([{ message: { _tag: "edge" } }]);
      expect((yield* mail(actor.to.name)).map((e) => e.body)).toMatchObject([
        { message: { _tag: "pause", data: {} } },
      ]);
      yield* actor.end;
      status(yield* p.line("@after pause"), "refused");
      expect(yield* mail(actor.to.name)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L8 prompt and actual exec argv await admission while a real handler remains blocked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const pair = commands(
        "ci" + draw.word,
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(finish))),
      );
      const programs = [pair.program] as const;
      const f = yield* lab(draw, programs);
      const { computer: place, runner, p, check, ledger } = f;
      const registry = yield* ProcessLedger.recover({
        programs,
        place,
        versions: new Map([[pair.program, release]]),
        sendFrom: p.sendFrom,
      }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
      const name = Process.Name.make("after" + draw.word);
      const { id } = started(
        yield* registry.start(
          { name, program: pair.program, version: release, room: "public" },
          { id: "ci" },
        ),
      );
      const shell = p.fabsh({
        local: () => ({ ...pair, to: { name, id, computer: place, room: "public" } }),
      });
      const source = "@after check --commit c" + draw.id;
      const prompt = yield* shell.prompt("/public").pipe(Effect.provideService(SendDoor, check));
      const cli = (line: string, room = "/public") =>
        Command.runWith(shell.command, { version: "0.0.0", renderErrors: false })([
          "fabsh",
          "exec",
          "--room",
          room,
          line,
        ]).pipe(Effect.provideService(SendDoor, check), Effect.provide(NodeServices.layer));
      expect(yield* Effect.result(cli(source, "/missing"))).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "refused" },
      });
      yield* Effect.flip(cli("@after check"));
      expect(yield* Effect.flip(cli("stop @after --yes"))).toMatchObject({
        _tag: "confirmationRequired",
      });
      expect(yield* read(ledger)).toEqual([]);
      status(yield* prompt.line(source), "accepted");
      yield* Deferred.await(entered);
      yield* cli(source);
      expect(yield* read(ledger)).toHaveLength(2);
      expect(yield* read(ledger, "inbox/" + name)).toHaveLength(2);
      yield* Deferred.succeed(finish, undefined);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L9 a retry keeps its destination and receipt while fresh lines stay distinct",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { actor, binding, local, mail, ledger } = f;
      let current = binding;
      let resolves = 0;
      const localActor = () => {
        resolves++;
        return current;
      };
      let lose = true;
      const lossy = Ledger.of({
        ...ledger,
        transaction: (step) => {
          let committed = false;
          return ledger
            .transaction((tx) =>
              step({
                ...tx,
                append: (stream, ...args) => {
                  if (stream === "os/sends") committed = true;
                  return tx.append(stream, ...args);
                },
              }),
            )
            .pipe(
              Effect.tap(() => {
                if (!committed || !lose) return Effect.void;
                lose = false;
                return Effect.die("lost admission reply");
              }),
            );
        },
      });
      const installed = yield* f.install([f.guest], lossy);
      const p = yield* installed.p
        .fabsh({ ...f.options, local: localActor })
        .prompt("/public")
        .pipe(Effect.provideService(SendDoor, installed.check));
      const source = "@after check --commit c" + draw.id;
      const send = p.line(source, local);
      status(yield* send, "pending");
      const [saved] = yield* f.run(f.p.find());
      const receipt = saved!.decision;
      expect(receipt._tag).toBe("accepted");
      yield* actor.end;
      const next = yield* f.register(actor.to.name, binding.registration);
      current = { ...binding, to: next.to };
      expect(yield* send).toEqual(receipt);
      status(yield* p.line(source + "x", local), "refused");
      expect(resolves).toBe(1);
      status(yield* p.line(source), "accepted");
      const q = yield* f.prompt("/public", { local: localActor });
      status(yield* q.line(source, local), "accepted");
      expect((yield* mail(actor.to.name)).map((e) => e.body)).toMatchObject(
        [actor.to, next.to, next.to].map((to) => ({ to })),
      );
      expect(yield* read(ledger)).toHaveLength(3);
      const start = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const r = yield* f.prompt("/public", {
        local: localActor,
        confirm: () =>
          Deferred.succeed(start, undefined).pipe(
            Effect.andThen(Deferred.await(gate)),
            Effect.as("ready" as const),
          ),
      });
      const pending = yield* Effect.forkChild(r.line(source));
      yield* Deferred.await(start);
      expect(pending.pollUnsafe()).toBeUndefined();
      yield* next.end;
      current = { ...binding, to: (yield* f.register(actor.to.name, binding.registration)).to };
      yield* Deferred.succeed(gate, undefined);
      status(yield* Fiber.join(pending), "refused");
      expect(yield* mail(actor.to.name)).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L7 a proposed edge binds its source, destination, refill and fallback at submission",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const bindings = new Map([["after", f.binding]]);
      for (const alias of ["next", "refill", "fallback"]) {
        const { to } = yield* f.register(alias + draw.word, f.binding.registration);
        bindings.set(alias, { ...f.binding, to });
      }
      const p = yield* f.prompt("/public", { top: (alias) => bindings.get(alias) });
      const source =
        "@after: ready -> @next.check max " +
        (draw.id + 1) +
        " per @refill: changed then -> ? -> @fallback.check";
      status(yield* p.line(source), "accepted");
      const id = (name: string) => bindings.get(name)!.to.id;
      expect((yield* f.mail())[0]?.body).toMatchObject({
        message: {
          from: { actor: "after", id: id("after") },
          to: { actor: "next", id: id("next") },
          cap: {
            refill: { actor: "refill", id: id("refill") },
            otherwise: { actor: "fallback", id: id("fallback") },
          },
        },
      });
      for (const name of bindings.keys())
        status(yield* p.line(source.replace("@" + name, "@unknown")), "refused");
      const stale = yield* f.prompt("/public", {
        top: (alias) => bindings.get(alias),
        confirm: () => f.actor.end.pipe(Effect.orDie, Effect.as("ready" as const)),
      });
      status(yield* stale.line(source), "refused");
      expect(yield* f.mail()).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L8 a blank or comment-only exec still requires a readable room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      for (const line of ["", "//" + draw.id]) {
        status(yield* f.run(f.shell().exec("/missing", line)), "refused");
        status(yield* f.run(f.shell().exec("/public", line)), "local");
      }
    }).pipe(Effect.scoped),
  depth,
);

const intermittent = Effect.fnUntraced(function* (draw: Parameters<typeof setup>[0]) {
  const f = yield* setup(draw);
  let down = false;
  const source = Ledger.of({
    ...f.ledger,
    transaction: (step) =>
      Effect.suspend(() =>
        down
          ? Effect.fail(new StorageFailed({ cause: Redacted.make("offline") }))
          : f.ledger.transaction(step),
      ),
  });
  const h = yield* f.install([f.guest], source);
  const open = h.p
    .fabsh(f.options)
    .prompt("/public")
    .pipe(Effect.provideService(SendDoor, h.check));
  return {
    f,
    open,
    offline: (value: boolean) => {
      down = value;
    },
  };
});

it.effect.prop(
  "L8 a transient open failure leaves the prompt usable after recovery",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, open, offline } = yield* intermittent(draw);
      offline(true);
      const p = yield* open;
      status(yield* p.line("//" + draw.id), "pending");
      offline(false);
      status(yield* p.line(f.name), "accepted");
      expect(yield* f.mail()).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L9 a pending selection retries the original choices and leaves newer imports intact",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, open, offline } = yield* intermittent(draw);
      const p = yield* open;
      status(yield* p.line("from " + room + " use " + f.name), "local");
      offline(true);
      const send = p.line(f.name, f.local);
      status(yield* send, "pending");
      offline(false);
      status(yield* p.line("from /bin use " + f.name), "local");
      const receipt = yield* send;
      status(receipt, "accepted");
      expect(yield* send).toEqual(receipt);
      status(yield* p.line(f.name), "accepted");
      expect((yield* f.mail()).map((e) => e.body)).toMatchObject(
        [room, "/bin"].map((path) => ({
          message: { selections: [{ registration: path + "/" + f.name }] },
        })),
      );
    }).pipe(Effect.scoped),
  depth,
);
