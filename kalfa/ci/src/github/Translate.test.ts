// R1 and R2, the translation: what GitHub says of a workflow run and its jobs, read as what the host says of a build. The runs and jobs are written as
// GitHub sends them and decoded with the routes' own Schemas, so the laws read what the host reads. Pure, in memory, on every pull request.
import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Option, Predicate, Schema } from "effect";

import { asBuildId, buildText, toJob } from "../BuildHost.test-support.ts";
import type { HostBuild } from "../BuildHost.ts";
import * as Routes from "./Routes.ts";
import {
  cancelCases,
  cancelTexture,
  type Expected,
  type RunCase,
  runTexture,
  tableCases,
  vector,
} from "./Translate.test-support.ts";
import * as Translate from "./Translate.ts";

const decodeRun = Schema.decodeUnknownSync(Routes.Run);

const decodeJobs = Schema.decodeUnknownSync(Schema.Array(Routes.Job));

const decodeNotes = Schema.decodeUnknownSync(Schema.Array(Routes.Annotation));

const build = asBuildId(buildText("translate"));

/** A translation as plain data, to compare with a case's answer. */
const plain = (answer: Option.Option<HostBuild>): Expected =>
  Option.match(answer, {
    onNone: () => ({ kind: "none" }),
    onSome: (each) =>
      Predicate.isTagged(each, "HostEnded")
        ? {
            kind: "HostEnded",
            at: DateTime.formatIso(each.at).replace(".000Z", "Z"),
            jobs: { ...each.jobs },
          }
        : { kind: each._tag, at: DateTime.formatIso(each.at).replace(".000Z", "Z") },
  });

/** What the host does with a case: read each canceled job's notes for the time-limit note, then translate. */
const translate = (each: RunCase): Expected => {
  const jobs = decodeJobs(each.jobs);

  const timedOut = new Set(
    jobs
      .filter(
        (job) =>
          job.conclusion === "cancelled" &&
          Translate.timedOut(decodeNotes(each.annotations[job.id] ?? [])),
      )
      .map((job) => job.id),
  );

  return plain(
    Translate.hostBuild({
      build,
      run: decodeRun(each.run),
      jobs,
      timedOut,
      asked: each.asked.map(toJob),
    }),
  );
};

// R1. Plant: report every job GitHub listed: (e) red; read `skipped` as failed: (e) red; report HostRunning for a queued run: (e) red; date a running run
// by `updated_at` when there is no `run_started_at`: (e2) red; read `created_at` even when `run_started_at` is sent: (e2) a re-run red; date an ending by
// `run_started_at ?? created_at` too: (e) red.
it.effect.prop(
  "R1 the translation: each row of the table answers its HostBuild for every run of (e); only asked jobs are in jobs; skipped is left out; waiting gives HostWaiting at updated_at, other pre-start states answer none; a running run of (e2) answers HostRunning at run_started_at when GitHub sends it, else at created_at, never at updated_at",
  { drawn: runTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      const cases = tableCases(drawn);

      expect(
        cases.map((each) => each.label),
        "(e) every row of the table but cancelled, and (e2) each running run, in every run",
      ).toEqual([
        "in_progress",
        "in_progress, attempt 1, run_started_at sent",
        "in_progress, attempt 1, no run_started_at",
        "in_progress, a re-run, run_started_at sent",
        "in_progress, a re-run, no run_started_at",
        "queued",
        "waiting",
        "requested",
        "pending",
        "completed success",
        "completed failure",
        "completed timed_out",
        "completed startup_failure",
        "completed action_required",
        "completed neutral",
        "completed skipped",
        "completed stale",
      ]);

      for (const each of cases) {
        expect(translate(each), `(e) ${each.label}`).toEqual(each.expected);
      }
    }),
  { arbitrary: { runs: 200 } },
);

