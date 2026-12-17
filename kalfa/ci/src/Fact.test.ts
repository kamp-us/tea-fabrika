// A6 and E1: the facts CI keeps as Ledger entries, and the errors it answers with. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { child, Entry, EntryId, EntryName } from "@kalfa/ledger";
import * as Errors from "@kalfa/ledger";
import { Cause, Effect, Redacted, Result, Schema } from "effect";

import { buildFor } from "./Build.ts";
import { buildText, toCommit, toJob } from "./BuildHost.test-support.ts";
import { CiRefused, CiUnavailable, HostError } from "./Errors.ts";
import { Requested } from "./Fact.ts";
import { fromEntry, toEntry } from "./Fact.ts";
import {
  asks,
  askTexture,
  cancelFact,
  requestFact,
  toClass,
  toRequest,
  uncounted,
} from "./Slots.test-support.ts";

const name = Schema.decodeUnknownSync(EntryName);

const decodeId = Schema.decodeUnknownSync(EntryId);

const decodeEntry = Schema.decodeUnknownSync(Entry);

const fields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));

const viaText = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** An entry as the Ledger gives it back: the id and the body CI wrote, as JSON text read again, and the places the Ledger adds. */
const kept = (id: string, type: string, body: Schema.Json) =>
  decodeEntry({
    id,
    stream: "ci/r",
    revision: 1,
    position: 1,
    arrivedAt: 0,
    type,
    body: viaText(JSON.stringify(body)),
    metadata: {},
  });

