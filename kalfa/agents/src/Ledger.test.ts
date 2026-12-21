import { createHash } from "node:crypto";
import { inspect } from "node:util";

import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  BadEntry,
  BadRow,
  child,
  type Entry,
  EntryId,
  EntryName,
  IdReused,
  Ledger,
  type LedgerAdmission,
  LedgerMiddleware,
  StorageFailed,
  TooBig,
  Unreachable,
  Revision,
} from "@kalfa/ledger";
import * as Books from "@kalfa/ledger/memory";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";

import {
  Agents,
  applyUpdate,
  Ended,
  NoSession,
  Session,
  SessionId,
  TurnId,
  type Update,
} from "./index.ts";
import {
  identity,
  inputs,
  lookup,
  memory,
  normal,
  now,
  read,
  service,
  zero,
} from "./Ledger.test-support.ts";
import { type Check, makeHistory, readProject } from "./ledger.ts";
import * as Memory from "./memory.ts";
import { handshake, hold, layer, options, peer, reasons, refused } from "./Peer.test-support.ts";

const usage = (n: number): SessionUpdate => ({
  sessionUpdate: "usage_update",
  used: n,
  size: n + 1,
  cost: { amount: n / 100, currency: "USD" },
});
const tool = (n: number): SessionUpdate => ({
  sessionUpdate: "tool_call",
  toolCallId: "tool-" + n,
  title: "title-" + n,
  _meta: { extension: n },
});
const update = (turn: TurnId, update: SessionUpdate): Update => ({ _tag: "update", turn, update });
const restored = (entry: Entry) =>
  Schema.decodeUnknownSync(Schema.Struct({ session: Session }))(entry.body).session;

