import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { AgentId, HumanId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Duration, Effect, Exit, Fiber, Option, Stream, Tracer } from "effect";
import { SecureRandom } from "effect/crypto";

import { TurnId } from "./index.ts";
import { normal, read } from "./Ledger.test-support.ts";
import { hold, options, peer, reports, type Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, fixture, settle, until } from "./ProgramTurn.test-support.ts";

const resume = { sessionCapabilities: { resume: {} } };
const load = { loadSession: true };
const script = (n: number, agentCapabilities: object = resume) => {
  const held = hold();
  const next = { agentCapabilities, restore: (wire: Wire) => wire.respond({}) };
  let fresh = true;
  const p = peer(n, [
    (wire) => wire.respond({ protocolVersion: 1, agentCapabilities: next.agentCapabilities }),
    (wire) => {
      if (fresh) wire.respond({ sessionId: p.remote });
      else next.restore(wire);
    },
    (wire) => (fresh ? held.receive(wire) : wire.respond(normal)),
    normal,
  ]);
  const finish = Effect.fnUntraced(function* (result: object = normal) {
    const wire = yield* held.wire;
    fresh = false;
    wire.respond(result);
    return wire;
  });
  return { p, finish, next, held };
};
const other = (id: AgentId) => AgentId.make(id === "other" ? "next" : "other");

