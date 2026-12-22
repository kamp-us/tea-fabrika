import { expect, it } from "@effect/vitest";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Schema, Scope } from "effect";

import { delivery, waitFor } from "./node.test-support.ts";
import { read } from "./Send.test-support.ts";
import { askers, commands } from "./Send.ts";
import { service } from "./ServiceChange.test-support.ts";
import { key } from "./Startup.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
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
        const f = yield* service(draw.id, draw.order, [], "service", held ? 0 : undefined);
        const { ledger } = f;
        const members = yield* fixture(draw);
        const room = "etc";
        yield* members.grant(room, "user");
        const copy = Effect.fnUntraced(function* (stream: string) {
          const prior = (yield* read(ledger, stream)).length;
          for (const { id, type, body, metadata } of (yield* read(members.ledger, stream)).slice(
            prior,
          ))
            yield* ledger.append(stream, id, { type, body, metadata });
        });
        for (const stream of [Identity.STREAM, Permissions.STREAM]) yield* copy(stream);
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
        yield* waitFor(() => f.attempts.length === 1 && f.events.length === 3);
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
        yield* copy(Permissions.STREAM);
        expect((yield* Effect.flip(before.answer(token.id, kept))).reason).toBe("denied");
        yield* pending("lost", held ? "Held" : "Lost");
        yield* reopen();
        yield* pending("reopened", held ? "Held" : "Lost");
        expect((yield* Effect.flip(bind)).reason).toBe("denied");
        expect(yield* read(ledger, "inbox/" + name)).toHaveLength(held ? 2 : 1);
        yield* members.grant(room, "user");
        yield* copy(Permissions.STREAM);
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
        yield* waitFor(() => f.events.some((e) => Array.isArray(e) && e[0] === "reply"));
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