it.effect.prop(
  "H1 every item survives a paged fold and explicit reopen",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const storage = yield* memory();
        const book = Ledger.of({
          ...storage,
          read: (...args) => storage.read(...args).pipe(Stream.rechunk(1)),
        });
        const zeroes = { input: 0, output: 0, cached: 0 };
        const updates: SessionUpdate[] = [
          usage(n),
          tool(n),
          tool(n),
          { sessionUpdate: "config_option_update", configOptions: [] },
        ];
        const script = reasons.map((reason, i) => ({
          reason,
          tokens: i % 2 === 0 ? null : zeroes,
          updates: i === 0 ? [] : updates,
        }));
        const row = Memory.row(script);
        const session = yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* service(book, row);
            let current = yield* h.open(options(n));
            for (const [i, step] of script.entries()) {
              const turn = TurnId.make(id + i);
              const end = Ended.make({
                turn,
                reason: step.reason,
                answer: null,
                usage: { tokens: step.tokens },
              });
              expect(yield* h.prompt(current.id, { id: turn, text })).toStrictEqual(end);
              const items = [...step.updates.map((u) => update(turn, u)), end];
              const rows = yield* read(book, current.id);
              expect(rows.slice(-items.length).map((e) => e.body)).toStrictEqual([
                ...items
                  .slice(0, -1)
                  .map((item, index) => ({ _tag: "updated", turn, index, item })),
                end,
              ]);
              current = items.reduce<Session>(applyUpdate, current);
            }
            return current;
          }),
        );
        const h = yield* service(book, row);
        expect(yield* h.session(session.id)).toStrictEqual(session);
        expect(yield* h.reopen(session.id, options(n))).toStrictEqual(session);
        expect((yield* read(book, session.id)).filter((e) => e.type === "opened")).toHaveLength(1);
        expect(row.prompts).toBe(script.length);
        const model = {
          id: "model",
          name: "model",
          type: "select",
          category: "model",
          currentValue: "resolved-" + n,
          options: [{ value: "typed-" + text, name: "choice" }],
        } as const;
        const effort = {
          ...model,
          id: "effort",
          category: "thought_level",
          currentValue: "effort-" + n,
        };
        const offer = { configOptions: [model, effort] };
        // No typed selection. The next load can change either offer or withdraw both.
        const original = peer(n, [{ protocolVersion: 1 }, { sessionId: "remote-" + n, ...offer }]);
        const seed = yield* Effect.scoped(
          Effect.gen(function* () {
            const originalHistory = yield* service(book, original.row);
            return yield* originalHistory.open(options(n));
          }),
        );
        for (const [i, configOptions] of [
          [
            { ...model, currentValue: "new-" + n },
            { ...effort, currentValue: "new-effort-" + n },
          ],
          [model],
          [],
        ].entries()) {
          const loader = peer(n, [
            { protocolVersion: 1, agentCapabilities: { loadSession: true } },
            { configOptions },
          ]);
          const expected = {
            ...seed,
            model: { typed: null, resolved: configOptions[0]?.currentValue ?? null },
            effort: { typed: null, resolved: configOptions[1]?.currentValue ?? null },
          };
          yield* Effect.scoped(
            Effect.gen(function* () {
              const resumed = yield* service(book, loader.row);
              expect(yield* resumed.reopen(seed.id, options(n))).toStrictEqual(expected);
              expect(yield* resumed.session(seed.id)).toStrictEqual(expected);
            }),
          );
          const recovered = yield* service(book, refused);
          expect(yield* recovered.session(seed.id)).toStrictEqual(expected);
          const records = yield* read(book, seed.id);
          expect(records.filter((e) => e.type === "opened")).toHaveLength(1);
          expect(records.at(-1)).toMatchObject({
            type: "reopened",
            id: "reopened:" + (i + 1),
            body: { model: expected.model.resolved, effort: expected.effort.resolved },
          });
        }
        const rejecting = peer(n, [
          { protocolVersion: 1, agentCapabilities: { loadSession: true } },
          offer,
        ]);
        const denied = yield* service(
          Ledger.of({ ...book, transaction: () => Effect.fail(new IdReused()) }),
          rejecting.row,
        );
        expect(yield* Effect.flip(denied.reopen(seed.id, options(n)))).toMatchObject({
          _tag: "AgentsRefused",
          reason: { _tag: "IdReused" },
        });
        expect(rejecting.released).toStrictEqual([seed.folder]);
        const held = hold();
        const p = peer(n, [
          { protocolVersion: 1 },
          { sessionId: "remote-" + n, ...offer },
          offer,
          offer,
          held.receive,
        ]);
        const history = yield* service(book, p.row);
        const opened = yield* history.open({
          ...options(n),
          model: "typed-" + text,
          effort: "typed-" + text,
        });
        expect(opened).toMatchObject({
          model: { typed: "typed-" + text, resolved: model.currentValue },
          effort: { typed: "typed-" + text, resolved: effort.currentValue },
        });
        const fiber = yield* history.turn(opened.id, { id, text }).pipe(
          Stream.tap((item) =>
            "toolCall" in item ? history.answer(opened.id, item.request, "allow") : Effect.void,
          ),
          Stream.runCollect,
          Effect.forkChild,
        );
        const wire = yield* held.wire;
        wire.request(n, {
          toolCall: { toolCallId: "tool-" + n },
          options: [{ optionId: "yes", name: "yes", kind: "allow_once" }],
        });
        expect(yield* Queue.take(wire.responses)).toMatchObject({
          result: { outcome: { optionId: "yes" } },
        });
        wire.notify({ sessionUpdate: "config_option_update", configOptions: [] });
        wire.respond(normal);
        const items = yield* Fiber.join(fiber);
        expect(items.map((i) => i._tag)).toStrictEqual([
          "permission_request",
          "permission_answered",
          "update",
          "ended",
        ]);
        const rows = yield* read(book, opened.id);
        expect(rows.map((e) => e.type)).toStrictEqual([
          "opened",
          "claimed",
          "updated",
          "updated",
          "updated",
          "ended",
        ]);
        expect(rows.slice(2, -1).map((e) => e.body)).toStrictEqual(
          items.slice(0, -1).map((item, index) => ({ _tag: "updated", turn: id, index, item })),
        );
        const [first] = rows;
        if (!first) return expect.fail();
        expect(restored(first)).toStrictEqual(opened);
        expect(yield* h.session(opened.id)).toStrictEqual(
          items.reduce<Session>(applyUpdate, opened),
        );
        expect(yield* Stream.runCollect(book.streams(""))).toHaveLength(3);

        // Reopening with the same offers must still observe the same stream head.
        const init = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
        const owner = yield* service(
          book,
          peer(n, [init, { sessionId: "remote-" + n, ...offer }, normal]).row,
        );
        const idle = yield* owner.open(options(n));
        const pause = hold();
        const loading = peer(n, [init, pause.receive]);
        const stale = yield* service(book, loading.row);
        const reopening = yield* Effect.forkChild(Effect.result(stale.reopen(idle.id, options(n))));
        const load = yield* pause.wire;
        const end = yield* owner.prompt(idle.id, { id, text });
        const committed = yield* read(book, idle.id);
        load.respond(offer);
        expect(yield* Fiber.join(reopening)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "UnknownTurn" },
        });
        expect(loading.released).toStrictEqual([idle.folder]);
        expect(yield* read(book, idle.id)).toStrictEqual(committed);

        const fresh = yield* service(book, peer(n, [init, offer]).row);
        expect(yield* fresh.reopen(idle.id, options(n))).toStrictEqual(applyUpdate(idle, end));
        expect(yield* read(book, idle.id)).toStrictEqual(committed);
      }),
    ),
);

