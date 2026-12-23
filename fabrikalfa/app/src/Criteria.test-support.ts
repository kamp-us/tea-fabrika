import { expect } from "@effect/vitest";
import * as record from "@kalfa/fabrika/tickets/record_evidence";
import { Ledger } from "@kalfa/ledger";
import { Journal, Program } from "@kalfa/program";
import { Effect, Result, Stream } from "effect";

import { unavailable } from "./TicketHistory.ts";
import { help, key, type memory, once, project, request, world } from "./Tracker.test-support.ts";
import { EvidenceSource } from "./Tracker.ts";

type Store = Effect.Success<typeof memory>;
type World = Effect.Success<ReturnType<typeof world>>;
type Evidence = typeof record.record.input.Type.evidence;
export const first = { ticket: 1, criterion: 1, opening: 1 };
export const proof = (target = first, reference = "change", kind = "merge"): Evidence => ({
  ...target,
  version: 1,
  project,
  kind,
  source: "provider",
  reference,
});
export const verified = (evidence: Evidence, words: string) =>
  EvidenceSource.of(() => Result.succeed({ evidence, words }));
export const offline = EvidenceSource.of(() => Result.fail(unavailable()));

export function connectCriteria({ connect }: World, store: Store, origin?: World["origin"]) {
  const api = connect(store, origin);
  const { binding, delivery, live } = api;
  const { host } = store;
  const activateRecord = Effect.fnUntraced(function* (
    id: string,
    args: typeof first,
    evidence: Evidence,
    source: EvidenceSource["Service"],
  ) {
    const send = request(id);
    const service = yield* host
      .bindEvidence({ ...binding(send), _tag: "record_evidence", args, evidence })
      .pipe(Effect.provideService(EvidenceSource, source), Effect.provide(live));
    return { service, input: { ...delivery(send, "record_evidence"), args, evidence } };
  });
  const meet = Effect.fnUntraced(function* (...args: Parameters<typeof activateRecord>) {
    const { service, input } = yield* activateRecord(...args);
    return yield* service.call(input);
  });
  const wake = Effect.fnUntraced(function* (
    id: string,
    args: typeof first & { reason: string },
    operation: "drop_criterion" | "reopen_criterion",
  ) {
    const send = request(id);
    const providers = yield* host
      .bind({ ...binding(send), _tag: operation, args })
      .pipe(Effect.provide(live));
    return { ...providers, input: { args, ...delivery(send, operation) } };
  });
  const drop = Effect.fnUntraced(function* (id: string, target: typeof first, reason = "removed") {
    const { dropping, input } = yield* wake(id, { ...target, reason }, "drop_criterion");
    return yield* dropping.call(input);
  });
  const reopen = Effect.fnUntraced(function* (
    id: string,
    target: typeof first,
    reason = "check again",
  ) {
    const { reopening, input } = yield* wake(id, { ...target, reason }, "reopen_criterion");
    return yield* reopening.call(input);
  });
  const edit = (id: string, change: Parameters<typeof host.editCriterion>[1]) =>
    host.editCriterion(binding(request(id)), change).pipe(Effect.provide(live));
  const brief = Effect.fnUntraced(function* (ticket = 1) {
    const [output] = yield* api.runRead(ticket);
    if (!output?.answer || !("brief" in output.answer)) return yield* Effect.die("expected ticket");
    return output.answer.brief;
  });
  return { ...api, activateRecord, meet, wake, drop, reopen, edit, brief };
}

export const lost = (store: Store) => ({
  ...store,
  ledger: Ledger.of({
    ...store.ledger,
    transaction: (step) =>
      store.ledger.transaction(step).pipe(Effect.andThen(Effect.die("lost reply"))),
  }),
});