// R2. Plant: read any `failure` as an ending, so the freeze case ends failed: (f) red; read every `cancelled` as a cancel: (f) red; read the time-limit
// note in a note that only says the run was canceled: (f) red; leave out a canceled job's own failed step: (f) and the stop-the-run vector red; count a
// failed step after the job's own cancel: (f) red; take the last cancel for the first (`min` to `max`): (f) red; count a failure in the same second as
// the first cancel as before it (`<` to `<=`): (f) red; read a failure as no ending when no canceled job has a time: (f) red.
it.effect.prop(
  "R2 a cancel or an ending: each cancelled run of (f) answers HostEnded exactly when a failure ended before the first cancel (or no canceled job has a time), a canceled job's own step failed before its own cancel, or a job has the time-limit note, the noted job failed; else HostCanceled",
  { drawn: cancelTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      const cases = cancelCases(drawn);

      expect(cases.length, "(f) every ordering of a cancel, in every run").toBe(10);

      for (const each of cases) {
        const answer = translate(each);

        expect(answer.kind, `(f) ${each.label}`).toBe(each.ends ? "HostEnded" : "HostCanceled");
        expect(answer, `(f) ${each.label}, with each asked job's verdict`).toEqual(each.expected);
      }
    }),
  { arbitrary: { runs: 200 } },
);

// R2, the vectors. Plant: as R2 above; and match the time-limit note in any note of a job, so the freeze's "canceled by" note is a time limit: red.
it("R2 vector: a cancel or an ending: three real runs of this repository answer as the rule says: the freeze cancel is a cancel, the run its red job stopped is an ending, and the time limit's job is the one timed out", () => {
  // vector: runs 46215864934, 46217106786 and 46212474889 as GitHub answered (logins and runner paths redacted); no generator makes GitHub's own words.
  const read = (
    name: "run-freeze-cancel" | "run-stop-the-run" | "run-time-limit",
    asked: ReadonlyArray<string>,
  ) => {
    const each = vector(name);
    const jobs = decodeJobs(each.jobs);

    const timedOut = new Set(
      jobs
        .filter(
          (job) =>
            job.conclusion === "cancelled" &&
            Translate.timedOut(decodeNotes(each.annotations[String(job.id)] ?? [])),
        )
        .map((job) => job.id),
    );

    return {
      timedOut,
      answer: plain(
        Translate.hostBuild({
          build,
          run: decodeRun(each.run),
          jobs,
          timedOut,
          asked: asked.map(toJob),
        }),
      ),
    };
  };

  const freeze = read("run-freeze-cancel", ["changes", "next", "typecheck", "select"]);
  expect(
    freeze.answer,
    "a freeze cancel is a cancel, though ci-required ended failure after it",
  ).toEqual({
    kind: "HostCanceled",
    at: "2026-11-29T02:27:50Z",
  });
  expect([...freeze.timedOut], "and no job of it hit a time limit").toEqual([]);

  const stopped = read("run-stop-the-run", [
    "changes",
    "check",
    "select",
    "typecheck",
    "ci-required",
  ]);
  expect(stopped.answer, "the run its red job canceled is an ending, the red job failed").toEqual({
    kind: "HostEnded",
    at: "2026-11-29T02:45:27Z",
    jobs: {
      changes: "passed",
      check: "failed",
      select: "passed",
      typecheck: "failed",
      "ci-required": "failed",
    },
  });
  expect([...stopped.timedOut], "and no job of it hit a time limit").toEqual([]);

  const limited = read("run-time-limit", [
    "changes",
    "check",
    "typecheck",
    "related",
    "ci-required",
  ]);
  expect([...limited.timedOut], "the job past its 17 minutes is the one timed out").toEqual([
    141190897491,
  ]);
  expect(limited.answer, "a run that failed is an ending, a skipped job left out").toEqual({
    kind: "HostEnded",
    at: "2026-11-29T02:23:10Z",
    jobs: { changes: "passed", check: "passed", typecheck: "passed", "ci-required": "failed" },
  });
});