class Stamp extends LedgerMiddleware.Service<Stamp>()("app/Stamp", { slot: "sender" }) {}
it.effect.prop(
  "H2 stamped entries have stable ids and a resent end keeps its placement",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory(
          LedgerMiddleware.wrap(Stamp).pipe(
            Layer.provide([
              Books.layer(),
              LedgerMiddleware.layer(
                Stamp,
                Effect.succeed(() => Option.some(n)),
              ),
            ]),
          ),
        );
        const ids = [
          id,
          "/🌿" + id,
          id.repeat(256) + "x",
          id.repeat(256) + "y",
          "\ud800" + id,
          "\ud801" + id,
          undefined,
          undefined,
        ];
        const row = Memory.row(
          ids.map(() => ({ reason: "end_turn", tokens: null, updates: [usage(n), usage(n)] })),
        );
        const h = yield* service(book, row);
        for (const permissions of [{ _tag: "allow" }, { _tag: "reject" }] as const) {
          const session = yield* h.open({ ...options(n), permissions });
          const turns: TurnId[] = [];
          for (const raw of ids) {
            const end = yield* h.prompt(
              session.id,
              raw === undefined ? { text } : { text, id: TurnId.make(raw) },
            );
            if (raw !== undefined) expect(end.turn).toBe(raw);
            turns.push(end.turn);
          }
          expect(new Set(turns).size).toBe(ids.length);
          const rows = yield* read(book, session.id);
          expect(rows.map((e) => e.id)).toStrictEqual([
            "opened",
            ...turns.flatMap((turn) => {
              const parent = EntryId.make(
                createHash("sha256").update(JSON.stringify(turn)).digest("hex"),
              );
              return ["claimed", "updated-0", "updated-1", "ended"].map((name) =>
                child(EntryName.make(name), parent),
              );
            }),
          ]);
          expect(rows[0]?.body).toStrictEqual({
            _tag: "opened",
            ...identity,
            session: Schema.encodeSync(Session)(session),
          });
          for (const entry of rows) {
            expect(entry.metadata).toStrictEqual({ sender: n });
            expect(entry.body).not.toHaveProperty("by");
            if (entry.type === "claimed") expect(entry.body).toMatchObject({ ...identity, text });
            if (entry.type !== "ended") continue;
            const { stream, id, body, type, position, revision } = entry;
            const copy = Schema.decodeUnknownSync(Ended)(body);
            expect(yield* book.append(stream, id, { type, body: copy })).toMatchObject({
              position,
              revision,
            });
            expect(yield* Effect.flip(book.append(stream, id, { type, body: null }))).toMatchObject(
              { _tag: "IdReused" },
            );
          }
          expect(yield* read(book, session.id)).toStrictEqual(rows);
        }
      }),
    ),
);

it.effect.prop(
  "H3 only the original authorized request can replay any saved end",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const p = peer(n, [...handshake(n), normal, { stopReason: "refusal" }]);
        const input = { id, text };
        const { session, first, other } = yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* service(book, p.row);
            const session = yield* h.open(options(n));
            const other = yield* h.open(options(n));
            const first = yield* h.prompt(session.id, input);
            yield* h.prompt(session.id, { text, id: TurnId.make(id + "!") });
            const readOnly = yield* service(book, p.row, lookup);
            const live = yield* readOnly.open(options(n));
            expect(
              yield* Effect.flip(readOnly.prompt(live.id, { id: TurnId.make(id + "?"), text })),
            ).toMatchObject({ _tag: "NoSession" });
            return { session, first, other };
          }),
        );
        const next = peer(n);
        const h = yield* service(book, next.row, lookup);
        expect(yield* h.prompt(session.id, input)).toStrictEqual(first);
        expect(yield* Stream.runCollect(h.turn(session.id, input))).toStrictEqual([first]);
        expect(yield* Effect.flip(h.prompt(session.id, { id, text: text + "!" }))).toMatchObject({
          _tag: "TurnIdReused",
        });
        expect(yield* Effect.flip(h.prompt(other.id, input))).toMatchObject({ _tag: "NoSession" });
        expect(
          yield* Effect.flip(h.prompt(session.id, { id: TurnId.make(id + "?"), text })),
        ).toMatchObject({ _tag: "NoSession" });
        let allowed = true;
        for (const check of [
          () => Effect.succeed({ ...identity, caller: "different" }),
          () => Effect.succeed({ ...identity, job: "different" }),
          () => new NoSession(),
          () => {
            const before = allowed;
            allowed = false;
            return before ? Effect.succeed(identity) : new NoSession();
          },
        ] satisfies Check[]) {
          const denied = yield* service(book, next.row, check);
          expect(yield* Effect.flip(denied.prompt(session.id, input))).toMatchObject({
            _tag: "NoSession",
          });
        }
        const different = { ...identity, job: "different" };
        const wrong = yield* service(book, next.row, () => Effect.succeed(different));
        expect(yield* Effect.flip(wrong.session(session.id))).toMatchObject({ _tag: "NoSession" });
        expect(yield* Effect.flip(wrong.reopen(session.id, options(n)))).toMatchObject({
          _tag: "NoSession",
        });
        const continued = yield* service(book, next.row, () =>
          Effect.succeed({ ...different, continueFrom: identity.job }),
        );
        expect((yield* continued.session(session.id)).last).toBeNull();
        expect(yield* Effect.flip(continued.prompt(session.id, input))).toMatchObject({
          _tag: "NoSession",
        });
        const resumed = peer(n, [
          { protocolVersion: 1, agentCapabilities: { loadSession: true } },
          {},
        ]);
        const resuming = yield* service(book, resumed.row, () =>
          Effect.succeed({ ...different, continueFrom: identity.job }),
        );
        expect((yield* resuming.reopen(session.id, options(n))).last).toBeNull();
        let job = identity.job;
        const connected = yield* service(book, p.row, () => Effect.succeed({ ...identity, job }));
        const live = yield* connected.open(options(n));
        job = different.job;
        expect(yield* Effect.flip(connected.session(live.id))).toMatchObject({ _tag: "NoSession" });
        expect(yield* Effect.flip(wrong.reopen(live.id, options(n)))).toMatchObject({
          _tag: "NoSession",
        });
        expect(yield* Effect.flip(connected.close(live.id))).toMatchObject({ _tag: "NoSession" });
        expect(yield* Effect.flip(connected.prompt(live.id, input))).toMatchObject({
          _tag: "NoSession",
        });
        expect(yield* continued.session(live.id)).toStrictEqual(live);
        expect(yield* read(book, live.id)).toHaveLength(1);
        job = identity.job;
        yield* connected.prompt(live.id, input);
        job = different.job;
        expect(
          yield* Effect.flip(connected.prompt(live.id, { id: TurnId.make(id + "-fresh"), text })),
        ).toMatchObject({ _tag: "NoSession" });
        expect(next.started).toHaveLength(0);
        expect(next.calls).toHaveLength(0);
        expect(p.calls.filter((c) => c.method === "session/prompt")).toHaveLength(3);
      }),
    ),
);

