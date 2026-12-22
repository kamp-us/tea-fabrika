import { expect, it } from "@effect/vitest";
import { HumanId, Sender, Sheet } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Deferred, Effect, Exit, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { frozen, type Source } from "./FollowLedger.ts";
import { project } from "./FollowSteps.ts";
import { SendDoor } from "./index.ts";
import { delivery, waitFor } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { id as fresh, read } from "./Send.test-support.ts";
import { commands, keyOf } from "./Send.ts";
import { service } from "./ServiceChange.test-support.ts";
import { key } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";
import { stamped } from "./Writers.ts";

const receipt = Effect.fnUntraced(function* (id: number, order: boolean, value: number) {
  const f = yield* service(id, order, ["narrow"], "events");
  const p = yield* f.open();
  const { change, facts, journal } = yield* f.start(p);
  const chain = [
    Sender.cases.command.make({
      actsFor: HumanId.make("member"),
      key: (yield* Sheet.make(Sheet.Label.make("command"))).key,
    }),
  ] as const;
  const { runner } = yield* stamped(Context.make(Ledger, f.ledger), chain);
  const place = f.host.computer.place;
  const { project: scope } = f;
  const to = { name: change.name, id: change.id, room: "etc", computer: place };
  const door = SendDoor.of(() =>
    Result.succeed({
      project: scope,
      computer: place,
      senders: chain,
      gate: { check: () => Result.void },
    }),
  );
  const send = (program: Program.Any, local: string, data: number) =>
    commands(runner, { project: scope, place }, chain, [program], f.root)
      .submit(to, delivery(local), { _tag: "add", data })
      .pipe(Effect.provideService(SendDoor, door));
  const first = f.a.entries.get(change.registration)!.program;
  const next = f.b.entries.get(change.registration)!.program;
  const last = f.revisions.find((e) => e.version === version(id + 3))!;
  const source = Effect.fnUntraced(function* (program: Program.Any, local = "checked") {
    const entries = yield* read(f.ledger, facts);
    const log = yield* read(f.ledger, journal);
    const life = Result.getOrThrow(
      ProcessLedger.registration(frozen(entries, log), change.name, change.id),
    );
    const start = life.effective(life.original!);
    const current = installation(
      [program],
      new Map([...f.a.versions, ...f.revisions.map((e) => [e.program, e.version] as const)]),
    );
    const decision = (yield* read(f.ledger)).find(
      (r) => r.id === keyOf({ issuer: f.root, local: delivery(local) }),
    )!;
    const row = (yield* read(f.ledger, "inbox/" + change.name)).find((r) => r.id === local)!;
    const mail = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
    const point = {
      id: change.id,
      name: change.name,
      start: entries[0]!.position,
      before: Revision.make(0),
      journal: log.at(-1)!.revision,
      facts: entries.at(-1)!.revision,
      inbox: row.revision,
      reads: [],
    };
    return {
      point,
      start,
      label: change.name,
      program: current.executable(start)!,
      facts: entries,
      journal: log,
      inbox: new Map([[decision.id, { row, mail, decision }]]),
    } satisfies Source;
  });
  const show = (s: Source) =>
    project([s], {
      project: scope,
      place,
      readers: readersOf(chain),
      follower: f.root,
      id: delivery("open"),
      name: change.name,
      target: change.id,
      through: delivery("through"),
      sources: [s.point],
      finished: false,
    }).pipe(Effect.map((picture) => picture.steps[0]!));
  expect((yield* send(first, "checked", value))._tag).toBe("accepted");
  yield* waitFor(() => f.events.length === 3);
  const original = yield* source(first);
  expect((yield* p.changeService(change))._tag).toBe("selected");
  const compatible = yield* source(next);
  expect(
    (yield* p.changeService({
      ...change,
      request: key("narrow"),
      from: change.to,
      to: last.version,
    }))._tag,
  ).toBe("selected");
  const narrow = yield* source(last.program);
  return { f, change, original, compatible, narrow, show, source, send };
});

