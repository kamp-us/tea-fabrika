import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Schema, Scope } from "effect";

import { copy, delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import { acceptedOn, askers, commands } from "./Send.ts";
import { arrived, service } from "./ServiceChange.test-support.ts";
import { until } from "./StartActs.test-support.ts";
import { key } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { stamped } from "./Writers.ts";

// U2. A result kept by the installer is not an answer in the service journal.
// Plant: allow a surviving deferred call through fits, and A is gone before its answer.
for (const held of [false, true])
  it.effect.prop(
    held
      ? "U2 a held service with an unanswered call cannot change or lose its asker, even after reopening"
      : "U2 a deferred call still belongs to A through a lost grant and a restart until A takes the answer",
    draws,
    (draw) =>
      Effect.gen(function* () {
        // Every member may use `/etc` itself, so a member can lose their use only of a room in there with its own access.
        const f = yield* service(draw.id, draw.order, [], "service", held ? 0 : undefined, true);
        const { ledger } = f;
        const members = f.people;
        const room = "desk";
        const chain = [members.guest] as const;
        const { runner } = yield* stamped(Context.make(Ledger, ledger), chain);
        const { project, place } = f.host.computer;
        const scope = yield* Effect.scope;
        let session = yield* Scope.fork(scope);
        let p = yield* f.open().pipe(Scope.provide(session));
        const { change, facts } = yield* f.start(p);
        const { id, name, registration, from } = change;
        const first = f.a.entries.get(registration)!.program;
        const client = commands(runner, { project, place }, chain, [first], f.root);
        const message = { _tag: "add", data: -4 };
        const receipt = yield* client
          .submit({ id, name, room, computer: place }, delivery("original"), message)
          .pipe(Effect.provideService(SendDoor, SendDoor.bound(project, place, chain)));
        if (receipt._tag !== "accepted") return yield* Effect.die(receipt);
        yield* arrived(() => f.attempts.length === 1 && f.events.length === 3);
        const original = delivery(receipt.entry);
        const ask = askers(
          ledger,
          { project, place },
          { name: registration, version: from },
        )(original).pipe(Effect.provideService(ProcessLedger.Recipient, id));
        const bind = client
          .bind(registration, from, original, message)
          .pipe(Effect.provideService(ProcessLedger.Recipient, id));
        const pending = Effect.fnUntraced(function* (
          phase: string,
          expected: "Live" | "Lost" | "Held",
        ) {
          const attempt = yield* p.changeService({ ...change, request: key(phase) });
          expect((yield* ask)._tag, phase).toBe(expected);
          expect(attempt._tag, phase).toBe("refused");
          expect((yield* read(ledger, facts)).some((r) => r.type === "selected")).toBe(false);
        });
        const reopen = Effect.fnUntraced(function* () {
          yield* Scope.close(session, Exit.void);
          session = yield* Scope.fork(scope);
          p = yield* f.open().pipe(Scope.provide(session));
        });
        yield* pending("before", "Live");
        if (draw.order) yield* reopen();
        const before = yield* bind;
        const token = f.attempts[0]!;
        const kept = Schema.decodeUnknownSync(Schema.Json)({
          _tag: "@read",
          data: Tool.succeed(token, draw.word),
        });
        if (held) {
          // A second input crashes this service. Its restart budget is empty, so the name stays held.
          f.hooks.crash = true;
          yield* f.send(draw.word, "crash");
          yield* Effect.repeat(read(ledger, facts), {
            until: (entries) => entries.some((row) => row.type === "ended"),
          });
          yield* pending("down", "Held");
        }
        yield* members.grant(room, "user", members.them, "Delete");
        yield* copy(members.ledger, ledger);
        expect((yield* Effect.flip(before.answer(token.id, kept))).reason).toBe("denied");
        yield* pending("lost", held ? "Held" : "Lost");
        yield* reopen();
        yield* pending("reopened", held ? "Held" : "Lost");
        expect((yield* Effect.flip(bind)).reason).toBe("denied");
        expect(yield* read(ledger, "inbox/" + name)).toHaveLength(held ? 2 : 1);
        yield* members.grant(room, "user");
        yield* copy(members.ledger, ledger);
        if (!draw.order) yield* reopen();
        if (held) {
          yield* pending("back", "Held");
          expect((yield* Effect.flip(bind)).reason).toBe("denied");
          expect(f.events.some((e) => Array.isArray(e) && e[0] === "reply")).toBe(false);
          return;
        }
        yield* pending("back", "Live");
        const after = yield* bind;
        expect(yield* after.answer(token.id, kept)).toBe(true);
        yield* arrived(() => f.events.some((e) => Array.isArray(e) && e[0] === "reply"));
        yield* reopen();
        expect((yield* p.changeService({ ...change, request: key("after") }))._tag).toBe(
          "selected",
        );
        expect((yield* ask)._tag).toBe("Gone");
        expect(f.events.filter((e) => Array.isArray(e) && e[0] === "reply")).toEqual([
          ["reply", "a", { _tag: "success", value: draw.word }],
        ]);
        expect(new Set(f.attempts.map((t) => t.id))).toEqual(new Set([token.id]));
      }),
    depth,
  );

// U2. Plant: judge a message by the version its process started with, not by the one that runs.
it.effect.prop(
  "U2 a message the first version finished is listed for the version that runs and no other, also when that one would refuse it now; a failed one stays out",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, ["narrow"], "events");
      const outer = yield* Effect.scope;
      let scope = yield* Scope.fork(outer);
      let p = yield* f.open().pipe(Scope.provide(scope));
      const { change } = yield* f.start(p);
      const { registration, from } = change;
      const to = version(id + 3);
      const entries = [f.a.entries.get(registration)!, ...f.revisions];
      const listed = Effect.fnUntraced(function* (version: string) {
        const { program } = entries.find((e) => e.version === version)!;
        const list = acceptedOn(f.ledger, { name: registration, version, program });
        const ask = askers(f.ledger, f.host.computer, { name: registration, version });
        const found = yield* list(() => true);
        const asked = yield* Effect.forEach(found, (m) =>
          ask(m.id).pipe(Effect.provideService(ProcessLedger.Recipient, m.recipient)),
        );
        return found.map((m, index) => [m.process, m.recipient, m.id, asked[index]!._tag]);
      });
      const asker = (local: string, version: string) =>
        askers(f.ledger, f.host.computer, { name: registration, version })(delivery(local)).pipe(
          Effect.provideService(ProcessLedger.Recipient, change.id),
          Effect.map(({ _tag }) => _tag),
        );
      const live = (local: string) => [change.name, change.id, delivery(local), "Live"];
      const refusable = -(word * 2 + 1);
      const sends = [
        ["finished", refusable],
        ["failed", -2],
      ] as const;
      for (const [local, value] of order ? sends : sends.toReversed())
        yield* f.addressed(change.id, value, local);
      yield* arrived(() => f.events.length === 4);
      // The failure is saved a moment after its step ran.
      yield* until(Effect.map(listed(from), (rows) => rows.length === 1));
      expect(yield* listed(from)).toEqual([live("finished")]);
      expect(yield* listed(to)).toEqual([]);
      expect((yield* p.changeService({ ...change, to }))._tag).toBe("selected");
      yield* Effect.flip(f.addressed(change.id, refusable, "late"));
      for (const reopened of [false, true]) {
        if (reopened) {
          yield* Scope.close(scope, Exit.void);
          scope = yield* Scope.fork(outer);
          p = yield* f.open().pipe(Scope.provide(scope));
        }
        expect(yield* listed(to)).toEqual([live("finished")]);
        expect(yield* listed(from)).toEqual([]);
        expect(yield* asker("finished", to)).toBe("Live");
        expect(yield* asker("finished", from)).toBe("Gone");
      }
      yield* f.addressed(change.id, word, "next");
      expect(yield* listed(to)).toEqual([live("finished"), live("next")]);
      expect(yield* listed(from)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