it.effect.prop(
  "H4 one writer claims before dispatch, joins readers and fences competing owners",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, normal]);
        const input = { id, text };
        const blocked = TurnId.make(id + "-revoked");
        const after = TurnId.make(id + "-next");
        let revoked = false;
        const h = yield* service(book, p.row, (request) =>
          "input" in request && "id" in request.input && request.input.id === blocked && revoked
            ? new NoSession()
            : Effect.succeed(identity),
        );
        const session = yield* h.open(options(n));
        const run = h.prompt(session.id, input);
        const leading = yield* Effect.forkChild(run, now);
        const wire = yield* held.wire;
        expect((yield* read(book, session.id)).map((e) => e.type)).toStrictEqual([
          "opened",
          "claimed",
        ]);
        const joined = yield* Effect.forkChild(Stream.runCollect(h.turn(session.id, input)), now);
        const waiting = yield* Effect.forkChild(
          Effect.flip(h.prompt(session.id, { id: blocked, text })),
          now,
        );
        const ask = { id: after, text };
        const queued = yield* Effect.forkChild(h.prompt(session.id, ask), now);
        ask.text += "!";
        revoked = true;
        expect(yield* Effect.flip(h.prompt(session.id, { id, text: text + "!" }))).toMatchObject({
          _tag: "TurnIdReused",
        });
        wire.notify(tool(n));
        wire.respond(normal);
        const end = yield* Fiber.join(leading);
        expect(yield* Fiber.join(joined)).toStrictEqual([update(id, tool(n)), end]);
        expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "NoSession" });
        expect(yield* Fiber.join(queued)).toMatchObject({ turn: after });
        expect((yield* read(book, session.id)).map((e) => e.type)).toStrictEqual([
          "opened",
          "claimed",
          "updated",
          "ended",
          "claimed",
          "ended",
        ]);
        expect(
          p.calls.filter((c) => c.method === "session/prompt").map((c) => c.params),
        ).toStrictEqual(
          [text, text].map((text) => ({ sessionId: p.remote, prompt: [{ type: "text", text }] })),
        );

        const row = Memory.row([
          { reason: "end_turn", tokens: null },
          { reason: "end_turn", tokens: null },
        ]);
        const original = yield* service(book, row);
        const opened = yield* original.open(options(n));
        // Give two independent writers the very same read, even if one commits before the other.
        const snapshot = yield* read(book, opened.id);
        const owner = yield* service(
          Ledger.of({ ...book, read: () => Stream.fromIterable(snapshot) }),
          row,
        );
        yield* owner.reopen(opened.id, options(n));
        const rival = yield* service(
          Ledger.of({ ...book, read: () => Stream.fromIterable(snapshot) }),
          row,
        );
        yield* rival.reopen(opened.id, options(n));
        const left = yield* Effect.forkChild(Effect.result(owner.prompt(opened.id, input)), now);
        const right = yield* Effect.forkChild(Effect.result(rival.prompt(opened.id, input)), now);
        const results = [yield* Fiber.join(left), yield* Fiber.join(right)];
        expect(results.filter(Result.isSuccess)).toHaveLength(1);
        expect(results.filter(Result.isFailure).map((r) => r.failure._tag)).toStrictEqual([
          "UnknownTurn",
        ]);
        expect(row.prompts).toBe(1);
        expect(yield* read(book, opened.id)).toHaveLength(3);

        // Distinct ids pass the claim-id check. Only comparing the head stops the second writer.
        const holdFirst = hold();
        const firstPeer = peer(n, [...handshake(n), holdFirst.receive]);
        const firstHost = yield* service(book, firstPeer.row);
        const idle = yield* firstHost.open(options(n));
        const idleRows = yield* read(book, idle.id);
        const otherPeer = peer(n, [
          { protocolVersion: 1, agentCapabilities: { loadSession: true } },
          {},
          normal,
        ]);
        const stale = yield* service(
          Ledger.of({ ...book, read: () => Stream.fromIterable(idleRows) }),
          otherPeer.row,
        );
        yield* stale.reopen(idle.id, options(n));
        const running = yield* Effect.forkChild(firstHost.prompt(idle.id, input), now);
        const pending = yield* holdFirst.wire;
        const second = yield* Effect.result(stale.prompt(idle.id, { id: after, text }));
        expect(
          [...firstPeer.calls, ...otherPeer.calls].filter((c) => c.method === "session/prompt"),
        ).toHaveLength(1);
        expect(second).toMatchObject({ _tag: "Failure", failure: { _tag: "UnknownTurn" } });
        expect((yield* read(book, idle.id)).map((e) => e.type)).toStrictEqual([
          "opened",
          "claimed",
        ]);
        pending.respond(normal);
        yield* Fiber.join(running);

        // A grant lost at commit blocks the wire even though the claim survived.
        const blockedPeer = peer(n, [...handshake(n), normal]);
        let granted = true;
        const guarded = yield* service(
          Ledger.of({
            ...book,
            transaction: (step) =>
              book.transaction(step).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    granted = false;
                  }),
                ),
              ),
          }),
          blockedPeer.row,
          (request) =>
            request.operation === "start" && !granted ? new NoSession() : Effect.succeed(identity),
        );
        const blockedSession = yield* guarded.open(options(n));
        expect(yield* Effect.flip(guarded.prompt(blockedSession.id, input))).toMatchObject({
          _tag: "NoSession",
        });
        expect(yield* Effect.flip(guarded.prompt(blockedSession.id, input))).toMatchObject({
          _tag: "UnknownTurn",
        });
        expect(blockedPeer.calls.filter((c) => c.method === "session/prompt")).toHaveLength(0);

        // A late reader can arrive after publication but before the core stream has closed.
        const release = yield* Deferred.make<void>();
        const published = yield* Deferred.make<void>();
        const core = Context.get(
          yield* Layer.build(layer({ first: peer(n, [...handshake(n), normal]).row })),
          Agents,
        );
        const closing = yield* makeHistory(book, () => Effect.succeed(identity)).pipe(
          Effect.provideService(Agents, {
            ...core,
            turn: (...args) =>
              Stream.concat(core.turn(...args), Stream.fromEffectDrain(Deferred.await(release))),
          }),
        );
        const saved = yield* closing.open(options(n));
        const watching = yield* closing.turn(saved.id, input).pipe(
          Stream.tap(() => Deferred.succeed(published, undefined)),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(published);
        const late = yield* Effect.forkChild(closing.prompt(saved.id, input), now);
        yield* Deferred.succeed(release, undefined);
        expect(yield* Fiber.join(watching)).toStrictEqual([yield* Fiber.join(late)]);
      }),
    ),
);

