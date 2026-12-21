import { expect, it } from "@effect/vitest";
import { BadRow, EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Clock, DateTime, Effect, Exit, Match, Option, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program, State, Tool } from "./index.ts";
import { entriesOf, memoryLedger, standIn } from "./JournalLedger.test-support.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import { nameOf, policyOf, settle, until, untilEffect } from "./Process.test-support.ts";
import {
  current,
  draw,
  lost,
  mail,
  on,
  place,
  ready,
  recover,
  rows,
} from "./ProcessLedger.recover.test-support.ts";

const depth = check(5);
const plain = Program.make("plain").pipe(Program.inputs(Schema.Int, () => Effect.void));
const number = State.make("number", { schema: Schema.Int, defaultValue: () => 0 });

it.effect.prop(
  "R4 a flow recovers its original children and ends only those in reverse order",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const seen: number[] = [];
      const flow = Program.make("flow", { args: Schema.NumberFromString }).pipe(
        Program.init(({ args }) => number.set(args)),
        Program.inputs(Schema.Int, function* (value, { args }) {
          seen.push((yield* number) + args);
          yield* number.update((i) => i + value);
        }),
      );
      const start = { name, program: flow, role: "flow", room: drawn, args: n } as const;
      const borrowed = nameOf(drawn + "/borrowed");
      const children = [nameOf(drawn + "/z"), nameOf(drawn + "/a")];
      const first = yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(flow, plain);
          const original = ready(yield* p.startChild(start, { id: "flow" }));
          yield* p.startChild({ name: borrowed, program: plain }, { id: "borrow" });
          const caller = { name, pid: original.pid };
          for (const child of [...children, borrowed]) {
            yield* p.startChild({ name: child, program: plain }, { id: child, caller });
          }
          yield* p.send(name, n, { id: "first" });
          yield* until(() => seen.length === 1, "first step");
          yield* settle();
          return original;
        }),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(flow, plain);
          const life = yield* current(p, name);
          expect(life.id).toBe(first.id);
          expect(life.pid).not.toBe(first.pid);
          expect(yield* p.startChild({ ...start, args: n + 1 }, { id: "flow" })).toEqual(first);
          yield* p.send(name, n, { id: "again" });
          yield* until(() => seen.length >= 2, "second step");
          expect(seen).toEqual([2 * n, 3 * n]);
          const history = yield* rows(ledger, name);
          expect(history[0]?.body).toMatchObject({ args: String(n), room: drawn });
          for (const row of history.filter((e) => e.type === "started"))
            expect(row.body).toMatchObject({ journal: name + "#" + first.id });
          yield* p.terminateChild(name, { id: "stop" });
          const released = yield* Effect.forEach([...children, name], (child) =>
            rows(ledger, child).pipe(
              Effect.map((entries) => entries.find((e) => e.type === "released")),
            ),
          );
          expect(
            released
              .toSorted((a, b) => (a?.position ?? 0) - (b?.position ?? 0))
              .map((e) => e?.stream),
          ).toEqual([...children.toReversed(), name].map(ProcessLedger.streamOf));
          yield* current(p, borrowed);
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 unreadable registrations and uncertain opens keep the last claim recoverable",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const program = Program.make("saved", { args: Schema.NumberFromString }).pipe(
        Program.inputs(Schema.Int, () => Effect.void),
      );
      const versions = new Map([[program, drawn]]);
      const open = ProcessLedger.recover({ place, programs: [program], versions });
      const first = ready(
        yield* on(
          ledger,
          Effect.flatMap(open, (p) =>
            p.startChild({ name, program, args: n, version: drawn }, { id: "start" }),
          ),
        ),
      );
      const facts = yield* lost(ledger, name);
      const fail = <A, E, R>(eff: Effect.Effect<A, E, R>, reason = "refused") =>
        Effect.map(Effect.exit(eff), (exit) => expect(Exit.isFailure(exit), reason).toBe(true));
      yield* fail(on(ledger, recover()));
      yield* fail(on(ledger, recover(program)));
      yield* fail(
        on(ledger, ProcessLedger.recover({ place, programs: [program, program], versions })),
      );
      const changed = [
        { args: undefined },
        { args: "bad" },
        { version: drawn + "a" },
        { program: "other" },
        { place: "other" },
        { journal: drawn },
        { process: drawn + "/other" },
        { id: crypto.randomUUID() },
        { parent: { process: "root", pid: "invalid" } },
      ];
      for (const patch of changed) {
        const broken = yield* memoryLedger();
        for (const row of facts) {
          const body =
            row.type === "starting"
              ? {
                  ...Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(row.body),
                  ...patch,
                }
              : row.body;
          yield* broken.append(row.stream, row.id, {
            type: row.type,
            body: Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
              JSON.stringify(body),
            ),
          });
        }
        for (const row of yield* entriesOf(ledger, "journal/" + name + "#" + first.id))
          yield* broken.append(row.stream, row.id, { type: row.type, body: row.body });
        yield* fail(on(broken, open), JSON.stringify(patch));
        yield* lost(broken, name);
      }
      for (const kept of [false, true]) {
        const outage = standIn(ledger, {
          _tag: "Fails",
          kind: "append",
          at: 0,
          kept,
          failure: "Unreachable",
        });
        yield* fail(on(outage.service, open));
        yield* lost(ledger, name);
      }
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* open;
          expect((yield* current(p, name)).id).toBe(first.id);
          yield* p.terminateChild(name, { id: "stop" });
        }),
      );
      expect(
        yield* on(
          ledger,
          Effect.flatMap(recover(), (p) => p.whereis(name)),
        ),
      ).toEqual(Option.none());
    }).pipe(Effect.scoped),
  depth,
);