export const closes = Effect.fnUntraced(function* <E>(
  open: Effect.Effect<Store, E, import("effect").Scope.Scope>,
) {
  const members = yield* world(false);
  const code = { ...first, ticket: 7 };
  const screen = { ...code, criterion: 2 };
  const next = { ...screen, opening: 2 };
  const merge = proof(code);
  const image = proof(screen, "image", "screenshot");
  const met = { _tag: "met", ...code, version: 1, project, evidence: merge };
  const old = {
    _tag: "closed",
    close: {
      ...screen,
      version: 1,
      project,
      revision: 3,
      criteria: [met, { _tag: "met", ...screen, version: 1, project, evidence: image }],
    },
  };
  const deliver = Effect.fnUntraced(function* (store: Store, source: EvidenceSource["Service"]) {
    const { service, input } = yield* connectCriteria(members, store).activateRecord(
      "R",
      screen,
      image,
      source,
    );
    return yield* Stream.make(
      Program.deliver({ _tag: "record", data: { evidence: image } } as const, input),
    ).pipe(
      Result.getOrThrow(
        Program.bind({ declaration: record.declaration, implementation: record.implementation }),
      )(screen),
      Stream.runCollect,
      Effect.provideService(record.RecordEvidence, service),
      once,
      Effect.provide(Journal.layerMemory),
    );
  });
  const args = { ...help, criteria: ["code", "screen"] };
  const line = (id: number, words: string, opening = 1) => ({
    id,
    words,
    opening,
    version: 1,
    state: "open",
    evidence: [],
  });
  const firstLine = line(1, "code");
  const secondLine = line(2, "screen");
  const landed = { ...firstLine, state: "met", evidence: [merge] };
  const seen = { ...secondLine, state: "met", evidence: [image] };
  const drop = { person: "author", reason: "removed" };
  const dropped = { ...line(2, "screen", 2), state: "dropped", ...drop };
  const add = { _tag: "add", ticket: 7, expected: 5, words: "screen" } as const;
  const filed = { _tag: "filed", ticket: 7, revision: 1 };
  const remaining = {
    _tag: "remaining",
    remaining: { ticket: 7, revision: 2, criteria: [secondLine] },
  };
  const reopened = { _tag: "reopened", ticket: 7, revision: 4, opening: 2 };
  const second = {
    _tag: "closed",
    close: {
      ...next,
      project,
      version: 1,
      revision: 5,
      criteria: [met, { _tag: "dropped", ...next, project, version: 1, ...drop }],
    },
  };
  const added = { _tag: "reopened", ticket: 7, revision: 6, opening: 1 };
  const checkpoints = [
    { id: "file7", answer: filed, status: "triage", criteria: [firstLine, secondLine] },
    { id: "merge", answer: remaining, status: "triage", criteria: [landed, secondLine] },
    { id: "R", answer: old, status: "done", criteria: [landed, seen] },
    { id: "again", answer: reopened, status: "triage", criteria: [landed, line(2, "screen", 2)] },
    { id: "skip", answer: second, status: "done", criteria: [landed, dropped] },
    { id: "more", answer: added, status: "triage", criteria: [landed, dropped, line(3, "screen")] },
  ];
  yield* Effect.scoped(
    Effect.gen(function* () {
      const api = connectCriteria(members, yield* open);
      for (let n = 1; n < 7; n++) yield* api.fileTicket(request("file" + n));
      expect(yield* api.fileTicket(request("file7"), args)).toEqual(filed);
    }),
  );
  // Release the handle after each write. Replay every earlier request before the next write.
  for (const [index, { status, criteria }] of checkpoints.entries()) {
    const revision = index + 1;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const store = yield* open;
        const api = connectCriteria(members, store);
        const rows = yield* api.rows;
        const brief = yield* api.brief(7);
        expect(brief).toEqual({
          ticket: 7,
          revision,
          author: { _tag: "human", id: "author" },
          status,
          criteria,
          title: args.title,
          body: args.body,
          titleVersion: 1,
          bodyVersion: 1,
          links: [],
          assignmentVersion: 1,
        });
        expect(rows.slice(6)).toMatchObject(
          checkpoints.slice(0, revision).map(({ id, answer }, i) => ({
            id: key(request(id)),
            body: {
              ticket: 7,
              revision: i + 1,
              result: answer,
              pending: {
                _tag: i === 0 ? "create" : "update",
                request: key(request(id)),
                ticket: 7,
                revision: i + 1,
              },
            },
          })),
        );
        expect(yield* api.fileTicket(request("file7"), args)).toEqual(filed);
        if (revision >= 2)
          expect(yield* api.meet("merge", code, merge, offline)).toEqual(remaining);
        if (revision >= 3) expect(yield* deliver(store, offline)).toEqual([{ answer: old }]);
        if (revision >= 4) expect(yield* api.reopen("again", screen)).toEqual(reopened);
        if (revision >= 5) expect(yield* api.drop("skip", next)).toEqual(second);
        if (revision >= 6) expect(yield* api.edit("more", add)).toEqual(added);
        expect(yield* api.rows).toEqual(rows);
        expect(yield* api.brief(7)).toEqual(brief);
        if (revision === 1)
          expect(yield* api.meet("merge", code, merge, verified(merge, "code"))).toEqual(remaining);
        if (revision === 2)
          expect(yield* deliver(lost(store), verified(image, "screen"))).toEqual([]);
        if (revision === 3) expect(yield* api.reopen("again", screen)).toEqual(reopened);
        if (revision === 4) {
          expect(yield* api.meet("stale", screen, image, verified(image, "screen"))).toMatchObject({
            _tag: "rejected",
          });
          expect(yield* api.drop("skip", next)).toEqual(second);
        }
        if (revision === 5) expect(yield* api.edit("more", add)).toEqual(added);
      }),
    );
  }
});