it.effect.prop(
  "H5 cancellation, abandoned readers and cut writes keep only confirmed ends",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const input = { id, text };
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive]);
        const h = yield* service(book, p.row);
        const session = yield* h.open(options(n));
        const reader = yield* Effect.forkChild(h.prompt(session.id, input), now);
        const wire = yield* held.wire;
        yield* Fiber.interrupt(reader);
        wire.notify(usage(n));
        yield* book.wait("session/" + session.id, Revision.make(2));
        const back = yield* Effect.forkChild(h.prompt(session.id, input), now);
        yield* h.cancel(session.id, id);
        expect(p.notifications.map((n) => n.method)).toStrictEqual(["session/cancel"]);
        expect((yield* read(book, session.id)).map((e) => e.type)).toStrictEqual([
          "opened",
          "claimed",
          "updated",
        ]);
        wire.respond({ stopReason: "max_tokens" });
        expect(yield* Fiber.join(back)).toMatchObject({ reason: "max_tokens" });
        const restarted = yield* service(book, refused);
        expect(yield* restarted.prompt(session.id, input)).toMatchObject({ reason: "max_tokens" });
        for (const cut of ["before", "after", "update", "end", "ack", "reject", "eof"] as const) {
          const failure = new StorageFailed({ cause: Redacted.make(text) });
          const store = Ledger.of({
            ...book,
            append: (s, k, e, o) => {
              const save = book.append(s, k, e, o);
              if (
                (cut === "update" && e.type === "updated") ||
                (cut === "end" && e.type === "ended")
              )
                return Effect.fail(failure);
              return cut === "ack" && e.type === "ended"
                ? save.pipe(Effect.andThen(Effect.fail(failure)))
                : save;
            },
          });
          const pause = hold();
          const client = peer(n, [...handshake(n), pause.receive]);
          const saved = yield* Effect.scoped(
            Effect.gen(function* () {
              const svc = yield* service(store, client.row);
              const saved = yield* svc.open(options(n));
              const seen: Array<Update | Ended> = [];
              const task = yield* svc.turn(saved.id, input).pipe(
                Stream.runForEach((i) =>
                  Effect.sync(() => {
                    seen.push(i);
                  }),
                ),
                Effect.result,
                Effect.forkChild,
              );
              const peer = yield* pause.wire;
              if (cut === "before") return saved;
              peer.notify(usage(n));
              if (cut === "after") {
                yield* book.wait("session/" + saved.id, Revision.make(2));
                return saved;
              }
              peer.respond(cut === "reject" || cut === "eof" ? cut : normal);
              expect(yield* Fiber.join(task)).toMatchObject({ _tag: "Failure" });
              expect(seen).toStrictEqual(cut === "update" ? [] : [update(id, usage(n))]);
              return saved;
            }),
          );
          if (cut === "ack") {
            expect(yield* restarted.prompt(saved.id, input)).toMatchObject({
              turn: id,
              reason: "end_turn",
            });
            continue;
          }
          expect(yield* Effect.flip(restarted.prompt(saved.id, input))).toMatchObject({
            _tag: "UnknownTurn",
          });
          expect(
            yield* Effect.flip(restarted.prompt(saved.id, { id: TurnId.make(id + "!"), text })),
          ).toMatchObject({ _tag: "UnknownTurn" });
          expect(yield* Effect.flip(restarted.reopen(saved.id, options(n)))).toMatchObject({
            _tag: "UnknownTurn",
          });
          expect(
            yield* Effect.flip(restarted.prompt(saved.id, { id, text: text + "!" })),
          ).toMatchObject({ _tag: "TurnIdReused" });
          expect(client.calls.filter((c) => c.method === "session/prompt")).toHaveLength(1);
        }
      }),
    ),
);