for (const cut of [
  "claim",
  "down",
  "owed",
  "exhausted",
  "closing",
  "refused",
  "ended",
  "taken_over",
] as const) {
  it.effect.prop(
    "R5 only live or unfinished work resumes after " + cut,
    draw,
    ({ drawn, n }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const program = Program.supervise(plain, { restart: policyOf(1) });
        const child = { name, program, role: "root" } as const;
        const id = String(n);
        const first = ready(
          yield* on(
            ledger,
            Effect.flatMap(recover(program), (p) => p.startChild(child, { id })),
          ),
        );
        const durable = yield* lost(ledger, name);
        const stream = ProcessLedger.streamOf(name);
        const saved = cut === "claim" || cut === "refused" ? yield* memoryLedger() : ledger;
        const append = (type: string, fields: Record<string, Schema.Json>) =>
          saved.append(stream, EntryId.make(type + ":" + first.id), {
            type,
            body: { _tag: type, ...fields },
          });
        const pid = first.pid;
        if (saved !== ledger) {
          const [claim] = durable;
          if (!claim) return yield* Effect.die("missing claim");
          yield* saved.append(stream, claim.id, { type: claim.type, body: claim.body });
          if (cut === "refused")
            yield* append("answered", {
              process: name,
              id: first.id,
              request: JSON.stringify(["app", id]),
              answer: { _tag: "not_started", reason: { _tag: "error", class: "Error" } },
            });
        } else if (cut === "closing") yield* append("closing", { process: name, id: first.id });
        else if (cut === "taken_over") yield* append("taken_over", { pid });
        else {
          yield* append("exited", {
            pid,
            reason: { _tag: "defect", class: "Error" },
            ...(cut === "ended" ? {} : { down: true }),
          });
          if (cut === "owed" || cut === "exhausted")
            yield* append(cut === "owed" ? "owed" : "ended", { pid });
        }
        yield* on(
          saved,
          Effect.gen(function* () {
            const p = yield* recover(program);
            const live = yield* p.whereis(name);
            if (cut === "claim" || cut === "owed") {
              expect(Option.getOrThrow(live).id).toBe(first.id);
              expect(Option.getOrThrow(live).pid).not.toBe(pid);
              expect(ready(yield* p.startChild(child, { id })).id).toBe(first.id);
            } else {
              expect(live).toEqual(Option.none());
              if (cut === "down" || cut === "exhausted") {
                expect(yield* p.startChild(child, { id: "another" })).toEqual({
                  _tag: "already_present",
                  id: first.id,
                });
                yield* p.terminateChild(name, { id: "stop" });
              }
              expect(ready(yield* p.startChild(child, { id: "replace" })).id).not.toBe(first.id);
            }
          }),
        );
      }).pipe(Effect.scoped),
    check(2),
  );
}