it.effect.prop(
  "U7 a checked delivery stays worked when the selected service narrows its input",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      const value = -(word * 2 + 1);
      const { f, original, compatible, narrow, show, source, send } = yield* receipt(
        id,
        order,
        value,
      );
      const expected = { worked: true, latest: { name: "answered", data: { watch: value } } };
      expect(yield* show(original)).toMatchObject(expected);
      expect(yield* show(compatible)).toMatchObject(expected);
      expect(yield* show(narrow)).toMatchObject(expected);
      expect(yield* send(narrow.program, "late", value)).toMatchObject({
        _tag: "refused",
        reason: "invalid",
      });
      const entered = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      f.hooks.before = Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(resume)),
      );
      expect((yield* send(narrow.program, "busy", 1))._tag).toBe("accepted");
      yield* Deferred.await(entered);
      expect((yield* send(narrow.program, "pending", 2))._tag).toBe("accepted");
      const queued = yield* source(narrow.program, "pending");
      expect((yield* show(queued)).worked).toBe(false);
      yield* Deferred.succeed(resume, undefined);
      yield* waitFor(() => f.events.some((e) => Array.isArray(e) && e[4] === "pending"));
      expect((yield* show(yield* source(narrow.program, "pending"))).worked).toBe(true);
    }),
  depth,
);

it.effect.prop(
  "U7 a historical receipt still requires the original writer, target and checked inbox entry",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      const { original, compatible, narrow, show } = yield* receipt(id, order, -(word * 2 + 1));
      const { row, mail, decision } = Array.from(narrow.inbox.values())[0]!;
      const failed = Effect.fnUntraced(function* (s: Source) {
        const answer = yield* Effect.exit(show(s));
        expect(Exit.isSuccess(answer) && answer.value.worked).toBe(false);
      });
      const input = Schema.Struct({
        record: Schema.Struct({ msg: Schema.TaggedStruct("input", { id: Program.DeliveryId }) }),
      });
      const altered = (build: Schema.Json) =>
        narrow.journal.map((r) =>
          Schema.is(input)(r.body) && r.body.record.msg.id === delivery(row.id)
            ? { ...r, metadata: { ...r.metadata, build } }
            : r,
        );
      for (const build of [
        { registration: original.start.program, version: compatible.start.version! },
        { registration: "/etc/other", version: original.start.version! },
        {},
      ])
        yield* failed({ ...narrow, journal: altered(build) });
      for (const change of [
        { send: { ...mail.send, issuer: fresh() } },
        { send: { ...mail.send, local: delivery("other") } },
        { to: { ...mail.to, id: fresh() } },
        { to: { ...mail.to, room: "elsewhere" } },
        { message: { _tag: "add", data: 1 } },
      ]) {
        const forged = { ...mail, ...change };
        yield* failed({
          ...narrow,
          inbox: new Map([
            [decision.id, { decision, row: { ...row, body: forged }, mail: forged }],
          ]),
        });
      }
      for (const field of ["journalRevision", "inboxRevision"]) {
        const facts = narrow.facts.map((r) =>
          Schema.is(ProcessLedger.Selected)(r.body) && r.body.from === original.start.version
            ? { ...r, body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(r.body), [field]: 0 } }
            : r,
        );
        yield* failed({ ...narrow, facts });
      }
      const body = Schema.decodeUnknownSync(Schema.JsonObject)(decision.body);
      yield* failed({
        ...narrow,
        inbox: new Map([
          [
            decision.id,
            {
              row,
              mail,
              decision: { ...decision, body: { ...body, fingerprint: "0".repeat(64) } },
            },
          ],
        ]),
      });
      yield* failed({
        ...narrow,
        inbox: new Map([[decision.id, { row: { ...row, metadata: {} }, mail, decision }]]),
      });
      expect((yield* show(narrow)).worked).toBe(true);
    }),
  depth,
);