it.effect.prop(
  "H6 contradictory histories and late failures never yield a prefix",
  inputs,
  ({ n, id, text }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const h = yield* service(
          book,
          Memory.row([{ reason: "end_turn", tokens: null, updates: [usage(n)] }]),
        );
        const input = { id, text };
        const session = yield* h.open(options(n));
        const missing = SessionId.make(session.id + "!");
        expect(yield* Effect.flip(h.session(missing))).toMatchObject({ _tag: "NoSession" });
        const last = yield* h.prompt(session.id, input);
        const rows = yield* read(book, session.id);
        const [opened, claim, changed, end] = rows;
        if (!opened || !claim || !changed || !end) return expect.fail();
        const p = peer(n);
        const altered = (body: Schema.Json) => [opened, claim, { ...changed, body }, end];
        const body = {
          _tag: "updated",
          turn: id,
          index: 0,
          item: {
            _tag: "update",
            turn: id,
            update: Schema.decodeUnknownSync(Schema.Json)(usage(n)),
          },
        };
        const extra = Revision.make(5);
        const resolution = {
          ...end,
          type: "reopened",
          body: { _tag: "reopened", model: null, effort: null },
        };
        const bad: Entry[][] = [
          [opened, claim, changed, { ...resolution, id: EntryId.make("reopened:3") }],
          [...rows, { ...resolution, id: EntryId.make("reopened:1"), revision: extra }],
          [
            ...rows,
            {
              ...resolution,
              id: EntryId.make("reopened:4"),
              revision: extra,
              body: { ...resolution.body, model: n },
            },
          ],
          [{ ...opened, stream: "other" }, claim, changed, end],
          [
            {
              ...opened,
              body: {
                _tag: "opened",
                ...identity,
                session: Schema.encodeSync(Session)({ ...session, id: missing }),
              },
            },
            claim,
            changed,
            end,
          ],
          [
            {
              ...opened,
              body: {
                _tag: "opened",
                ...identity,
                session: Schema.encodeSync(Session)({ ...session, last }),
              },
            },
            claim,
            changed,
            end,
          ],
          [opened, { ...claim, type: "unrelated" }, changed, end],
          [opened, { ...claim, id: EntryId.make("wrong") }, changed, end],
          [opened, { ...claim, body: null }, changed, end],
          [opened, changed, claim, end],
          [opened, claim, changed, { ...end, revision: extra }],
          [opened, claim, changed, { ...end, body: { ...last, turn: id + "!" } }],
          [opened, claim, changed, end, { ...end, revision: extra }],
          [opened, claim, changed, end, { ...changed, revision: extra }],
          altered({ ...body, index: 1 }),
          altered({ ...body, item: { ...body.item, turn: id + "!" } }),
          ...[
            {},
            { sessionUpdate: "usage_update", used: -n, size: n },
            {
              sessionUpdate: "usage_update",
              used: n,
              size: n,
              cost: { amount: text, currency: "USD" },
            },
            { sessionUpdate: "config_option_update", configOptions: [{ type: "select" }] },
          ].map((update) => altered({ ...body, item: { ...body.item, update } })),
        ];
        for (const entries of bad) {
          const history = yield* service(
            Ledger.of({ ...book, read: () => Stream.fromIterable(entries) }),
            p.row,
          );
          expect(yield* Effect.flip(history.prompt(session.id, input))).toMatchObject({
            _tag: "AgentsUnavailable",
            reason: { _tag: "BadRow" },
          });
        }
        const failure = new Unreachable({ cause: Redacted.make(text) });
        const history = yield* service(
          Ledger.of({
            ...book,
            read: () => Stream.concat(Stream.fromIterable(rows), Stream.fail(failure)),
          }),
          p.row,
        );
        expect(yield* Effect.flip(history.prompt(session.id, input))).toMatchObject({
          reason: failure,
        });
        expect(p.started).toHaveLength(0);
      }),
    ),
);