it.effect.prop(
  "R2 only explicit recovery continues the same session on the live process",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cold of [false, true]) {
        yield* Effect.gen(function* () {
          const { p, finish } = script(draw.n, cold ? load : resume);
          const f = yield* fixture(draw, p);
          const ref = yield* f.send();
          const wire = yield* finish();
          yield* until(() => f.replies.length === 1);
          const before = yield* f.session;
          yield* Effect.flip(f.host.reopen(f.origin, ref));
          expect(yield* f.state(ref)).toBe("idle");
          if (cold) yield* f.close(before.id);
          else wire.respond("eof");
          yield* settle;
          const host = cold ? yield* f.connect() : f.host;
          expect((yield* host.state(ref))._tag).toBe("closed");
          expect(Option.getOrThrow(yield* f.process.whereis(f.address)).id).toBe(f.origin.start);
          const refused = yield* f.send();
          yield* until(() => f.replies.length === 2);
          yield* f.wake(host.provider);
          yield* settle;
          yield* Effect.flip(host.reopen(f.origin, refused));
          expect(p.started).toHaveLength(1);
          yield* host.reopen(f.origin, ref);
          expect((yield* host.state(ref))._tag).toBe("idle");
          expect(yield* f.session).toEqual(before);
          expect(p.calls.map((c) => c.method)).toEqual([
            "initialize",
            "session/new",
            "session/prompt",
            "initialize",
            cold ? "session/load" : "session/resume",
          ]);
          expect(p.calls.at(-1)?.params).toMatchObject({ sessionId: p.remote });
          const next = { ...f.prompt, text: "next-" + draw.text };
          if (cold) {
            const { data } = yield* f.issue(next);
            yield* f.wake(
              host.provider,
              Program.deliver(
                { _tag: "prompt", data },
                { id: Program.DeliveryId.make(data.reference) },
              ),
            );
          } else yield* f.send(next);
          yield* until(() =>
            f.replies.some((reply) => reply.outcome === "ended" && reply.reference !== ref),
          );
          expect(f.prompts()[1]?.params).toMatchObject({
            sessionId: p.remote,
            prompt: [{ text: next.text }],
          });
          yield* settle;
          expect(
            (yield* read(f.local, before.id)).filter((row) => row.type === "ended"),
          ).toHaveLength(2);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R2 only a matching accepted configuration can restore its session",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const model = "model-" + draw.n;
      const configOptions = [
        {
          type: "select",
          id: model,
          name: model,
          category: "model",
          currentValue: model,
          options: [{ value: model, name: model }],
        },
      ];
      const p = peer(draw.n, [
        { protocolVersion: 1, agentCapabilities: resume },
        { sessionId: "remote-" + draw.n, configOptions },
        { configOptions },
      ]);
      const f = yield* fixture(draw, p);
      const ref = yield* f.send({ _tag: "config", model });
      yield* until(() => f.replies.length === 1);
      expect(f.replies[0]?.outcome).toBe("set");
      const before = yield* f.session;
      yield* f.close(before.id);
      for (const missing of [true, false]) {
        const host = yield* f.connect(
          Ledger.of({
            ...f.local,
            read: (...args) =>
              f.local.read(...args).pipe(
                Stream.filter((row) => !missing || row.type !== "configured"),
                Stream.map((row) =>
                  row.type === "configured"
                    ? {
                        ...row,
                        body: { ...Object(row.body), model: { typed: "other", resolved: model } },
                      }
                    : row,
                ),
              ),
          }),
        );
        expect(yield* Effect.isSuccess(host.reopen(f.origin, ref))).toBe(false);
      }
      expect(f.clients).toHaveLength(1);
      expect(p.started).toHaveLength(1);
      yield* f.host.reopen(f.origin, ref);
      expect(yield* f.state(ref)).toBe("idle");
      expect(yield* f.session).toEqual(before);
      expect(p.calls.slice(-2)).toMatchObject([
        { method: "session/resume", params: { sessionId: p.remote } },
        { method: "session/set_config_option", params: { value: model } },
      ]);
      expect(f.prompts()).toHaveLength(0);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "R3 the caller, original delivery, attachment and registered process must all agree",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { p, finish } = script(draw.n);
      const f = yield* fixture(draw, p);
      const ref = yield* f.send();
      yield* finish();
      yield* until(() => f.replies.length === 1);
      const before = yield* f.session;
      yield* f.close(before.id);
      const { origin, work } = f;
      const attempt = f.host.reopen(origin, ref);
      const id = Process.Id.make(SecureRandom.uuidV4Unsafe());
      const unused = yield* f.issue(f.prompt);
      for (const key of ["invalid", SecureRandom.uuidV4Unsafe(), unused.data.reference])
        yield* Effect.flip(f.host.reopen(origin, key));
      for (const change of [
        { caller: "other" },
        { start: id },
        ...[
          { starter: HumanId.make(draw.human) },
          { room: "other" },
          { role: "other" },
          { job: "other" },
          { agent: other(draw.id) },
        ].map((v) => ({ work: { ...work, ...v } })),
      ])
        expect(yield* Effect.isSuccess(f.host.reopen({ ...origin, ...change }, ref))).toBe(false);
      f.access.caller = "other";
      yield* Effect.flip(attempt);
      delete f.access.caller;
      f.access.delivery = Program.DeliveryId.make("other");
      yield* Effect.flip(attempt);
      delete f.access.delivery;
      f.grants.reopen = false;
      yield* Effect.flip(attempt);
      f.grants.reopen = true;
      const current = Option.getOrThrow(yield* f.process.whereis(f.address));
      for (const live of [
        Option.none(),
        Option.some({ ...current, id }),
        Option.some({ ...current, program: "other" }),
      ])
        yield* Effect.flip(
          attempt.pipe(
            Effect.provideService(Process, { ...f.process, whereis: () => Effect.succeed(live) }),
          ),
        );
      for (const [type, body] of [
        ["admitted", undefined],
        ["admitted", null],
        ["dispatch", undefined],
        ["attached", undefined],
        ["attached", null],
        ["attached", { session: before.id, work: { ...work, job: "other" } }],
        ["issued", { ...origin, request: { ...f.prompt, text: "other" } }],
        ["opened", { harness: "other" }],
      ] as const) {
        const host = yield* f.connect(
          Ledger.of({
            ...f.local,
            transaction: (step) =>
              f.local.transaction((tx) =>
                step({
                  ...tx,
                  get: (name, id) =>
                    Option.flatMap(tx.get(name, id), (row) => {
                      if (row.type !== type) return Option.some(row);
                      return body === undefined ? Option.none() : Option.some({ ...row, body });
                    }),
                }),
              ),
            read: (...args) =>
              f.local.read(...args).pipe(
                Stream.map((row) =>
                  row.type === type && type === "opened"
                    ? {
                        ...row,
                        body: {
                          ...Object(row.body),
                          session: { ...Object(row.body).session, ...body },
                        },
                      }
                    : row,
                ),
              ),
          }),
        );
        expect(yield* Effect.isSuccess(host.reopen(origin, ref)), type).toBe(false);
      }
      expect(f.clients).toHaveLength(1);
      expect(p.started).toHaveLength(1);
      expect(yield* read(f.local, before.id)).toEqual(before.rows);
      yield* attempt;
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "R4 failed opens and restores release their scopes and only current tools return",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const p = peer(draw.n, ["reject"]);
        const f = yield* fixture(draw, p);
        const ref = yield* f.send();
        yield* until(() => f.replies.length === 1);
        expect(yield* f.state(ref)).toBe("closed");
        expect(f.released).toEqual([0]);
        yield* Effect.flip(f.host.reopen(f.origin, ref));
        expect(p.started).toEqual(p.released);
      }).pipe(Effect.provide(services));
      for (const allow of [false, true]) {
        yield* Effect.gen(function* () {
          const { p, finish, next } = script(draw.n);
          const f = yield* fixture(draw, p);
          if (allow) f.access.rule = { _tag: "allow" };
          const { rule, folder, servers } = f.access;
          const ref = yield* f.send();
          yield* finish();
          yield* until(() => f.replies.length === 1);
          const before = yield* f.session;
          yield* f.close(before.id);
          const attempt = f.host.reopen(f.origin, ref);
          f.access.folder += "-other";
          yield* Effect.flip(attempt);
          f.access.folder = folder;
          f.access.rule = allow
            ? { _tag: "reject" }
            : { _tag: "ask", within: Duration.millis(draw.n + 1) };
          expect(yield* Effect.isSuccess(attempt)).toBe(false);
          f.access.rule = rule;
          expect(f.clients).toHaveLength(1);
          f.access.servers = [];
          expect((yield* Effect.flip(attempt))._tag).toBe("ServersDiffer");
          f.access.servers = servers;
          expect(p.started).toHaveLength(1);
          next.agentCapabilities = {};
          expect((yield* Effect.flip(attempt))._tag).toBe("CannotReopen");
          next.agentCapabilities = resume;
          next.restore = (wire) => wire.respond("reject");
          expect((yield* Effect.flip(attempt))._tag).toBe("HarnessFailed");
          for (const change of [
            { rule: { _tag: "reject" as const } },
            { folder: folder + "-new" },
            { caller: "other" },
            "revoke",
            "unregister",
          ] as const) {
            const held = hold();
            next.restore = held.receive;
            let registered = true;
            const check = attempt.pipe(
              Effect.provideService(Process, {
                ...f.process,
                whereis: (name) =>
                  registered ? f.process.whereis(name) : Effect.succeed(Option.none()),
              }),
            );
            const fiber = yield* Effect.forkChild(Effect.isSuccess(check));
            const wire = yield* held.wire;
            if (change === "revoke") f.grants.reopen = false;
            else if (change === "unregister") registered = false;
            else Object.assign(f.access, change);
            wire.respond({});
            expect(yield* Fiber.join(fiber)).toBe(false);
            f.grants.reopen = true;
            Object.assign(f.access, { rule, folder });
            delete f.access.caller;
            expect(yield* f.state(ref)).toBe("closed");
            expect(p.started).toEqual(p.released);
            expect(f.released).toEqual(f.clients.map((_, i) => i));
          }
          expect(yield* read(f.local, before.id)).toEqual(before.rows);
          next.restore = (wire) => wire.respond({});
          yield* attempt;
          expect(f.clients).toHaveLength(f.released.length + 1);
          const client = f.clients.at(-1)!;
          const call = (name: string) =>
            client
              .callTool({ name, arguments: name === "read" ? {} : { data: { line: draw.text } } })
              .pipe(Effect.map((r) => r.structuredContent));
          expect(yield* call("note")).toEqual({ _tag: "taken" });
          expect(yield* call("read")).toEqual({ _tag: "taken", output: { count: draw.n } });
          const refused = { _tag: "refused", reason: "not_allowed" };
          f.grants.read = f.grants.call = false;
          expect(yield* call("read")).toEqual(refused);
          expect(yield* call("note")).toEqual(refused);
          f.grants.call = true;
          f.grants.admit = false;
          expect(yield* call("note")).toEqual(refused);
          expect(f.messages).toHaveLength(1);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R5 recovery has one winner and final retirement releases even a held restore",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of ["stop", "kill"] as const) {
        yield* Effect.gen(function* () {
          const { p, finish, next } = script(draw.n);
          const f = yield* fixture(draw, p);
          const ref = yield* f.send();
          yield* finish();
          yield* until(() => f.replies.length === 1);
          const { id } = yield* f.session;
          const attempt = f.host.reopen(f.origin, ref);
          for (const action of ["race", "interrupt", kind]) {
            yield* f.close(id);
            const held = hold();
            next.restore = held.receive;
            const fiber = yield* Effect.forkChild(attempt);
            const wire = yield* held.wire;
            expect(yield* f.state(ref)).toBe("opening");
            if (action === "race") {
              const competitor = yield* Effect.forkChild(Effect.flip(attempt));
              yield* f.send();
              yield* settle;
              expect(f.prompts()).toHaveLength(1);
              wire.respond({});
              yield* Fiber.join(fiber);
              yield* Fiber.join(competitor);
              yield* until(() => f.replies.length === 2);
              expect(f.replies.at(-1)?.outcome).toBe("ended");
              expect(p.started).toHaveLength(2);
              expect(f.clients).toHaveLength(2);
              expect(f.released).toEqual([0]);
              expect((yield* f.session).id).toBe(id);
            } else {
              if (action === "interrupt") {
                yield* Fiber.interrupt(fiber);
                expect(yield* f.state(ref)).toBe("closed");
              } else yield* f.end(kind);
              expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true);
              expect(f.released).toEqual(f.clients.map((_, i) => i));
              expect(p.started).toEqual(p.released);
            }
          }
          expect(yield* f.process.whereis(f.address)).toEqual(Option.none());
          const agent = other(draw.id);
          const fresh = yield* f.summon(agent);
          expect(fresh.id).not.toBe(f.origin.start);
          const cold = yield* f.connect();
          for (const host of [cold, f.host]) yield* Effect.flip(host.reopen(f.origin, ref));
          next.restore = (wire) => wire.respond({ sessionId: "new-" + draw.n });
          // The newer worker over this book is the one that starts turns now.
          f.route.to = cold.provider;
          yield* f.send(f.prompt, { ...f.work, agent }, fresh.id);
          yield* until(() => f.replies.length === 3);
          expect(p.calls.at(-2)?.method).toBe("session/new");
          expect(p.calls.at(-1)?.params).toMatchObject({ sessionId: "new-" + draw.n });
          expect(f.replies.at(-1)?.start).toBe(fresh.id);
          expect((yield* all(f.local)).filter((r) => r.type === "opened")).toHaveLength(2);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R6 an unknown turn blocks both restores and all later prompts",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const asking of [false, true]) {
        yield* Effect.gen(function* () {
          const { p, held } = script(draw.n);
          const f = yield* fixture(draw, p);
          const ref = yield* f.send();
          const wire = yield* held.wire;
          if (asking)
            wire.request(draw.n, {
              toolCall: { toolCallId: draw.id },
              options: [{ kind: "allow_once", name: "Yes", optionId: "yes" }],
            });
          yield* settle;
          expect(yield* f.state(ref)).toBe(asking ? "asking" : "turn");
          yield* Effect.flip(f.host.reopen(f.origin, ref));
          const { id } = yield* f.session;
          wire.respond("eof");
          yield* until(() => f.errors.length > 0);
          expect(yield* f.state(ref)).toBe("closed");
          const rows = yield* read(f.local, id);
          for (const host of [f.host, yield* f.connect()])
            expect((yield* Effect.flip(host.reopen(f.origin, ref)))._tag).toBe("UnknownTurn");
          yield* f.send();
          yield* settle;
          expect(yield* read(f.local, id)).toEqual(rows);
          expect((yield* all(f.local)).filter((r) => r.type === "dispatch")).toHaveLength(1);
          expect(f.replies).toHaveLength(0);
          expect(p.started).toHaveLength(1);
          expect(f.prompts()).toHaveLength(1);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R6 an older reference cannot bypass a later unresolved dispatch for the same work",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["attached", "reply"] as const) {
        yield* Effect.gen(function* () {
          const { p, finish } = script(draw.n);
          const f = yield* fixture(draw, p);
          const first = yield* f.send();
          yield* finish();
          yield* until(() => f.replies.length === 1);
          const before = yield* f.session;
          f.cut[cut] = true;
          // A prompt is dispatched and attached in one write. Only a settings change can lose that.
          const second = yield* f.send(
            cut === "attached"
              ? { _tag: "config", effort: "later-" + draw.n }
              : { ...f.prompt, text: "later-" + draw.text },
          );
          yield* until(() => f.errors.length > 0);
          const saved = yield* all(f.local);
          expect(saved.filter((row) => row.type === "dispatch")).toHaveLength(2);
          expect(saved.filter((row) => row.type === "reply")).toHaveLength(1);
          const known = cut === "reply";
          expect(saved.filter((row) => row.type === "ended")).toHaveLength(known ? 2 : 1);
          yield* f.close(before.id);
          for (const host of [f.host, yield* f.connect()]) {
            if (!known) yield* Effect.flip(host.reopen(f.origin, second));
            const result = host.reopen(f.origin, first);
            if (known) {
              yield* result;
              expect((yield* host.state(first))._tag).toBe("idle");
              yield* f.close(before.id);
            } else {
              expect(yield* Effect.isSuccess(result)).toBe(false);
              expect((yield* host.state(first))._tag).toBe("closed");
              expect(f.clients).toHaveLength(1);
            }
          }
          const turns = (yield* all(f.local)).filter((row) => row.type !== "life");
          expect(turns).toEqual(saved.filter((row) => row.type !== "life"));
          expect(f.prompts()).toHaveLength(known ? 2 : 1);
          expect(p.started).toHaveLength(known ? 3 : 1);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R6 two restores preserve one end, its usage and one late consumption",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const lost of [false, true]) {
        yield* Effect.gen(function* () {
          const { p, finish, held } = script(draw.n);
          const f = yield* fixture(draw, p);
          f.cut.reply = lost;
          f.grants.answers = false;
          const ref = yield* f.send();
          const report = reports(draw.n)[lost ? 3 : 0]!;
          const usage = {
            used: draw.n,
            size: draw.n + 1,
            cost: { amount: draw.n / 100, currency: "USD" },
          };
          if (lost) (yield* held.wire).notify({ sessionUpdate: "usage_update", ...usage });
          yield* finish({ ...normal, ...report.fields });
          yield* until(() => f.errors.length > 0);
          const before = yield* f.session;
          const first = f.calls[0]!;
          if (first._tag !== "prompt") return expect.fail("missing prompt");
          expect(before.rows.map((r) => r.type)).toEqual([
            "opened",
            "claimed",
            ...(lost ? ["updated"] : []),
            "ended",
          ]);
          expect(before.value.usage).toEqual(lost ? usage : null);
          expect(before.rows[1]?.body).toMatchObject({
            turn: first.turn,
            text: f.prompt.text,
            job: f.work.job,
          });
          expect(before.value.last).toMatchObject({
            turn: first.turn,
            usage: { tokens: report.tokens },
          });
          const count = lost ? 0 : 1;
          expect(f.replies).toHaveLength(count);
          for (let i = 0; i < 2; i++) {
            yield* f.close(before.id);
            yield* f.host.reopen(f.origin, ref);
            expect(yield* f.state(ref)).toBe("idle");
            expect(f.replies).toHaveLength(count);
          }
          yield* f.host.provider.call(first);
          yield* until(() => f.replies.length > count);
          const reply = f.replies[0]!;
          f.grants.answers = true;
          for (const change of [
            { caller: "other" },
            { work: { ...f.work, job: "other" } },
            { turn: TurnId.make("other") },
            { delivery: Program.DeliveryId.make("other") },
            { token: { ...first.token, id: SecureRandom.uuidV4Unsafe() } },
          ])
            yield* Effect.flip(f.host.deliver({ ...reply, ...change }));
          yield* f.host.deliver(reply);
          yield* f.host.deliver(reply);
          yield* until(() => f.calls.some((c) => c._tag === "consume"));
          yield* settle;
          expect(f.calls.filter((c) => c._tag === "consume")).toHaveLength(1);
          expect(f.replies.map((r) => r.token.id)).toEqual(Array(count + 3).fill(first.token.id));
          expect(yield* f.session).toEqual(before);
          expect(f.prompts()).toHaveLength(1);
          expect(p.started).toHaveLength(3);
          yield* f.end("stop");
          yield* f.summon(other(draw.id));
          yield* Effect.flip((yield* f.connect()).deliver(reply));
          expect(f.calls.filter((c) => c._tag === "consume")).toHaveLength(1);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "R7 recovery keeps session data and failures off shared history and spans",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const { p, finish, next } = script(draw.n);
      const f = yield* fixture(draw, p);
      const ref = yield* f.send();
      yield* finish();
      yield* until(() => f.replies.length === 1);
      const { id } = yield* f.session;
      yield* f.close(id);
      const attempt = f.host
        .reopen(f.origin, ref)
        .pipe(Effect.provideService(Tracer.Tracer, tracer));
      for (const reply of ["reject", {}] as const) {
        next.restore = (wire) => wire.respond(reply);
        expect(yield* Effect.isSuccess(attempt)).toBe(reply !== "reject");
        const shared = inspect([spans, yield* all(f.book)], {
          depth: null,
          customInspect: false,
          showHidden: true,
          maxArrayLength: null,
          maxStringLength: null,
        });
        for (const value of [
          "prompt-" + draw.n,
          f.prompt.text,
          f.origin.caller,
          f.work.job,
          options(draw.n).folder,
          "env-" + draw.n,
          p.remote,
          id,
          "failure-" + draw.n,
        ]) {
          const bytes = Buffer.from(value);
          for (const form of [
            value,
            bytes.toString("base64"),
            bytes.toString("base64url"),
            bytes.toString("hex"),
          ])
            expect(shared).not.toContain(form);
        }
      }
    }).pipe(Effect.provide(services)),
  runs,
);
