import { expect } from "@effect/vitest";
import * as record from "@kalfa/fabrika/tickets/record_evidence";
import { Ledger } from "@kalfa/ledger";
import { Journal, Program } from "@kalfa/program";
import { Effect, Result, Stream } from "effect";

import { unavailable } from "./TicketHistory.ts";
import { help, type memory, project, request, world } from "./Tracker.test-support.ts";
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
      Effect.provide(Journal.layerMemory),
    );
  });
  yield* Effect.scoped(
    Effect.gen(function* () {
      const store = yield* open;
      const api = connectCriteria(members, store);
      for (let n = 1; n < 7; n++) yield* api.fileTicket(request("file" + n));
      yield* api.fileTicket(request("file7"), { ...help, criteria: ["code", "screen"] });
      expect(yield* api.meet("merge", code, merge, verified(merge, "code"))).toMatchObject({
        _tag: "remaining",
        remaining: { revision: 2, criteria: [{ id: 2 }] },
      });
      expect(yield* deliver(lost(store), verified(image, "screen"))).toEqual([]);
      expect(yield* api.reopen("again", screen)).toEqual({
        _tag: "reopened",
        ticket: 7,
        revision: 4,
        opening: 2,
      });
    }),
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      const store = yield* open;
      const api = connectCriteria(members, store);
      expect(yield* deliver(store, offline)).toEqual([{ answer: old }]);
      expect(yield* api.brief(7)).toMatchObject({
        revision: 4,
        status: "triage",
        criteria: [{ state: "met" }, { opening: 2, state: "open", evidence: [] }],
      });
      expect(yield* api.meet("stale", screen, image, verified(image, "screen"))).toMatchObject({
        _tag: "rejected",
      });
      expect(yield* api.drop("skip", next)).toEqual({
        _tag: "closed",
        close: {
          ...next,
          project,
          version: 1,
          revision: 5,
          criteria: [
            met,
            { _tag: "dropped", ...next, project, version: 1, person: "author", reason: "removed" },
          ],
        },
      });
      expect(yield* deliver(store, offline)).toEqual([{ answer: old }]);
      yield* api.edit("more", { _tag: "add", ticket: 7, expected: 5, words: "screen" });
      expect(yield* api.brief(7)).toMatchObject({
        revision: 6,
        status: "triage",
        criteria: [
          { state: "met" },
          { state: "dropped" },
          { id: 3, version: 1, opening: 1, state: "open" },
        ],
      });
      expect(yield* api.rows).toHaveLength(12);
    }),
  );
});