class Quota extends Context.Service<Quota, LedgerAdmission.LedgerAdmission>()("app/Quota") {}
it.effect.prop(
  "H7 failures and refusals retain their cause and BadEntry dies",
  inputs,
  ({ n, text, id }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const cause = Redacted.make(text);
        const p = peer(n, handshake(n));
        const h = yield* service(book, p.row);
        const session = yield* h.open(options(n));
        for (const reason of [
          new BadRow({ cause }),
          new Unreachable({ cause }),
          new StorageFailed({ cause }),
        ]) {
          const history = yield* service(
            Ledger.of({ ...book, read: () => Stream.fail(reason) }),
            refused,
          );
          const read = history.session(session.id);
          const error = yield* Effect.flip(read);
          expect(error._tag).toBe("AgentsUnavailable");
          expect(error.cause).toBe(reason);
          const retry = yield* read.pipe(
            Effect.catchReason("AgentsUnavailable", "BadRow", () => Effect.succeed(false)),
            Effect.catchTag("AgentsUnavailable", () => Effect.succeed(true)),
          );
          expect(retry).toBe(reason._tag !== "BadRow");
        }
        const deny = yield* memory(
          Books.layer(undefined, [Quota]).pipe(
            Layer.provide(
              Layer.succeed(Quota, {
                admit: (e) => (e.type === "claimed" ? Result.fail("denied") : Result.void),
              }),
            ),
          ),
        );
        const small = yield* memory(Books.layer({ limits: { bytes: 1500 } }));
        for (const [store, tag] of [
          [deny, "AdmissionRefused"],
          [small, "TooBig"],
          [Ledger.of({ ...book, transaction: () => Effect.fail(new IdReused()) }), "IdReused"],
        ] as const) {
          const history = yield* service(store, p.row);
          const session = yield* history.open(options(n));
          const call = history.prompt(session.id, { id, text: text + "!".repeat(1600) });
          const error = yield* Effect.flip(call);
          if (error._tag !== "AgentsRefused") return expect.fail();
          expect(error.reason._tag).toBe(tag);
          expect(error.cause).toBe(error.reason);
          if (tag === "AdmissionRefused")
            expect(
              yield* call.pipe(
                Effect.catchReason("AgentsRefused", "AdmissionRefused", (reason) =>
                  Effect.succeed(reason.admission),
                ),
              ),
            ).toBe(Quota.key);
          expect(yield* read(store, session.id)).toHaveLength(1);
        }
        for (const reason of [
          new AdmissionRefused({ admission: Quota.key, reason: "denied" }),
          new TooBig({ bytes: n + 1, limit: n }),
          new IdReused(),
          new StorageFailed({ cause }),
          new BadEntry({ part: "entry" }),
        ]) {
          const history = yield* service(
            Ledger.of({ ...book, append: () => Effect.fail(reason) }),
            p.row,
          );
          const outcome = yield* Effect.exit(history.open(options(n)));
          if (Exit.isSuccess(outcome)) return expect.fail();
          if (reason._tag === "BadEntry") expect(Cause.hasDies(outcome.cause)).toBe(true);
          else expect(Result.getOrThrow(Cause.findError(outcome.cause)).cause).toBe(reason);
        }
        expect(p.released).toHaveLength(5);
        expect(p.calls.filter((c) => c.method === "session/prompt")).toHaveLength(0);
      }),
    ),
);