// A6. Plant: drop the counting check on `Requested`: (ae) red. Plant: key `Canceled` under `child("canceled", build)`: red. Plant: give `Seated` a random id: (i) red; build an id by joining text, so a request id of 255 characters makes no id: (i) red; write the `_tag` into the body; put the type in a
// field of the body and give the entry another type; leave `counts` out of a job: the fact read back is no fact; take a Requested, a Seated or an Ended under another id.
it.effect.prop(
  "A6 facts: fromEntry of toEntry is the fact for every fact, the entry's type is the tag and its body holds no tag, and the ids are the request id, child seated and child ended of the build, which is child build of the request id, short and hashed, and a fact under an id that is not its own is no fact; a Requested whose jobs hold none that counts cannot be made and is no fact",
  { drawn: askTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      for (const ask of asks(drawn)) {
        const build = buildText(ask.id);
        const [requested, seated, ended] = ask.facts;
        const plain = ask.id.length <= 249;

        expect(
          buildFor(decodeId(ask.id)),
          `${ask.label}: the build id is child build of the request id`,
        ).toBe(child(name("build"), decodeId(ask.id)));
        expect(
          buildFor(decodeId(ask.id)),
          `${ask.label}: the build id is plain while it fits, and hashed after`,
        ).toBe(plain ? `build:${ask.id}` : buildFor(decodeId(ask.id)));

        if (!plain) {
          expect(
            buildFor(decodeId(ask.id)),
            `${ask.label}: a hashed build id is the name, ".h:" and 43 characters`,
          ).toMatch(/^build\.h:[A-Za-z0-9_-]{43}$/u);
        }

        const wanted = [
          [requested, ask.id],
          [seated, child(name("seated"), decodeId(build))],
          [ended, child(name("ended"), decodeId(build))],
        ] as const;

        const ids = new Set<string>();

        for (const [fact, id] of wanted) {
          if (fact === undefined) {
            return expect.unreachable(`${ask.label}: the three facts of an ask`);
          }

          const made = toEntry(fact);
          ids.add(made.id);

          expect(made.id, `${ask.label}: the id of ${fact._tag}`).toBe(id);
          expect(made.id.length, `${ask.label}: the id of ${fact._tag} fits`).toBeLessThanOrEqual(
            255,
          );
          expect(made.entry.type, `${ask.label}: the type is the tag`).toBe(fact._tag);
          expect(
            Object.keys(fields(made.entry.body)).toSorted(),
            `${ask.label}: the body holds every field and no tag`,
          ).toEqual(
            Object.keys(fact)
              .filter((key) => key !== "_tag")
              .toSorted(),
          );

          const back = fromEntry(kept(made.id, made.entry.type, made.entry.body));

          expect(
            Result.isSuccess(back) ? back.success : back,
            `${ask.label}: ${fact._tag} read back`,
          ).toEqual(fact);

          // An entry of this type with a field of its body left out is no fact, whatever else it holds.
          const field = Object.keys(fact).find((key) => key !== "_tag");
          const cut = Object.fromEntries(
            Object.entries(fields(made.entry.body)).filter(([key]) => key !== field),
          );

          expect(
            Result.isFailure(fromEntry(kept(made.id, made.entry.type, cut))),
            `${ask.label}: ${fact._tag} without ${field} is refused`,
          ).toBe(true);
        }

        // Each fact is read only under its own id: a request under its request id, a seat and an ending under theirs of the build.
        for (const fact of [requested, seated, ended]) {
          if (fact !== undefined) {
            const made = toEntry(fact);

            expect(
              Result.isFailure(
                fromEntry(
                  kept(
                    child(name("elsewhere"), decodeId(ask.id)),
                    made.entry.type,
                    made.entry.body,
                  ),
                ),
              ),
              `${ask.label}: a ${fact._tag} kept under an id that is not its own is no fact`,
            ).toBe(true);
          }
        }

        expect(ids.size, `${ask.label}: the three ids differ`).toBe(3);

        // (ae): a request whose jobs hold none that counts could never pass or fail: it cannot be made, and kept, it is no fact.
        for (const each of uncounted(drawn)) {
          const jobs = each.jobs.map((job) => ({ name: toJob(job.name), counts: job.counts }));
          const [one, ...more] = jobs;

          if (one === undefined) {
            return expect.unreachable(`${ask.label}: ${each.label} has a job`);
          }

          expect(
            () =>
              Requested.make({
                request: toRequest(ask.id),
                commit: toCommit(drawn.commit),
                class: toClass("a"),
                jobs: [one, ...more],
              }),
            `${ask.label}: ${each.label} cannot be made`,
          ).toThrow();
          expect(
            () => requestFact(ask.id, drawn.commit, "a", each.jobs),
            `${ask.label}: ${each.label} does not decode`,
          ).toThrow();
          expect(
            Result.isFailure(
              fromEntry(
                kept(ask.id, "Requested", {
                  request: ask.id,
                  commit: drawn.commit,
                  class: "a",
                  jobs: jobs.map((job) => ({ name: job.name, counts: job.counts })),
                }),
              ),
            ),
            `${ask.label}: ${each.label}, kept, is no fact`,
          ).toBe(true);
        }

        // A cancel is kept under the ending's own id, so the Ledger keeps at most one ending of either kind for a build.
        const cancel = toEntry(cancelFact(build));

        expect(cancel.id, `${ask.label}: a cancel is kept under child ended of the build`).toBe(
          child(name("ended"), decodeId(build)),
        );
        expect(cancel.entry.type, `${ask.label}: its type is Canceled`).toBe("Canceled");
        expect(Object.keys(fields(cancel.entry.body)).toSorted(), `${ask.label}: its body`).toEqual(
          ["build", "canceler"],
        );

        const canceledBack = fromEntry(kept(cancel.id, cancel.entry.type, cancel.entry.body));

        expect(
          Result.isSuccess(canceledBack) ? canceledBack.success : canceledBack,
          `${ask.label}: Canceled read back`,
        ).toEqual(cancelFact(build));
        expect(
          Result.isFailure(
            fromEntry(
              kept(child(name("canceled"), decodeId(build)), cancel.entry.type, cancel.entry.body),
            ),
          ),
          `${ask.label}: a Canceled under another id is no fact`,
        ).toBe(true);
        expect(
          Result.isFailure(
            fromEntry(kept(cancel.id, cancel.entry.type, { build, canceler: "robot" })),
          ),
          `${ask.label}: a Canceled by a canceler CI does not know is no fact`,
        ).toBe(true);
        expect(
          Result.isFailure(fromEntry(kept(ask.id, "Rejected", {}))),
          `${ask.label}: a type CI does not know is no fact`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 200 } },
);

// E1. Plant: drop `override readonly cause` from `CiUnavailable`; drop it from `CiRefused`; write `cause = undefined`; write the reason's tag as text in its place.
it("E1 scenario: a CiUnavailable and a CiRefused made with each of their reasons have that reason as their cause, and a print of them names it", () => {
  // scenario: one error of each reason, by hand; the reasons are a fixed list, eight in all.
  const hidden = () => Redacted.make("a driver's own text");
  const expected = Schema.decodeUnknownSync(Schema.Int);

  const unavailable = [
    new Errors.Unreachable({ cause: hidden() }),
    new Errors.StorageFailed({ cause: hidden() }),
    new Errors.BadRow({ cause: hidden() }),
    new HostError({}),
    new Errors.RevisionConflict({
      expected: Schema.decodeUnknownSync(Errors.Revision)(expected(3)),
      actual: Schema.decodeUnknownSync(Errors.Revision)(expected(4)),
    }),
  ];

  const refused = [
    new Errors.AdmissionRefused({ admission: "no-fork", reason: "a fork" }),
    new Errors.TooBig({ bytes: 3, limit: 2 }),
    new Errors.IdReused({}),
  ];

  for (const reason of unavailable) {
    const error = new CiUnavailable({ reason });

    expect(error.cause, `${reason._tag}: the cause is the reason`).toBe(reason);
    expect(Cause.pretty(Cause.fail(error)), `${reason._tag}: a print names it`).toContain(
      `[cause]: ${reason._tag}`,
    );
  }

  for (const reason of refused) {
    const error = new CiRefused({ reason });

    expect(error.cause, `${reason._tag}: the cause is the reason`).toBe(reason);
    expect(Cause.pretty(Cause.fail(error)), `${reason._tag}: a print names it`).toContain(
      `[cause]: ${reason._tag}`,
    );
  }
});