for (const supervised of [false, true]) {
  it.effect.prop(
    "R6 the journal resumes the admitted step and only the unread suffix, supervised=" + supervised,
    draw,
    ({ drawn, n }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const seen: number[] = [];
        let pause = true;
        const count = Program.make("count").pipe(
          Program.inputs(Schema.Int, function* (value) {
            seen.push(value + (yield* number));
            if (value < 0) return yield* Effect.fail("refused");
            if (value === 0 && pause) return yield* Effect.never;
            yield* number.update((i) => i + value);
          }),
        );
        const program = supervised ? Program.supervise(count, { restart: policyOf(2) }) : count;
        yield* mail(ledger, name, "old", 999);
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(program);
            yield* p.startChild({ name, program }, { id: "start" });
            for (const value of [n, -1, 0]) yield* p.send(name, value, { id: "message" + value });
            yield* until(() => seen.length >= 3, "admitted");
            yield* ledger.append("elsewhere", EntryId.make("other"), { type: "other", body: n });
            yield* mail(ledger, name, "unread", n + 2);
          }),
        );
        pause = false;
        const from: number[] = [];
        const watched = RemoteLedger.of({
          ...ledger,
          read: (stream, after, options) => {
            if (stream === InboxLedger.streamOf(name)) from.push(after);
            return ledger.read(stream, after, options);
          },
        });
        for (const next of [1, 2])
          yield* on(
            watched,
            Effect.gen(function* () {
              const p = yield* recover(program);
              yield* p.send(name, next, { id: "last" + next });
              yield* until(() => seen.length >= 5 + next, "unread suffix");
              yield* settle();
            }),
          );
        expect(seen).toEqual([n, n - 1, n, n, 2 * n + 2, 2 * n + 3, 2 * n + 5]);
        expect(from[0]).toBe(4);
      }).pipe(Effect.scoped),
    depth,
  );
}

it.effect.prop(
  "R7 retries keep recipient, key and token and admit one matching answer",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const names = [nameOf(drawn), nameOf(drawn + "/other")] as const;
      const attempts: Array<{
        to: string | undefined;
        key: string;
        token: { id: string; tool: string };
        value: number;
      }> = [];
      const jobs = new Set<string>();
      const steps: string[] = [];
      let available = false;
      const tool = (name: string) =>
        Tool.deferred(name, {
          parameters: Schema.Int,
          success: Schema.Int,
          error: Schema.String,
          execute: (value, key, token) =>
            Effect.gen(function* () {
              const to = yield* ProcessLedger.Recipient;
              attempts.push({ to, key, token, value });
              if (available) jobs.add(JSON.stringify([to, key, token.id]));
            }),
        });
      const a = tool("a");
      const b = tool("b");
      const program = Program.make("job").pipe(
        Program.inputs(Schema.Union([Schema.Int, a.answer, b.answer]), function* (message) {
          const step = yield* Program.Step;
          steps.push(step.id);
          if (typeof message === "number") {
            yield* a(message);
            yield* b(message + 1);
          } else {
            yield* number.update(
              (i) =>
                i + Match.valueTags(message.result, { success: (r) => r.value, failure: () => -1 }),
            );
          }
        }),
      );
      const owners = yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          const ids: string[] = [];
          for (const name of names) {
            ids.push(ready(yield* p.startChild({ name, program }, { id: name })).id);
            yield* p.send(name, n, { id: "same" });
            yield* until(() => attempts.length === ids.length * 2, "two requests");
          }
          yield* settle();
          return ids;
        }),
      );
      expect(attempts.map((a) => a.to)).toEqual(owners.flatMap((id) => [id, id]));
      expect(attempts[0]?.key).toBe(attempts[2]?.key);
      expect(jobs.size).toBe(0);
      const missing = Program.make("job").pipe(Program.inputs(Schema.Int, () => Effect.void));
      const result = yield* Effect.exit(on(ledger, recover(missing)));
      expect(Exit.isFailure(result), "a missing tool prevents readiness").toBe(true);
      for (const name of names) yield* lost(ledger, name);
      available = true;
      const [first, second, foreign] = attempts;
      if (!first || !second || !foreign) return yield* Effect.die("missing requests");
      const send = (id: string, token: { id: string; tool: string }, value = n) =>
        mail(ledger, names[0], id, {
          _tag: "tool_answer",
          token,
          result: { _tag: "success", value },
        });
      yield* on(
        ledger,
        Effect.gen(function* () {
          yield* recover(program);
          yield* until(() => attempts.length >= 8, "retried");
          expect(attempts.slice(4)).toEqual(expect.arrayContaining(attempts.slice(0, 4)));
          expect(jobs.size).toBe(4);
          yield* send("foreign", foreign.token);
          yield* send("tool", { ...first.token, tool: "b" });
          yield* send("unknown", { ...first.token, id: crypto.randomUUID() });
          yield* send("accepted", first.token);
          yield* send("duplicate", first.token, n + 1);
          yield* mail(ledger, names[0], "failure", {
            _tag: "tool_answer",
            token: second.token,
            result: { _tag: "failure", error: "busy" },
          });
          yield* until(() => steps.includes("failure"), "two answers");
          yield* settle();
        }),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          yield* recover(program);
          yield* until(() => attempts.length >= 10, "unanswered recipient");
          yield* settle();
        }),
      );
      expect(steps).toEqual(["same", "same", "accepted", "failure"]);
      expect(attempts.slice(8)).toEqual(attempts.slice(2, 4));
      expect(jobs.size).toBe(4);
    }).pipe(Effect.scoped),
  depth,
);