it.effect.prop(
  "H8 only checked project facts travel and private values stay out of spans and errors",
  inputs,
  ({ n, text, id }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const book = yield* memory();
        const project = yield* memory();
        const facts = ["one", "two"].map((sender, i) => ({
          reference: "opaque-" + i,
          sender,
          outcome: "ended",
          cost: i === 0 ? { amount: n, currency: "USD" } : null,
        }));
        for (const [i, body] of facts.entries())
          yield* project.append("agents", EntryId.make(String(i)), {
            type: "session",
            body,
            metadata: { extra: "internal" },
          });
        yield* project.append("other", EntryId.make("more"), { type: "session", body: null });
        const p = peer(n, [
          ...handshake(n),
          ({ notify, respond }) => {
            notify(tool(n));
            notify({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "answer-" + n + text },
            });
            respond(normal);
          },
        ]);
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const input = { id: TurnId.make("turn-" + n + id), text: "prompt-" + n + text };
        const names = [
          "typed-model",
          "typed-effort",
          "resolved-model",
          "resolved-effort",
          "new-model",
          "new-effort",
          "permission-tool",
          "option",
          "label",
        ].map((key) => key + "-" + n);
        const model = {
          id: "config-model-" + n,
          name: "model",
          type: "select",
          category: "model",
          currentValue: "resolved-model-" + n,
          options: [{ name: "model", value: "typed-model-" + n }],
        };
        const effort = {
          ...model,
          id: "config-effort-" + n,
          name: "effort",
          category: "thought_level",
          currentValue: "resolved-effort-" + n,
          options: [{ name: "effort", value: "typed-effort-" + n }],
        };
        const offer = { configOptions: [model, effort] };
        const changedOffer = {
          configOptions: [
            { ...model, currentValue: "new-model-" + n },
            { ...effort, currentValue: "new-effort-" + n },
          ],
        };
        const first = peer(n, [
          { protocolVersion: 1 },
          { sessionId: "remote-" + n, ...offer },
          offer,
          offer,
        ]);
        const pause = hold();
        const loaded = peer(n, [
          { protocolVersion: 1, agentCapabilities: { loadSession: true } },
          changedOffer,
          changedOffer,
          changedOffer,
          pause.receive,
        ]);
        const { session, errors, seen } = yield* Effect.gen(function* () {
          const opening = yield* service(book, first.row);
          const selected = yield* opening.open({
            ...options(n),
            model: "typed-model-" + n,
            effort: "typed-effort-" + n,
          });
          yield* opening.close(selected.id);
          const delegated = yield* service(book, loaded.row);
          const confirmed = yield* delegated.reopen(selected.id, options(n));
          expect(confirmed.model.resolved).toBe("new-model-" + n);
          expect(confirmed.effort.resolved).toBe("new-effort-" + n);
          expect(yield* delegated.session(selected.id)).toStrictEqual(confirmed);
          names.push(selected.id, model.id, effort.id);
          const task = yield* delegated.turn(selected.id, input).pipe(
            Stream.tap((item) => {
              if (!("toolCall" in item)) return Effect.void;
              names.push(item.request);
              return delegated.answer(selected.id, item.request, "allow");
            }),
            Stream.runDrain,
            Effect.forkChild,
          );
          const wire = yield* pause.wire;
          wire.request(n, {
            toolCall: { toolCallId: "permission-tool-" + n },
            options: [{ optionId: "option-" + n, name: "label-" + n, kind: "allow_once" }],
          });
          expect(yield* Queue.take(wire.responses)).toMatchObject({
            result: { outcome: { optionId: "option-" + n } },
          });
          yield* delegated.cancel(selected.id, input.id);
          expect(loaded.notifications.map((note) => note.method)).toStrictEqual(["session/cancel"]);
          wire.respond({ stopReason: "cancelled" });
          yield* Fiber.join(task);
          yield* delegated.close(selected.id);
          expect(loaded.released).toStrictEqual([selected.folder]);
          const session = yield* Effect.scoped(
            Effect.gen(function* () {
              const h = yield* service(book, p.row);
              const session = yield* h.open(options(n));
              yield* Stream.runDrain(h.turn(session.id, input));
              return session;
            }),
          );
          const h = yield* service(book, refused);
          yield* h.session(session.id);
          yield* h.prompt(session.id, input);
          const changed = yield* Effect.flip(
            h.prompt(session.id, { ...input, text: input.text + "!" }),
          );
          const deny = yield* service(book, refused, () => new NoSession());
          const denied = yield* Effect.flip(deny.prompt(session.id, input));
          const bad = yield* service(
            Ledger.of({
              ...book,
              read: (...args) =>
                book.read(...args).pipe(Stream.map((e) => ({ ...e, body: input.text }))),
            }),
            refused,
          );
          const broken = yield* Effect.flip(bad.session(session.id));
          const seen = yield* Effect.forEach(facts, (expected) =>
            readProject(project, (fact) => Effect.succeed(expected.sender === fact.sender)),
          );
          return { session, errors: [changed, denied, broken], seen };
        }).pipe(Effect.withTracerEnabled(true), Effect.provideService(Tracer.Tracer, tracer));
        expect(seen).toStrictEqual(facts.map((f) => [f]));
        const shared = yield* Stream.runCollect(project.streams("")).pipe(
          Effect.flatMap((names) =>
            Effect.forEach(names, (name) => Stream.runCollect(project.read(name, zero))),
          ),
        );
        expect(shared.flat()).toHaveLength(3);
        expect(spans.some((s) => s.name === "agents.history.prompt")).toBe(true);
        const recorded = spans.map(({ name, attributes, events, links, status }) => ({
          name,
          attributes,
          events,
          links,
          status,
        }));
        const rendered = inspect(
          { shared, seen, errors, recorded },
          {
            depth: null,
            customInspect: false,
            showHidden: true,
            maxArrayLength: null,
            maxStringLength: null,
          },
        );
        for (const marker of [
          session.id,
          session.serversHash,
          session.remote,
          session.folder,
          identity.job,
          identity.caller,
          ...names,
          input.id,
          input.text,
          "answer-" + n + text,
          ...["arg", "http", "env", "sse", "turn", "tool", "title", "answer", "prompt"].map(
            (k) => k + "-" + n,
          ),
        ]) {
          expect(rendered).not.toContain(marker);
          for (const encoding of ["hex", "base64", "base64url"] as const)
            expect(rendered).not.toContain(Buffer.from(marker).toString(encoding));
        }
        yield* project.append("agents", EntryId.make("invalid"), {
          type: "session",
          body: { ...facts[0], unexpected: input.text },
        });
        expect(yield* Effect.flip(readProject(project, () => Effect.succeed(true)))).toMatchObject({
          _tag: "AgentsUnavailable",
          reason: { _tag: "BadRow" },
        });
      }),
    ),
);
