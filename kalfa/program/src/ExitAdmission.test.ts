import { expect, expectTypeOf, it } from "@effect/vitest";
import { EntryId, Ledger, type LedgerAdmission, type NewEntry } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Layer, Result, Schema } from "effect";

import { ProcessLedger } from "./ledger.ts";
import { goodNames, pick } from "./Process.test-support.ts";
import { names, signals } from "./ProcessLedger.signals.test-support.ts";

const draw = { base: goodNames, signal: pick(["kill", "shutdown"]) };
const depth = { arbitrary: { runs: runsFor({ fast: 6, full: 30 }) } };
const fresh = () => EntryId.make(crypto.randomUUID());
const install = (check: ProcessLedger.MayStop) =>
  Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [ProcessLedger.ExitAdmission]).pipe(
        Layer.provide(ProcessLedger.exitAdmission(check)),
      ),
    ),
  );
const app = { _tag: "app" };
const entry = (body: Schema.Json, signal: Schema.Json = app): NewEntry => ({
  type: "exit",
  body,
  metadata: { signal },
});
const refused = Effect.fnUntraced(function* (ledger: Ledger["Service"], message: NewEntry) {
  const before = yield* ledger.transaction((tx) => tx.head(signals));
  expect(yield* Effect.flip(ledger.append(signals, fresh(), message))).toMatchObject({
    _tag: "AdmissionRefused",
    admission: ProcessLedger.ExitAdmission.key,
  });
  expect(yield* ledger.transaction((tx) => tx.head(signals))).toEqual(before);
});

it.effect.prop(
  "X1 only a well-formed typed exit on the shared stream reaches the app",
  draw,
  ({ base, signal }) =>
    Effect.gen(function* () {
      const { target: process } = names(base);
      const pid = crypto.randomUUID();
      const body = { _tag: "exit", process, pid, signal };
      let calls = 0;
      const ledger = yield* install(() => {
        calls++;
        return Result.void;
      });
      const save = (stream: string, type: string, body: Schema.Json) =>
        ledger.append(stream, fresh(), { type, body });
      yield* save("processes/" + process, "started", {
        _tag: "started",
        process,
        pid,
        place: "a",
        program: "old",
        journal: "j",
      });
      for (const type of [
        "monitor",
        "demonitor",
        "link",
        "unlink",
        "noproc",
        "exit:" + pid,
        "exited",
      ])
        yield* save(signals, type, body);
      for (const stream of [signals + "/other", "signals", "other"])
        yield* save(stream, "exit", body);
      yield* save("inbox/" + process, "exit:" + pid, body);
      yield* save("processes/other", "exited", {
        _tag: "exited",
        pid,
        reason: { _tag: "shutdown" },
      });
      for (const bad of [
        null,
        { ...body, _tag: "link" },
        { ...body, extra: true },
        { ...body, process: "/" },
        { ...body, pid: "?" },
        { ...body, id: "x" },
        { ...body, signal: "killed" },
      ])
        yield* refused(ledger, entry(bad));
      const sender = { _tag: "process", name: process, pid };
      for (const bad of [
        null,
        { ...app, id: pid },
        { ...sender, name: "/" },
        { ...sender, pid: "!" },
        { ...sender, id: "x" },
        { ...sender, extra: 1 },
      ])
        yield* refused(ledger, entry(body, bad));
      yield* refused(ledger, { type: "exit", body });
      expect(calls).toBe(0);
      for (const source of [app, sender, { ...sender, id: crypto.randomUUID() }])
        yield* ledger.append(signals, fresh(), entry(body, source));
      expect(calls).toBe(3);
      expect(ProcessLedger.SIGNALS).toBe(signals);
      expect(Schema.is(ProcessLedger.Exit)(body)).toBe(true);
    }),
  depth,
);

it.effect.prop(
  "X2 only the exact live pid and registration across every page reach mayStop",
  draw,
  ({ base, signal }) =>
    Effect.gen(function* () {
      const { target: process } = names(base);
      const id = crypto.randomUUID();
      const pid = crypto.randomUUID();
      const stream = "processes/" + process;
      const seen: unknown[] = [];
      const ledger = yield* install((incoming, target, tx) => {
        expect(incoming.stream).toBe(signals);
        expect(tx).not.toHaveProperty("append");
        seen.push(target);
        return Result.void;
      });
      const save = (body: Schema.Json & { _tag: string }) =>
        ledger.append(stream, fresh(), { type: body._tag, body });
      const exit = { _tag: "exit", process, pid, signal };
      const exact = { ...exit, id };
      const live = { _tag: "started", process, pid, place: "a", program: "old", journal: "j" };
      const start = (id: string) => ({
        _tag: "starting",
        process,
        id,
        place: "a",
        program: "old",
        room: "r",
        journal: process + "#" + id,
        shutdown: 1,
        request: JSON.stringify(["app", id]),
      });
      const deny = (body: Schema.Json = exact) => refused(ledger, entry(body));
      const allow = (body: Schema.Json) => ledger.append(signals, fresh(), entry(body));
      yield* deny();
      yield* save(live);
      yield* allow(exit);
      yield* deny();
      yield* save({ _tag: "taken_over", pid });
      yield* deny(exit);
      yield* save({ ...live, id });
      yield* deny();
      yield* save({ _tag: "taken_over", pid });
      yield* save(start(id));
      yield* deny();
      const registered = { ...live, id, journal: start(id).journal };
      yield* save(registered);
      yield* deny(exit);
      yield* deny({ ...exact, pid: crypto.randomUUID() });
      yield* deny({ ...exact, id: crypto.randomUUID() });
      yield* allow(exact);
      yield* save({
        _tag: "exited",
        pid,
        reason: { _tag: "defect", class: "failure" },
        down: true,
      });
      yield* deny();
      yield* save({ _tag: "owed", pid });
      yield* deny();
      const next = crypto.randomUUID();
      yield* save({ ...registered, pid: next });
      yield* deny();
      yield* allow({ ...exact, pid: next });
      yield* save({ _tag: "closing", process, id });
      yield* deny({ ...exact, pid: next });
      yield* save({ _tag: "released", process, id });
      yield* deny({ ...exact, pid: next });
      const replacement = crypto.randomUUID();
      yield* save(start(replacement));
      yield* save({ ...live, id: replacement, journal: start(replacement).journal });
      yield* deny();
      yield* allow({ ...exact, id: replacement });
      yield* save({ _tag: "started", pid });
      yield* deny({ ...exact, id: replacement });
      expect(seen).toEqual([
        { ...exit, place: "a" },
        ...[exact, { ...exact, pid: next }, { ...exact, id: replacement }].map((body) => ({
          ...body,
          place: "a",
          room: "r",
        })),
      ]);
    }),
  depth,
);

it("X9 type: mayStop must be present and synchronous", () => {
  expectTypeOf<
    ProcessLedger.ExitAdmission["Service"]
  >().toEqualTypeOf<LedgerAdmission.LedgerAdmission>();
  expectTypeOf(ProcessLedger.exitAdmission).parameters.toEqualTypeOf<[ProcessLedger.MayStop]>();
  expectTypeOf<ProcessLedger.MayStop>().returns.toEqualTypeOf<Result.Result<void, string>>();
});