for (const offset of [-1, 0, 1]) {
  it.effect.prop(
    "R8 tied timers keep their own ids across reopen at deadline offset " + offset,
    draw,
    ({ drawn, n }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const timers: string[] = [];
        const fired: Array<{ at: number; id: string }> = [];
        const deadline = (yield* Clock.currentTimeMillis) + n;
        const program = Program.make("clock").pipe(
          Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (message) {
            if (typeof message === "number") {
              timers.push(yield* Process.startTimer(n));
              yield* Process.cancelTimer(yield* Process.startTimer(n));
              timers.push(yield* Process.startTimer(n));
            } else {
              fired.push({ at: DateTime.toEpochMillis(message.at), id: (yield* Program.Step).id });
            }
          }),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(program);
            yield* p.startChild({ name, program }, { id: "clock" });
            yield* p.send(name, n, { id: "set" });
            yield* until(() => timers.length === 2, "timers set");
            yield* settle();
          }),
        );
        yield* TestClock.adjust(n + offset);
        yield* on(
          ledger,
          Effect.gen(function* () {
            yield* recover(program);
            if (offset < 0) {
              yield* settle();
              expect(fired).toEqual([]);
              yield* TestClock.adjust(1);
            }
            yield* until(() => fired.length >= 2, "timers fired");
            yield* settle();
          }),
        );
        yield* on(ledger, Effect.andThen(recover(program), TestClock.adjust(n * 2)));
        expect(fired).toHaveLength(2);
        expect(fired).toEqual(
          expect.arrayContaining(timers.map((ref) => ({ at: deadline, id: "timer:" + ref }))),
        );
      }).pipe(Effect.scoped),
    check(3),
  );
}

it.effect.prop(
  "R3 a replacement cannot take mail checked for the original holder",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const name = nameOf(drawn);
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(plain);
          const child = { name, program: plain, room: drawn };
          const first = ready(yield* p.startChild(child, { id: "first" }));
          const to = { name, id: first.id, room: drawn };
          expect(yield* ProcessLedger.roomOf(ledger, name, to.id)).toBe(drawn);
          yield* p.terminateChild(name, { id: "stop" });
          const second = ready(yield* p.startChild(child, { id: "second" }));
          expect(yield* ProcessLedger.deliver(ledger, to, "stale", n)).toBe(false);
          expect(
            yield* ProcessLedger.deliver(
              ledger,
              { ...to, id: second.id, room: drawn + "other" },
              "other",
              n,
            ),
          ).toBe(false);
          expect(yield* ProcessLedger.deliver(ledger, { ...to, id: second.id }, "new", n)).toBe(
            true,
          );
          expect(
            (yield* entriesOf(ledger, InboxLedger.streamOf(name))).map((row) => row.id),
          ).toEqual(["new"]);
        }),
      );
    }).pipe(Effect.provide(Memory.layer())),
  depth,
);

