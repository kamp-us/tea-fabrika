import { expect, it } from "@effect/vitest";
import type { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { placeOf } from "./ChangePlaces.ts";
import { type World, world } from "./ChangeReads.test-support.ts";
import { repository } from "./Merges.test-support.ts";
import { project } from "./Tracker.test-support.ts";

const local = <A, E>(effect: Effect.Effect<A, E, Effect.Services<typeof world>>) =>
  effect.pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto));

type Job = Effect.Success<ReturnType<World["job"]>>;
type Request = ReturnType<World["ask"]>;
const takes = Effect.fnUntraced(function* (w: World, job: Job) {
  const ticket = yield* w.file();
  expect(yield* w.take(job, yield* w.brief(ticket))).toMatchObject({ _tag: "held" });
  return ticket;
});
type Args = Parameters<typeof placeOf>[2]["args"];
type Row = Parameters<typeof placeOf>[2]["row"];
const place = (w: World, { id, to }: Request, args: Args = {}, row?: Row) =>
  w.ledger
    .transaction((tx) =>
      placeOf(tx, { project, repository }, { args, name: to.name, id: to.id, request: id, row }),
    )
    .pipe(Effect.flatMap(Effect.fromResult));
type Id = typeof Process.Id.Type;
const asks = Effect.fnUntraced(function* (w: World, issuer: Id, job: string) {
  const writer = yield* w.writer("unused", { args: {} });
  const request = w.ask(writer, issuer, job);
  yield* request.accepted;
  return { ...request, start: writer.id.slice(0, 8) };
});

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }));
// Plants (N1): leave out the writer's id; name the branch anew over a claim; take the job at its word; take the ticket that the job holds now;
// take the first ticket it ever held; let what was saved win over what the writer was told; look for a claim only in the app's repository.
it.effect.prop(
  "N1 property: what a writer was told counts first, then what was saved of the request, then its claim, then the last ticket its job took before it asked; a job that held none, or one the sender is no part of, gives no branch",
  {
    told: Arbitrary.schema(
      Schema.Struct({
        repository: Schema.optionalKey(Schema.Literal("told/repository")),
        branch: Schema.optionalKey(Schema.Literal("told-branch")),
      }),
    ),
    saved: Arbitrary.schema(Schema.Boolean),
    // `elsewhere`: the project published another repository when the writer claimed its branch.
    claimed: Arbitrary.schema(Schema.Literals(["none", "here", "elsewhere"])),
    before: Arbitrary.schema(count),
    after: Arbitrary.schema(count),
    from: Arbitrary.schema(Schema.Literals(["owner", "helper", "deep"])),
    job: Arbitrary.schema(Schema.Literals(["its own", "its own", "another", "no process", ""])),
  },
  ({ told, saved, claimed, before, after, from, job }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const own = yield* w.job();
      const other = yield* w.job();
      yield* takes(w, other);
      let ticket: number | undefined;
      for (let n = 0; n < before; n++) ticket = yield* takes(w, own);
      const named = { "its own": own.owner.id, another: other.owner.id }[job as string] ?? job;
      const request = yield* asks(w, own[from].id, named);
      const claimedAt = claimed === "elsewhere" ? "claimed/repository" : repository;
      if (claimed !== "none") yield* request.to.claims("claimed-branch", claimedAt);
      for (let n = 0; n < after; n++) yield* takes(w, own);
      // SAFETY: a saved row has a checked repository and branch.
      const row = saved
        ? ({ repository: "saved/repository", branch: "saved-branch" } as unknown as Row)
        : undefined;
      const made =
        job === "its own" && ticket !== undefined
          ? `fabrikalfa/${ticket}-${request.start}`
          : undefined;
      const wanted = {
        repository: told.repository ?? (saved ? "saved/repository" : claimedAt),
        branch:
          told.branch ?? (saved ? "saved-branch" : claimed === "none" ? made : "claimed-branch"),
      };
      expect(yield* place(w, request, told, row)).toEqual(wanted);
      // A restart of the writer changes nothing.
      yield* request.to.rise;
      expect(yield* place(w, request, told, row)).toEqual(wanted);
    }).pipe(local),
  { arbitrary: { seed: 3833, runs: runsFor({ fast: 60, full: 400 }) } },
);

// Plants (N1): leave out the writer's id; name the branch after the job.
it.effect(
  "N1 scenario: no two writers get one name, of one job or of two jobs of a ticket, and each keeps its own for a later request",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const ticket = yield* w.file();
      const names: (string | undefined)[] = [];
      for (let n = 0; n < 2; n++) {
        const job = yield* w.job();
        yield* w.take(job, yield* w.brief(ticket));
        for (let writer = 0; writer < 2; writer++) {
          const first = yield* asks(w, job.owner.id, job.owner.id);
          const second = w.ask(first.to, job.deep.id, job.owner.id);
          yield* second.accepted;
          const { branch } = yield* place(w, first);
          expect(branch).toBe(`fabrikalfa/${ticket}-${first.start}`);
          expect((yield* place(w, second)).branch).toBe(branch);
          names.push(branch);
        }
        yield* w.endings.ended(job.owner);
        yield* w.endings.closing(job.owner);
        yield* w.endings.released(job.owner);
      }
      expect(new Set(names).size).toBe(4);
    }).pipe(local),
);