it.effect.prop(
  "R5 a repaired inbox resumes the same registration and delivers its unread mail once",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const seen: number[] = [];
      const program = Program.make("mail").pipe(
        Program.inputs(Schema.Int, function* (value) {
          seen.push(value);
          yield* number.set(value);
        }),
      );
      const original = ready(
        yield* on(
          ledger,
          Effect.flatMap(recover(program), (p) => p.startChild({ name, program }, { id: "same" })),
        ),
      );
      yield* mail(ledger, name, "todo", n);
      let attempted = false;
      const unreadable = RemoteLedger.of({
        ...ledger,
        read: (stream, after, options) => {
          if (stream !== InboxLedger.streamOf(name)) return ledger.read(stream, after, options);
          attempted = true;
          return Stream.fail(new BadRow({ cause: Redacted.make("unreadable") }));
        },
      });
      yield* on(
        unreadable,
        Effect.gen(function* () {
          yield* recover(program);
          yield* until(() => attempted, "unreadable inbox");
          yield* settle();
        }),
      );
      expect(seen).toEqual([]);
      for (const next of [n + 1, n + 2])
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(program);
            expect(Option.getOrUndefined(yield* p.whereis(name))?.id).toBe(original.id);
            yield* p.send(name, next, { id: "next" + next });
            yield* until(() => seen.includes(next), "mail after repair");
            yield* settle();
          }),
        );
      expect(seen).toEqual([n, n + 1, n + 2]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 a stop before first ready keeps a terminal start receipt across reopens",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const source = yield* memoryLedger();
      const name = nameOf(drawn);
      const child = { name, program: plain };
      const request = { id: "start" + n };
      const first = ready(
        yield* on(
          source,
          Effect.flatMap(recover(plain), (p) => p.startChild(child, request)),
        ),
      );
      const cut = yield* memoryLedger();
      const [claim] = yield* rows(source, name);
      if (!claim) return yield* Effect.die("missing claim");
      yield* cut.append(claim.stream, claim.id, { type: claim.type, body: claim.body });
      yield* cut.append(claim.stream, EntryId.make("closing:" + first.id), {
        type: "closing",
        body: { _tag: "closing", process: name, id: first.id },
      });
      const retry = on(
        cut,
        Effect.flatMap(recover(plain), (p) => p.startChild(child, request)),
      );
      const answer = yield* retry;
      expect(answer._tag).toBe("not_started");
      expect(yield* retry).toEqual(answer);
      expect((yield* rows(cut, name)).map((row) => row.type)).toEqual([
        "starting",
        "closing",
        "answered",
        "released",
      ]);
      const replacement = ready(
        yield* on(
          cut,
          Effect.flatMap(recover(plain), (p) => p.startChild(child, { id: "new" })),
        ),
      );
      expect(replacement.id).not.toBe(first.id);
      expect(yield* retry).toEqual(answer);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 every cut in a nested flow stop preserves the uninterrupted release order",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const source = yield* memoryLedger();
      const root = nameOf(drawn);
      const a = nameOf(drawn + "/a" + n);
      const b = nameOf(drawn + "/b" + n);
      const c = nameOf(a + "/c");
      const history = (ledger: RemoteLedger["Service"]) =>
        Effect.map(
          Effect.forEach([root, a, b, c], (name) => rows(ledger, name)),
          (groups) => groups.flat().toSorted((l, r) => l.position - r.position),
        );
      yield* on(
        source,
        Effect.gen(function* () {
          const p = yield* recover(plain);
          const top = ready(
            yield* p.startChild({ name: root, program: plain, role: "flow" }, { id: "root" }),
          );
          const caller = { name: root, pid: top.pid };
          const parent = ready(
            yield* p.startChild({ name: a, program: plain, role: "flow" }, { id: "a", caller }),
          );
          yield* p.startChild({ name: b, program: plain }, { id: "b", caller });
          yield* p.startChild(
            { name: c, program: plain },
            { id: "c", caller: { name: a, pid: parent.pid } },
          );
          yield* p.terminateChild(root, { id: "stop" });
        }),
      );
      const complete = yield* history(source);
      const released = (events: typeof complete) =>
        events.filter((row) => row.type === "released").map((row) => row.stream);
      const order = released(complete);
      expect(order).toEqual([b, c, a, root].map(ProcessLedger.streamOf));
      for (const stop of complete.slice(complete.findIndex((row) => row.type === "closing"))) {
        const cut = yield* memoryLedger();
        for (const event of complete) {
          yield* cut.append(event.stream, event.id, { type: event.type, body: event.body });
          if (event === stop) break;
        }
        yield* on(cut, recover(plain));
        expect(released(yield* history(cut)), stop.stream + " " + stop.type).toEqual(order);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "N8 property: a finished registration needs no deferred tool on restore",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let showing = false;
      const later = Tool.deferred("later", { parameters: Schema.Int, execute: () => Effect.void });
      const program = Program.make("job").pipe(
        Program.inputs(Schema.Union([Schema.Int, later.answer]), function* () {
          yield* later(n);
          yield* Process.finish;
        }),
        Program.outputs(Schema.Int, function* () {
          showing = true;
          return yield* Effect.never;
        }),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          ready(yield* p.startChild({ name, program }, { id: "first" }));
          yield* p.send(name, n, { id: "final" });
          yield* until(() => showing, "confirmed before exit");
        }),
      );
      yield* lost(ledger, name);
      yield* mail(ledger, name, "later", n + 1);
      const missing = Program.make("job").pipe(
        Program.inputs(Schema.Int, () => Effect.die("extra mail")),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          yield* recover(missing);
          yield* untilEffect(
            rows(ledger, name),
            (facts) => facts.some((f) => f.type === "released"),
            "released",
          );
        }),
      );
      const facts = yield* rows(ledger, name);
      const restored = facts.filter((f) => f.type === "started").at(-1);
      expect(facts.filter((f) => f.type === "exited").map((f) => f.body)).toEqual([
        {
          _tag: "exited",
          pid: Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }))(restored?.body).pid,
          reason: { _tag: "normal" },
        },
      ]);
    }).pipe(Effect.scoped),
  depth,
);
