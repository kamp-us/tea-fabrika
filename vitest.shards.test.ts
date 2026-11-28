import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { depth, runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { configDefaults } from "vitest/config";
import { BaseSequencer, createVitest, type TestSpecification } from "vitest/node";
import { E2E_SETUP, room, split } from "./.github/ci/legs.ts";
import { nextFiles, visualFiles } from "./.github/ci/shard-rows.ts";
import { e2eLegs, nextMinutes, vitestLegs } from "./.github/ci/workflow-lint.ts";
import { projects } from "./vitest.config.ts";
import {
  assign,
  full,
  inLaneStep,
  measured,
  median,
  restLoads,
  rowsAt,
  Shards,
  wall,
  WORKERS,
} from "./vitest.shards.ts";

/** A file's row in `rows`, or undefined when the table has none, as `Shards` reads it. */
const rowIn = (rows: Readonly<Record<string, number>>, path: string): number | undefined =>
  Object.hasOwn(rows, path) ? rows[path] : undefined;

/** A file's merge-line row, or undefined when the table has none. */
const rowOf = (path: string): number | undefined => rowIn(measured, path);

/** `Shards` over `rows` in place of the rows of this run's depth, so a law can name the depth it is about. */
const shardsOver = (rows: Readonly<Record<string, number>>) =>
  class extends Shards {
    override readonly rows = rows;
  };

/** What a file with no row counts as in `assign` by default: the median of every row. */
const noRow = median(Object.values(measured));

/** A row from its samples: the median of three, or the larger of the one or two in hand. */
const row = (samples: readonly number[]): number =>
  samples.length === 3 ? samples.toSorted((a, b) => a - b)[1]! : Math.max(...samples);

it("vector: L5 known next timings are the median of three runs, or the larger of those in hand", () => {
  // Today's CI. The seven heaviest next/ files by row, all integration files, with their samples
  // in run order A, B, C: attempt 1 of run 43544589151 (push to main), 43551626086 (merge queue
  // group) and 43556494864 (push to main). RunnerAdmission has one sample: only run C held it.
  // RepositoriesGit.test.ts left the seven when the rows were refreshed after PR 1278: its 379.3 s
  // came from real git, and on memory git its two parts take 28.0 and 31.9 s (nextSamples).
  // The complete observations and job IDs are in integrationSamples and nextSamples below.
  // L5. Plants, each run once on a copy of the table filled from these samples, and restored: drop
  // the StartChild row (red here and in the all-rows vector); set chaos.laws to 1.0 (red in the
  // all-rows vector).
  for (const [path, samples] of [
    ["next/packages/libfabrika/src/node/Watchers.integration.test.ts", [217.6]],
    ["next/packages/libfabrika/src/node/StartChild.integration.test.ts", [262.9]],
    ["next/packages/libfabrika/src/node/RunnerAdmission.integration.test.ts", [258.9]],
    ["next/apps/fabrika/src/start-child.laws.integration.test.ts", [175.9, 108.2, 190.2]],
    ["next/apps/fabrika/src/door.integration.test.ts", [177.7, 117.3, 174.9]],
    ["next/packages/libfabrika/src/node/ProgramMailRuntime.integration.test.ts", [266.1, 169.1, 168.8]],
    ["next/apps/fabrika/src/instance-wire.integration.test.ts", [145.4, 151.9, 155.0]],
  ] as const) {
    expect(integrationSamples[path], path).toEqual(samples);
    expect.soft(measured[path], path).toBe(row(samples));
  }
});

it("scenario: L6 the five measured heaviest next files occupy the five vitest machines with bounded loads", async () => {
  // Today's CI: the real table, the real file set and the workflow's own count of vitest machines,
  // since the law is about today's split. The integration samples and QuotaRunner's two fast
  // samples below name these five heaviest rows. The sixth heaviest shares a machine with the fifth.
  // Keep these names independent of the table so an accidentally tiny row cannot hide the file.
  // Plants, each run once on a copy of the table filled from integrationSamples, and restored: set the
  // Watchers row to 1.0, so it lands beside another of the five (red); add a leg "6" to the
  // workflow's next matrix, so the count no longer matches the five names (red).
  const heaviest = [
    "next/packages/libfabrika/src/node/QuotaRunner.test.ts",
    "next/packages/libfabrika/src/node/Watchers.integration.test.ts",
    "next/packages/libfabrika/src/node/StartChild.integration.test.ts",
    "next/packages/libfabrika/src/node/RunnerAdmission.integration.test.ts",
    "next/packages/libfabrika/src/node/StartChildBoundary.integration.test.ts",
  ];
  const machines = vitestLegs(readFileSync(join(import.meta.dirname, ".github/workflows/check.yaml"), "utf8")).length;
  expect(machines).toBe(heaviest.length);
  const files = (await nextFiles(import.meta.dirname)).map((path) => ({ path, seconds: rowOf(path) }));
  const placed = assign(files, machines);
  expect(new Set(heaviest.map((path) => placed[files.findIndex((file) => file.path === path)]))).toHaveLength(machines);
  const loads = Array.from({ length: machines }, (_, machine) =>
    files.reduce((sum, file, index) => sum + (placed[index] === machine ? (file.seconds ?? noRow) : 0), 0),
  );
  const mean = loads.reduce((sum, load) => sum + load, 0) / machines;
  expect(Math.max(...loads)).toBeLessThanOrEqual(mean + Math.max(...files.map((file) => file.seconds ?? noRow)));
});

// Today's CI, next/'s `next` project, the tests on the in-memory layers that the merge line runs
// (0536). Each file's samples in run order A, B, C, attempt 1 of each, all after PR 1278:
//   A: run 43656757141, a pull request run of PR 1202 at acb7ecc1a.
//   B: run 43657195723, a pull request run of PR 1281 at 3ff5ba1d6.
//   C: run 43657535864, a merge queue group of PR 1202 at bb299109b.
// A sample is the sum of the file's test times as the verbose reporter printed them in that
// run's job log, to one decimal. The job ids are kept because GitHub drops job logs after 90 days.
// The original 157 files have three samples. A 158th, ArchiveCryptoFailure.test.ts, was deleted after
// these runs (ticket 996), and its samples went with it; so did build.test.ts, whose law became the lint
// rule fabrika/one-page-runtime, exam/node-kinds.test.ts, whose law became lint:node-kinds, and
// exam/effect-checks.test.ts, which moved to oxlint-plugins/ (0591). Three files took over 60 s in these runs and were split
// after them, every law moved unchanged: runner-contract.test.ts, readers.laws.test.ts and
// RepositoriesGit.test.ts. Each part's sample is the sum of its own tests' times in the same log.
// This fixed snapshot copies the observations, never the measured table's computed weights.
const nextSamples = {
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/door-spans.test.ts": [11.5, 10.1, 12.6],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/apps/fabrika/src/error-cause.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/exam/agent-may.test.ts": [4.0, 3.1, 3.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/exam/agents.test.ts": [10.1, 9.5, 12.8],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/exam/alchemy-lifecycle.test.ts": [10.9, 10.9, 10.9],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/apps/fabrika/src/exam/commits.test.ts": [0.8, 0.7, 0.8],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  // Measured at its old path, next/apps/fabrika/src/exam/compiler.test.ts; 0591 moved it.
  "next/packages/libfabrika/src/node/build/compiler.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/apps/fabrika/src/exam/ratchet.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/exam/runner-contract-replay.test.ts": [40.5, 30.9, 42.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/exam/runner-contract.test.ts": [43.3, 33.6, 46.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/grant-readers.laws.test.ts": [1.3, 1.2, 1.5],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/apps/fabrika/src/instance-watch.laws.test.ts": [0.4, 0.4, 0.4],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/apps/fabrika/src/runtime.decode.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  // Measured as next/apps/fabrika/src/settings-generated.integration.test.ts; 0591 left it plain.
  "next/apps/fabrika/src/settings-generated.test.ts": [4.8, 4.0, 5.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/apps/fabrika/src/settings.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/Id.cause.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/Id.test.ts": [4.1, 3.8, 3.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/Id.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/Testing.test.ts": [0.0, 0.0, 0.1],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/access/Access.test.ts": [2.2, 1.6, 2.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/access/Access.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/access/AccessMachine.laws.test.ts": [2.5, 2.0, 2.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/access/ClientManager.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/access/Passkey.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/access/Text.test.ts": [0.1, 0.0, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/ci/Ci.test.ts": [0.2, 0.2, 0.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/client/Start.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/client/WindowMachine.laws.test.ts": [18.8, 14.0, 21.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/client/WindowStart.laws.test.ts": [14.8, 12.6, 13.8],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/ObjectService.test.ts": [1.2, 1.0, 1.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/SettingsInput.test.ts": [1.3, 1.0, 1.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/SettingsRecorded.test.ts": [2.8, 2.5, 3.1],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/SettingsRuntime.test.ts": [0.2, 0.3, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/SettingsStarts.test.ts": [27.0, 21.4, 28.7],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/Watchers.test.ts": [0.4, 0.4, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/alarm.laws.test.ts": [1.0, 0.8, 1.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/connection.test.ts": [24.5, 17.3, 25.4],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/entry-flows.laws.test.ts": [38.8, 31.3, 35.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/error-cause.test.ts": [0.6, 0.5, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/fetch.test.ts": [7.0, 6.8, 7.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/index.test.ts": [0.3, 0.3, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/mail.test.ts": [0.5, 0.4, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/p14.test.ts": [0.8, 0.7, 0.9],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/platform.test.ts": [0.7, 0.6, 0.8],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/reach.laws.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/readers.laws.test.ts": [20.3, 19.2, 21.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/cloudflare/runner-reply.laws.test.ts": [12.6, 8.6, 13.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/cloudflare/tail.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/codehost/CodeHost.test.ts": [0.4, 0.3, 0.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/desktop/BrainLife.laws.test.ts": [8.0, 6.3, 6.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/desktop/BrainService.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/desktop/BrainServiceManaged.laws.test.ts": [3.4, 2.9, 3.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/desktop/Menu.laws.test.ts": [1.6, 1.4, 1.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/desktop/Menu.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/gateway/Gateway.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/gateway/TaskAccess.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/gateway/internal/rateLimit.test.ts": [0.2, 0.1, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/gateway/internal/waiting.test.ts": [2.9, 2.3, 2.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/tasks/Task.test.ts": [9.2, 7.2, 9.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/tasks/Tasks.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/tasks/internal/task.test.ts": [31.6, 23.7, 37.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/ledger/Ledger.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/ledger/LedgerCallSpans.test.ts": [0.6, 0.4, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/ledger/LedgerStreams.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/ledger/LedgerTransaction.test.ts": [0.4, 0.3, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/ledger/LedgerTurnReads.test.ts": [1.5, 1.6, 2.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/ledger/TraceId.test.ts": [0.8, 0.6, 0.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/Chaos.laws.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/ErrorCause.test.ts": [4.0, 3.4, 4.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/ErrorCause.types.test.ts": [0.0, 0.0, 0.0],
  // Fast runs 44076978833/44078183666, attempt 1, jobs 134017776388/134021830466.
  "next/packages/libfabrika/src/node/QuotaRunner.test.ts": [224.1, 346.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/node/dev/DevLife.laws.test.ts": [0.1, 0.2, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/dev/error-cause.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/node/launchd/LaunchdStatus.laws.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/launchd/ProcessGroups.laws.test.ts": [0.1, 0.0, 0.1],
  // The repository files below took their `.integration.` names after these runs (ticket 1073, 0584).
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/node/repositories/Git.integration.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/repositories/OpenRepository.composed.integration.test.ts": [16.2, 13.0, 18.4],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/node/repositories/RepositoriesGit.identity.integration.test.ts": [43.6, 25.6, 31.9],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/node/repositories/RepositoriesGit.integration.test.ts": [34.6, 16.4, 28.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/repositories/Sources.integration.test.ts": [20.4, 23.2, 27.9],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/node/settings/Command.test.ts": [0.8, 0.6, 0.9],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/packs/ProgramName.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/packs/internal/open.test.ts": [14.3, 9.4, 13.8],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/processes/ExitReason.test.ts": [0.3, 0.3, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/processes/Mailbox.test.ts": [3.9, 3.5, 3.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/processes/MailboxHistory.test.ts": [0.5, 0.4, 0.5],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/processes/ProcessIdGenerator.test.ts": [1.0, 0.8, 0.9],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/processes/internal/processTable.laws.test.ts": [2.8, 1.9, 3.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/processes/internal/programMail.test.ts": [0.1, 0.1, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/repositories/Repositories.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/Audit.test.ts": [1.8, 1.6, 2.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/BrainLife.laws.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/Built.test.ts": [1.4, 1.3, 1.7],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Chaos.laws.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Client.laws.test.ts": [0.7, 0.5, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/EffectFunctions.test.ts": [12.9, 9.7, 14.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/Entry.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/ErrorCause.test.ts": [0.4, 0.3, 0.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Execution.test.ts": [1.3, 1.1, 1.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Gateway.laws.test.ts": [1.5, 1.2, 1.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/IsolateUsage.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/Patch.test.ts": [0.6, 0.5, 0.8],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Program.test.ts": [1.2, 0.9, 1.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/runtime/Program.types.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/RunnerRecovery.laws.test.ts": [2.2, 1.7, 2.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/Runtime.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/State.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/internal/exitReason.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/internal/reply.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/internal/supervisor.laws.test.ts": [1.6, 1.1, 1.7],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/runtime/internal/watchers.test.ts": [35.4, 27.7, 39.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/schedules/ScheduledJob.test.ts": [0.5, 0.4, 0.4],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/Codec.test.ts": [0.1, 0.1, 0.1],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/DesktopBrain.test.ts": [0.3, 0.3, 0.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/DesktopLink.test.ts": [0.3, 0.2, 0.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/Files.test.ts": [0.4, 0.3, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/JsonSchema.test.ts": [0.4, 0.3, 0.5],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/Print.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/Reference.test.ts": [0.4, 0.4, 0.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/Setting.test.ts": [0.3, 0.2, 0.4],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/settings/Snapshot.test.ts": [1.6, 1.2, 1.7],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/Sources.test.ts": [0.1, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/Start.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "kalfa/config/src/Toml.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/settings/TomlEdit.test.ts": [6.4, 5.6, 5.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "kalfa/config/src/TomlParser.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/telemetry/ErrorCause.test.ts": [0.2, 0.1, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/telemetry/P12Readers.laws.test.ts": [0.3, 0.2, 0.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/telemetry/Trace.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/telemetry/internal/sink.test.ts": [0.5, 0.4, 0.5],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/telemetry/internal/sums.test.ts": [1.2, 1.2, 1.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/transport/Answer.test.ts": [0.2, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/transport/Connection.test.ts": [1.9, 1.4, 1.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/transport/ErrorCause.test.ts": [0.3, 0.2, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/transport/Handshake.laws.test.ts": [0.8, 0.8, 0.8],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/transport/Hello.test.ts": [0.7, 0.6, 0.8],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/transport/Link.laws.test.ts": [0.2, 0.2, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/transport/Sshsig.test.ts": [0.9, 0.7, 1.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/packages/libfabrika/src/transport/SshsigWebauthn.test.ts": [0.5, 0.5, 0.5],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/transport/internal/binaryCryptoFailure.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/packages/libfabrika/src/transport/internal/connection.test.ts": [2.3, 2.1, 3.5],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/programs/chaos/src/program.laws.test.ts": [2.1, 1.8, 1.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/checklist/src/client.laws.test.ts": [0.2, 0.2, 0.3],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/checklist/src/program.laws.test.ts": [0.2, 0.3, 0.3],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/programs/checklist/src/tile.laws.test.ts": [0.2, 0.2, 0.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/checklist/src/window.laws.test.ts": [1.0, 0.8, 1.1],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/checklist/src/window.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/programs/counter/src/program.laws.test.ts": [0.2, 0.3, 0.2],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/counter/src/window.types.test.ts": [0.0, 0.0, 0.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/inbox/src/program.laws.test.ts": [0.2, 0.1, 0.2],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/programs/pipeline/src/Change.test.ts": [0.6, 0.4, 0.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/pipeline/src/Merger.laws.test.ts": [4.3, 3.0, 4.6],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/pipeline/src/Queue.laws.test.ts": [11.9, 9.8, 14.0],
  // A job 132637025443, B job 132638385672, C job 132639432685.
  "next/programs/pipeline/src/Settings.test.ts": [0.4, 0.3, 0.4],
  // A job 132637025465, B job 132638385663, C job 132639432580.
  "next/programs/pipeline/src/handlers.test.ts": [0.1, 0.1, 0.1],
} as const;

// Today's CI, next/'s `next-integration` project, the tests on a real resource that the 3-hour
// schedule runs (0536). Each file's samples in run order A, B, C, attempt 1 of each, from before
// 0536, when one project ran them all:
//   A: run 43544589151, a push to main at 1e712b328.
//   B: run 43551626086, a merge queue group at 1d3061a5c.
//   C: run 43556494864, a push to main at 48460bdaa.
// A sample is the sum of the file's test times as the verbose reporter printed them in that
// run's job log, to one decimal. The job ids are kept because GitHub drops job logs after 90 days.
// Of the 116 files, 109 have three samples, 1 has two and 6 have one: a file a run did not hold
// has no sample from it. Two more, chaos-revoke and stored under e2e/, take their rows from
// e2eSamples below; the six others with no samples have no row, and count the median.
// This fixed snapshot copies the observations, never the measured table's computed weights.
const integrationSamples = {
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/apps/fabrika/src/brain-life.integration.test.ts": [26.5, 25.5, 44.2],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/build-command.integration.test.ts": [2.2, 1.3, 2.3],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/apps/fabrika/src/build.integration.test.ts": [38.9, 41.6, 162.5],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/apps/fabrika/src/chaos.laws.integration.test.ts": [69.0, 80.8, 79.9],
  // C job 132330501025.
  "next/apps/fabrika/src/checklist-instance.laws.integration.test.ts": [98.0],
  // A job 132292933169, B job 132315559486, C job 132330500993.
  "next/apps/fabrika/src/checklist-runner.laws.integration.test.ts": [20.7, 18.5, 22.7],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/door-recovery.integration.test.ts": [23.2, 14.8, 20.9],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/door.integration.test.ts": [177.7, 117.3, 174.9],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/apps/fabrika/src/exam/bytes.integration.test.ts": [6.0, 6.4, 7.0],
  // Plain since ticket 1073: it reads repo files and runs Rolldown in memory (0584).
  // A job 132292933270, B job 132315559508, C job 132330501025.
  "next/apps/fabrika/src/exam/client-manager-contract.test.ts": [13.9, 10.6, 15.9],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/apps/fabrika/src/exam/commits-git-chain.integration.test.ts": [77.1, 47.4, 61.7],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/apps/fabrika/src/exam/commits-git-person.integration.test.ts": [49.8, 41.9, 77.7],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/apps/fabrika/src/exam/commits-git-signatures.integration.test.ts": [70.1, 43.1, 63.8],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/apps/fabrika/src/exam/commits-git-steps.integration.test.ts": [73.4, 72.7, 101.1],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/apps/fabrika/src/exam/deps.integration.test.ts": [6.5, 4.1, 4.1],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/apps/fabrika/src/exam/edges.integration.test.ts": [2.8, 2.9, 4.2],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/apps/fabrika/src/exam/laws-scan.integration.test.ts": [0.0, 0.0, 0.0],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/exam/twin.integration.test.ts": [24.0, 16.0, 20.9],
  // A job 132292933169, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/file-services.laws.integration.test.ts": [4.0, 4.4, 19.0],
  // A job 132292933221, B job 132315559497, C job 132330500983.
  "next/apps/fabrika/src/inbox-runner.laws.integration.test.ts": [7.3, 4.2, 9.2],
  // C job 132330501001.
  "next/apps/fabrika/src/input-recording.integration.test.ts": [39.4],
  // A job 132292933192, B job 132315559467, C job 132330501025.
  "next/apps/fabrika/src/instance-one-file.integration.test.ts": [25.7, 20.9, 34.9],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/apps/fabrika/src/instance-records.integration.test.ts": [53.7, 42.1, 63.9],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/apps/fabrika/src/instance-wire.integration.test.ts": [145.4, 151.9, 155.0],
  // C job 132330501014.
  "next/apps/fabrika/src/tasks-wire.integration.test.ts": [3.7],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/apps/fabrika/src/local-instance.integration.test.ts": [2.6, 1.3, 1.5],
  // A job 132292933169, B job 132315559486, C job 132330500983.
  "next/apps/fabrika/src/port.integration.test.ts": [0.0, 0.0, 0.0],
  // A job 132292933326, B job 132315559534, C job 132330501001.
  "next/apps/fabrika/src/record.laws.integration.test.ts": [2.9, 1.9, 2.8],
  // A job 132292933221, B job 132315559497, C job 132330501025.
  "next/apps/fabrika/src/repository-open.integration.test.ts": [19.3, 15.0, 27.2],
  // A job 132292933169, B job 132315559508, C job 132330501001.
  "next/apps/fabrika/src/runtime-recovery.laws.integration.test.ts": [91.5, 96.7, 137.9],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/apps/fabrika/src/runtime.laws.integration.test.ts": [38.2, 48.4, 87.3],
  // A job 132292933270, B job 132315559508, C job 132330501014.
  "next/apps/fabrika/src/scheduled-job-alarm.integration.test.ts": [6.7, 6.8, 5.2],
  // A job 132292933326, B job 132315559534, C job 132330501001.
  "next/apps/fabrika/src/settings-start.integration.test.ts": [12.6, 11.4, 23.0],
  // A job 132292933221, B job 132315559497, C job 132330501025.
  "next/apps/fabrika/src/sibling.laws.integration.test.ts": [11.3, 7.4, 13.0],
  // A job 132292933192, B job 132315559467, C job 132330500993.
  "next/apps/fabrika/src/start-child.laws.integration.test.ts": [175.9, 108.2, 190.2],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/apps/fabrika/src/worker-mail.integration.test.ts": [30.6, 20.7, 42.8],
  // A job 132292933270, B job 132315559508, C job 132330501014.
  "next/apps/fabrika/src/worker-supervision.integration.test.ts": [22.2, 19.8, 27.1],
  // A job 132292933169, B job 132315559486, C job 132330500983.
  "next/apps/fabrika/src/worker-usage.integration.test.ts": [1.1, 1.1, 1.8],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/access/AccessSpans.integration.test.ts": [3.4, 5.2, 3.8],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/access/Authorization.integration.test.ts": [16.0, 16.4, 30.9],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/access/ClientManager.integration.test.ts": [25.9, 16.8, 12.1],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/cloudflare/supervision.laws.integration.test.ts": [29.3, 14.8, 27.0],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/gateway/GatewayRevocation.integration.test.ts": [10.3, 10.4, 10.2],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/ledger/Ledger.integration.test.ts": [3.2, 2.9, 4.6],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/ledger/LedgerSpans.integration.test.ts": [2.4, 2.3, 1.3],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/ledger/Log.integration.test.ts": [1.5, 1.4, 1.8],
  // A job 132292933270, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/ledger/Rings.integration.test.ts": [0.3, 0.1, 0.1],
  // A job 132292933326, B job 132315559508, C job 132330501025.
  "next/packages/libfabrika/src/node/Children.integration.test.ts": [81.9, 84.4, 111.2],
  // A job 132292933270, B job 132315559497, C job 132330500983.
  "next/packages/libfabrika/src/node/ExitReason.integration.test.ts": [37.4, 23.5, 41.9],
  // A job 132292933169, B job 132315559467, C job 132330501001.
  "next/packages/libfabrika/src/node/IsolateUsage.integration.test.ts": [54.5, 84.0, 62.4],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/node/Nemesis.laws.integration.test.ts": [7.6, 7.3, 10.9],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/node/ProgramMail.integration.test.ts": [31.7, 34.0, 37.8],
  // A job 132292933219, B job 132315559488, C job 132330501023.
  "next/packages/libfabrika/src/node/ProgramMailRuntime.integration.test.ts": [266.1, 169.1, 168.8],
  // A job 132292933326, B job 132315559508, C job 132330501025.
  "next/packages/libfabrika/src/node/RecordPart.integration.test.ts": [0.8, 1.1, 1.2],
  // A job 132292933221, B job 132315559486, C job 132330500993.
  "next/packages/libfabrika/src/node/RecordPartResources.integration.test.ts": [1.6, 0.9, 1.0],
  // A job 132292933192, B job 132315559534, C job 132330501014.
  "next/packages/libfabrika/src/node/RecoveryJournal.integration.test.ts": [63.8, 52.6, 42.3],
  // A job 132292933270, B job 132315559497, C job 132330500983.
  "next/packages/libfabrika/src/node/Replies.integration.test.ts": [84.4, 47.5, 70.8],
  // C job 132330501001.
  "next/packages/libfabrika/src/node/RunnerAdmission.integration.test.ts": [258.9],
  // Run 43728081584 attempt 1, job 132854293834: PR 1252 split StartChild in three files.
  "next/packages/libfabrika/src/node/StartChild.integration.test.ts": [262.9],
  // Job 132854293834.
  "next/packages/libfabrika/src/node/StartChildBoundary.integration.test.ts": [215.0],
  // Job 132854293830.
  "next/packages/libfabrika/src/node/StartChildExit.integration.test.ts": [95.0],
  // Run 43728081584 attempt 1, job 132854293826, after PR 1252 cut W3's fill.
  "next/packages/libfabrika/src/node/Watchers.integration.test.ts": [217.6],
  // A job 132292933192, B job 132315559467, C job 132330500983. Sampled at access/, before PR 1189
  // moved the file to node/access/.
  "next/packages/libfabrika/src/node/access/SessionManager.integration.test.ts": [8.0, 9.6, 14.7],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/node/build/build-assets.integration.test.ts": [37.0, 34.1, 41.9],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/node/build/build-one-file.integration.test.ts": [41.0, 44.8, 77.0],
  // A job 132292933221, B job 132315559486, C job 132330501014.
  "next/packages/libfabrika/src/node/build/css.integration.test.ts": [11.9, 13.3, 9.8],
  // Plain since ticket 1073: it gives FileSystem generated failures, a stand-in (0584).
  // A job 132292933192, B job 132315559534, C job 132330500983.
  "next/packages/libfabrika/src/node/build/error-cause.test.ts": [0.4, 0.3, 0.3],
  // A job 132292933169, B job 132315559467, C job 132330501025.
  "next/packages/libfabrika/src/node/dev/dev-control.laws.integration.test.ts": [8.8, 10.4, 9.3],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/packages/libfabrika/src/node/dev/dev-errors.laws.integration.test.ts": [2.0, 0.9, 1.0],
  // A job 132292933169, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/node/dev/dev-recording.laws.integration.test.ts": [0.0, 0.1, 0.0],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/packages/libfabrika/src/node/dev/dev-secrets.laws.integration.test.ts": [4.3, 2.4, 3.5],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/node/dev/dev.laws.integration.test.ts": [2.0, 2.1, 2.2],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/node/dev/local-dev.integration.test.ts": [3.8, 2.2, 5.6],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/node/dev/supervision-spans.integration.test.ts": [3.0, 3.2, 4.1],
  // C job 132330501014.
  "next/packages/libfabrika/src/node/gateway/Tasks.integration.test.ts": [147.5],
  // A job 132292933221, B job 132315559486, C job 132330500983.
  "next/packages/libfabrika/src/node/gateway/RateLimit.integration.test.ts": [5.8, 3.0, 6.2],
  // Run 43728081584 attempt 1, job 132854293834: the file PR 1252 split off JobsLedger.
  "next/packages/libfabrika/src/node/tasks/TasksDiscovery.integration.test.ts": [30.8],
  // A job 132292933192, B job 132315559534, C job 132330501001.
  "next/packages/libfabrika/src/node/tasks/TasksLedger.integration.test.ts": [39.2, 35.4, 99.9],
  // B job 132315559497, C job 132330501025.
  "next/packages/libfabrika/src/node/launchd/BrainControlLaunchd.laws.integration.test.ts": [30.5, 35.6],
  // C job 132330500983.
  "next/packages/libfabrika/src/node/ledger/LedgerStreams.integration.test.ts": [73.3],
  // A job 132292933326, B job 132315559497, C job 132330500993.
  "next/packages/libfabrika/src/node/repositories/RepositoryTrust.integration.test.ts": [15.4, 11.1, 18.6],
  // A job 132292933192, B job 132315559508, C job 132330500983.
  "next/packages/libfabrika/src/node/runtime/RunnerInit.integration.test.ts": [4.5, 3.4, 3.6],
  // A job 132292933169, B job 132315559534, C job 132330501025.
  "next/packages/libfabrika/src/node/settings/Load.integration.test.ts": [0.8, 1.2, 1.8],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/presence/Connections.integration.test.ts": [0.7, 0.7, 0.7],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/processes/ProcessLifecycle.integration.test.ts": [5.7, 4.6, 5.3],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/processes/ProcessManager.integration.test.ts": [0.8, 0.7, 1.0],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/processes/ProcessMonitors.integration.test.ts": [8.8, 7.6, 10.8],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/processes/ProcessSpans.integration.test.ts": [2.0, 1.3, 1.5],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/packages/libfabrika/src/processes/ProcessStreams.integration.test.ts": [2.9, 1.8, 2.4],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/processes/ProcessTextCaps.integration.test.ts": [2.3, 2.4, 4.3],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/packages/libfabrika/src/processes/ProcessWindow.integration.test.ts": [0.6, 0.4, 0.5],
  // A job 132292933270, B job 132315559508, C job 132330501001.
  "next/packages/libfabrika/src/runtime/ProcessStore.integration.test.ts": [2.4, 1.9, 2.3],
  // A job 132292933326, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/runtime/RecoveryGaps.integration.test.ts": [5.6, 4.9, 7.8],
  // A job 132292933270, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/runtime/RecoveryStore.integration.test.ts": [0.3, 0.3, 0.3],
  // A job 132292933326, B job 132315559534, C job 132330500993.
  "next/packages/libfabrika/src/runtime/Runner.integration.test.ts": [123.8, 116.9, 151.9],
  // A job 132292933326, B job 132315559497, C job 132330500983.
  "next/packages/libfabrika/src/runtime/RunnerOptions.integration.test.ts": [0.0, 0.0, 0.0],
  // A job 132292933221, B job 132315559497, C job 132330501014.
  "next/packages/libfabrika/src/runtime/RunnerSupervision.integration.test.ts": [77.0, 45.9, 62.5],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/runtime/internal/recovery.integration.test.ts": [1.1, 1.2, 1.9],
  // A job 132292933270, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/telemetry/Records.integration.test.ts": [5.2, 3.2, 6.1],
  // A job 132292933192, B job 132315559486, C job 132330500983.
  "next/packages/libfabrika/src/telemetry/Sink.integration.test.ts": [10.7, 13.1, 19.1],
  // A job 132292933169, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/telemetry/internal/measurements.integration.test.ts": [10.5, 10.7, 6.3],
  // A job 132292933192, B job 132315559467, C job 132330500983.
  "next/packages/libfabrika/src/transport/Sshsig.integration.test.ts": [1.0, 0.5, 0.6],
  // A job 132292933221, B job 132315559486, C job 132330501025.
  "next/packages/libfabrika/src/transport/SshsigWebauthn.integration.test.ts": [0.6, 0.3, 0.6],
  // A job 132292933221, B job 132315559508, C job 132330501001.
  "next/programs/counter/src/runner.laws.integration.test.ts": [6.8, 5.1, 4.8],
  // A job 132292933270, B job 132315559534, C job 132330500993.
  "next/programs/pipeline/src/node/queue.laws.integration.test.ts": [148.4, 125.7, 119.0],
  // A job 132292933169, B job 132315559497, C job 132330501014.
  "next/programs/pipeline/src/node/runner.laws.integration.test.ts": [22.7, 21.8, 10.8],
} as const;

// T967, today's CI, next/'s end-to-end files. Each file's samples in run order A, B, C, attempt 1
// of each, all `next (e2e)` jobs from after PR 1104, when that one leg ran each file in its own
// Vitest:
//   A: run 43601966383, a push to main at 5bec9eca5, job 132468657925.
//   B: run 43601964962, a push to main at ba96004e4, job 132468687674.
//   C: run 43605298688, a green pull request run, job 132478645693.
// A sample is Vitest's printed `Duration` for that file's own run, to one decimal: the runner wrote
// no JSON report then. The job ids are kept because GitHub drops job logs after 90 days. The rows
// from before PR 1104 (runs 43597657318, 43594434801 and 43590628228) were 15 to 45% faster for
// first-window and resources.laws, with e2e after vitest on leg 1; they are not used.
// This fixed snapshot copies the observations, never the measured table's computed weights.
// 0536 renamed the files, the samples stay theirs: six are visual and run on the end-to-end legs;
// chaos-revoke and stored drive no browser, so they are integration files on the vitest legs now.
const E2E = "next/apps/fabrika/e2e";

const e2eSamples = {
  jobs: { A: 132468657925, B: 132468687674, C: 132478645693 },
  files: {
    [`${E2E}/chaos-revoke.integration.test.ts`]: [46.5, 50.0, 46.7],
    [`${E2E}/electron-launchd.visual.test.ts`]: [1.5, 1.1, 1.5],
    [`${E2E}/first-window.visual.test.ts`]: [222.2, 206.3, 225.4],
    [`${E2E}/instance.visual.test.ts`]: [23.7, 22.4, 23.9],
    [`${E2E}/one-file.visual.test.ts`]: [14.3, 14.7, 14.6],
    [`${E2E}/resources.laws.visual.test.ts`]: [366.6, 348.9, 373.3],
    [`${E2E}/stored.integration.test.ts`]: [1.2, 1.1, 1.3],
    "next/packages/tuval/src/browser/key.laws.visual.test.ts": [7.1, 5.8, 7.5],
  },
  // What a leg costs beside its files: the job's time minus the end-to-end step's, in A, B and C.
  overhead: [76.5, 69.8, 70.2],
} as const;

it("vector: L5 all 268 next rows, vitest and end-to-end, are the median of three samples, or the larger of one or two", () => {
  // The medians of runs 43656757141, 43657195723 and 43657535864 for the `next` project's files,
  // of 43544589151, 43551626086 and 43556494864 for the integration files, and of 43601966383,
  // 43601964962 and 43605298688 for the end-to-end files, from the samples above.
  // Preserve exact file-set coverage as well as the weights, including measured zeroes: a row
  // with no samples here, or samples with no row, fails too.
  // T967 (E5) widens it to the end-to-end rows. Plants, each run once with the 8 rows filled from
  // e2eSamples, and restored: drop the resources.laws row (red, here and in E5); set first-window to
  // 1.0 (red, here and in E5). Ticket 997, plants, each run once on vitest.shards.ts and restored:
  // RepositoriesGit.test.ts's row back at 379.3 (red); drop the entry-flows.laws row (red).
  const expected = Object.fromEntries(
    [...Object.entries(nextSamples), ...Object.entries(integrationSamples), ...Object.entries(e2eSamples.files)].map(
      ([path, samples]) => [path, row(samples)],
    ),
  );
  expect(
    Object.fromEntries(
      Object.entries(measured).filter(([path]) => path.startsWith("next/") || path.startsWith("kalfa/")),
    ),
  ).toEqual(expected);
});

it("vector: E5 each end-to-end row is the median of its three samples", () => {
  // T967, today's CI: the 8 end-to-end rows, from e2eSamples' runs A, B and C above.
  expect(Object.values(e2eSamples.jobs)).toHaveLength(3);

  for (const [path, samples] of Object.entries(e2eSamples.files)) {
    expect(samples, path).toHaveLength(3);
    expect.soft(rowOf(path), path).toBe(row(samples));
  }
});

// T342, today's sharding. Covers assign and the measured table. Plants: drop a file,
// restore equal-count assignment, or discard measured script times.
// T342: all three plants failed their laws. Equal-count placement initially survived
// the final load bound; checking the least measured load at each placement caught it.
it("L8: generated sharding assigns once to the least load including starts, independent of input order", () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.record({ path: fc.string({ minLength: 1 }), seconds: fc.integer({ min: 0, max: 500 }) }), {
        selector: (f) => f.path,
        minLength: 1,
        maxLength: 40,
      }),
      fc.integer({ min: 1, max: 12 }),
      fc.array(fc.integer({ min: 0, max: 2000 }), { maxLength: 12 }),
      (files, count, start) => {
        const machines = assign(files, count, start);
        expect(machines).toHaveLength(files.length);
        const running = Array.from({ length: count }, (_, i) => start[i] ?? 0);

        for (const { file, index } of files
          .map((file, index) => ({ file, index }))
          .toSorted(
            (a, b) =>
              b.file.seconds - a.file.seconds || (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0),
          )) {
          const machine = machines[index]!;
          expect(running[machine]).toBe(Math.min(...running));
          expect(machine).toBe(running.indexOf(Math.min(...running)));
          running[machine] = running[machine]! + file.seconds;
        }

        expect(machines.every((m) => m >= 0 && m < count && Number.isInteger(m))).toBe(true);
        const first = Object.fromEntries(files.map((f, i) => [f.path, machines[i]]));
        const reversed = files.toReversed();
        expect(Object.fromEntries(reversed.map((f, i) => [f.path, assign(reversed, count, start)[i]]))).toEqual(first);
        expect(assign(files, count, [])).toEqual(assign(files, count));
        const empty = assign(files, count);
        const legacy = Array.from({ length: count }, () => 0);

        for (const file of files.toSorted(
          (a, b) => b.seconds - a.seconds || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
        )) {
          const least = legacy.indexOf(Math.min(...legacy));
          expect(empty[files.indexOf(file)]).toBe(least);
          legacy[least] = legacy[least]! + file.seconds;
        }

        const load = Array.from({ length: count }, (_, m) =>
          files.reduce((sum, f, i) => sum + (empty[i] === m ? f.seconds : 0), 0),
        );
        expect(Math.max(...load) - Math.min(...load)).toBeLessThanOrEqual(Math.max(...files.map((f) => f.seconds)));
      },
    ),
    { seed: 119120, numRuns: 100 },
  );
});

it("vector: real CI medians include the previously unweighted scripts", () => {
  // Fixed medians from runs 42579837468, 42573088027 and 42571265116, rounded to one decimal.
  // T554 refresh: plancheck.test.ts is the median of runs 42803733957, 42807559589 and 42801440878.
  expect(measured[".agents/skills/plan/scripts/plancheck.test.ts"]).toBe(106.2);
  expect(measured["apps/fabrika/src/bundles.test.ts"]).toBe(3.7);
  expect(measured["packages/pipeline/src/laws/standard.test.ts"]).toBe(3.5);
});

it("vector: the four build files carry their refreshed main-run times", () => {
  // T502, next/ (A9, A10), refreshed by T890. Samples and jobs are recorded in integrationSamples.
  // Attempt 1 of runs 43544589151, 43551626086 and 43556494864; each row is the median of its three.
  // Plant: drop these rows, so all four count the median row and the heavy build files can stack on one machine.
  for (const path of [
    "next/apps/fabrika/src/build.integration.test.ts",
    "next/apps/fabrika/src/exam/bytes.integration.test.ts",
    "next/packages/libfabrika/src/node/build/build-assets.integration.test.ts",
    "next/packages/libfabrika/src/node/build/build-one-file.integration.test.ts",
  ] as const) {
    expect.soft(measured[path], path).toBe(row(integrationSamples[path]));
  }
});

it("vector: lead test medians match the three green main CI runs", () => {
  // T375 Amendment 1: fixed CI medians from 42631962689, 42631256491 and 42630840277.
  // Plant: discard these rows, leaving the scripts to count as 1 s.
  for (const [path, seconds] of [
    // T554 refresh: median of 10 runs, PR 757's check run 42874119130, attempts 5 to 14.
    [".agents/skills/lead/scripts/box.test.ts", 348.7],
    [".agents/skills/step-commit/scripts/stepcommit.test.ts", 18.2],
    [".agents/skills/lead/scripts/redact.test.ts", 7.2],
    [".agents/skills/lead/scripts/gc.test.ts", 0.1],
  ] as const) {
    expect.soft(measured[path], path).toBe(seconds);
  }
});

// How the check's test machines split the test files: each gets about the same seconds, not the
// same count of files.

/** Twelve lane files of about two minutes each, and 300 files of a second. Made up. */
const HEAVY = Array.from({ length: 12 }, (_, i) => ({ path: `lane.${i}.test.ts`, seconds: 115 + i }));
const LIGHT = Array.from({ length: 300 }, (_, i) => ({ path: `small.${i}.test.ts`, seconds: 1 }));

const ROOT = dirname(fileURLToPath(import.meta.url));
const LANES = "packages/pipeline/src/stages/pipeline";

/** How many files each of `count` machines got. */
const perMachine = (machines: readonly number[], count: number) =>
  Array.from({ length: count }, (_, m) => machines.filter((at) => at === m).length);

/** Each path's machine. */
const byPath = (files: readonly { path: string }[], machines: readonly number[]) =>
  Object.fromEntries(files.map((f, i) => [f.path, machines[i]]));

describe("assign", () => {
  it("puts two of twelve heavy files on each of six machines, among 300 light ones", () => {
    const machines = assign([...HEAVY, ...LIGHT], 6);
    expect(machines).toHaveLength(312);
    expect(perMachine(machines.slice(0, 12), 6)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(machines.every((m) => m >= 0 && m < 6)).toBe(true);
  });

  it("gives each machine at most one file when there are fewer files than machines", () => {
    const machines = assign(HEAVY.slice(0, 3), 6);
    expect(machines).toHaveLength(3);
    expect(Math.max(...perMachine(machines, 6))).toBe(1);
  });

  it("gives each path the same machine, in whatever order the files come", () => {
    const files = [...HEAVY, ...LIGHT];
    const first = byPath(files, assign(files, 6));
    const reversed = files.toReversed();
    const interleaved = [...files.filter((_, i) => i % 2 === 1), ...files.filter((_, i) => i % 2 === 0)];
    expect(byPath(reversed, assign(reversed, 6))).toEqual(first);
    expect(byPath(interleaved, assign(interleaved, 6))).toEqual(first);
  });

  it("places the heaviest file first, and two as heavy by their paths", () => {
    // Each goes to the machine with the least so far; of empty machines, the first.
    const files = [
      { path: "b.test.ts", seconds: 10 },
      { path: "a.test.ts", seconds: 10 },
      { path: "c.test.ts", seconds: 30 },
    ];
    expect(assign(files, 3)).toEqual([2, 1, 0]);
  });

  it("gives files of equal seconds their machines by path alone, whatever their order", () => {
    const files = ["d", "b", "e", "a", "c"].map((name) => ({ path: `${name}.test.ts`, seconds: 5 }));
    const want = { "a.test.ts": 0, "b.test.ts": 1, "c.test.ts": 2, "d.test.ts": 3, "e.test.ts": 4 };
    expect(byPath(files, assign(files, 5))).toEqual(want);
    const sorted = files.toSorted((x, y) => (x.path < y.path ? -1 : 1));
    expect(byPath(sorted, assign(sorted, 5))).toEqual(want);
    expect(byPath(sorted.toReversed(), assign(sorted.toReversed(), 5))).toEqual(want);
  });
});

// T890, today's CI. A file with no row is placed, not refused: after every measured file, in
// path order, on the machine with the least seconds so far (ties: the first), counting the median
// row, so several new files spread over the machines.
// Plants, each run once on vitest.shards.ts and restored: a file with no row adds 0 s (red: the new
// files pile onto one machine); place files with no row first (red in L14); give Shards
// `measured[path] ?? 0` (red in the Shards scenario); take the upper middle, or 0 s of nothing
// (red in L16); count the table's median in place of `unmeasured` (red in L14).

// Files with and without a row. fast-check supplies them; no domain schema describes test paths.
const rowFiles = fc.uniqueArray(
  fc.record({
    path: fc.string({ minLength: 1 }),
    seconds: fc.option(fc.integer({ min: 0, max: 500 }), { nil: undefined }),
  }),
  { selector: (f) => f.path, minLength: 1, maxLength: 40 },
);

/** Two tied measured files, a 0 s row and two files with no row. Made up. */
const tied = [
  { path: "new2.test.ts", seconds: undefined },
  { path: "new.test.ts", seconds: undefined },
  { path: "zero.test.ts", seconds: 0 },
  { path: "b.test.ts", seconds: 5 },
  { path: "a.test.ts", seconds: 5 },
];

describe("median", () => {
  it("L16: the median is an input of middle rank, the lower middle of an even count, 1 s of nothing, in any order", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.integer({ min: 0, max: 6000 }).map((tenths) => tenths / 10),
          { maxLength: 50 },
        ),
        fc.array(fc.nat(), { maxLength: 50 }),
        (seconds, order) => {
          const middle = median(seconds);

          if (seconds.length === 0) {
            expect(middle).toBe(1);
            return;
          }

          const rank = Math.floor((seconds.length - 1) / 2);
          expect(seconds).toContain(middle);
          expect(seconds.filter((value) => value < middle).length).toBeLessThanOrEqual(rank);
          expect(seconds.filter((value) => value <= middle).length).toBeGreaterThanOrEqual(rank + 1);
          const shuffled = seconds
            .map((value, i) => ({ value, key: order[i] ?? 0 }))
            .toSorted((x, y) => x.key - y.key)
            .map(({ value }) => value);
          expect(median(shuffled)).toBe(middle);
        },
      ),
      {
        seed: 119120,
        numRuns: 100,
        examples: [
          [[], []],
          [
            [4, 1, 3, 2],
            [3, 0, 2, 1],
          ],
        ],
      },
    );
  });

  it("L17: a file with no row counts the median of every row by default", () => {
    fc.assert(
      fc.property(rowFiles, fc.integer({ min: 1, max: 12 }), (files, count) => {
        expect(assign(files, count)).toEqual(assign(files, count, [], median(Object.values(measured))));
      }),
      { seed: 119120, numRuns: 100 },
    );
  });
});

describe("assign, for a file with no row", () => {
  it("L14: files with no row move no measured file, and each goes to the least load counting the median", () => {
    fc.assert(
      fc.property(
        rowFiles,
        fc.integer({ min: 1, max: 12 }),
        fc.array(fc.integer({ min: 0, max: 2000 }), { maxLength: 12 }),
        fc.integer({ min: 0, max: 50 }),
        (files, count, start, unmeasured) => {
          const machines = assign(files, count, start, unmeasured);
          const known = files.filter((file) => file.seconds !== undefined);
          const alone = assign(known, count, start, unmeasured);
          expect(known.map((file) => machines[files.indexOf(file)])).toEqual(alone);
          const load = Array.from({ length: count }, (_, m) =>
            known.reduce((sum, file, i) => sum + (alone[i] === m ? file.seconds! : 0), start[m] ?? 0),
          );

          for (const file of files
            .filter((file) => file.seconds === undefined)
            .toSorted((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))) {
            const least = load.indexOf(Math.min(...load));
            expect(machines[files.indexOf(file)]).toBe(least);
            load[least] = load[least]! + unmeasured;
          }
        },
      ),
      {
        seed: 119120,
        numRuns: 100,
        examples: [
          // Made up, median 2. a 10 -> 0, b 6 -> 1, c 5 -> 2 (10, 6, 5); m.new -> 2 (7); z.new -> 1.
          [
            [
              { path: "z.new.test.ts", seconds: undefined },
              { path: "a.test.ts", seconds: 10 },
              { path: "m.new.test.ts", seconds: undefined },
              { path: "c.test.ts", seconds: 5 },
              { path: "b.test.ts", seconds: 6 },
            ],
            3,
            [],
            2,
          ],
          // Made up, median 3: a tie goes to the first machine, a 0 s row is measured, new files
          // spread. a 5 -> 0, b 5 -> 1, zero -> 0; new -> 0 (8); new2 -> 1 (8).
          [tied, 2, [], 3],
          // The same with machine 0 starting at 8: a and b -> 1, zero -> 0, new -> 0, new2 -> 1.
          [tied, 2, [8], 3],
        ],
      },
    );
  });

  it("L15: new files with no row spread evenly over machines that start level", () => {
    // Nine new files, as one pull request can add, never pile onto one machine.
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 0, max: 2000 }),
        fc.double({ min: 0.1, max: 600, noNaN: true }),
        (files, count, level, unmeasured) => {
          const fresh = Array.from({ length: files }, (_, i) => ({ path: `next/new.${i}.test.ts` }));
          const per = perMachine(
            assign(
              fresh,
              count,
              Array.from({ length: count }, () => level),
              unmeasured,
            ),
            count,
          );
          expect(Math.max(...per) - Math.min(...per)).toBeLessThanOrEqual(1);
        },
      ),
      { seed: 119120, numRuns: 100 },
    );
  });

  it("scenario: Shards spreads two new next/ files with no row over two machines", async () => {
    // Today's CI. Access.types and compiler have rows of 0.0 s, so both stay on shard 1/2 with the
    // machines tied at 0. The first new file counts the median and goes to shard 1/2, which leaves
    // shard 2/2 the least for the second. The rows are the merge line's, so the sequencer is built
    // over them: the config's own is over the full-depth rows when the schedule runs this test.
    const paths = [
      "next/packages/libfabrika/src/access/Access.types.test.ts",
      "next/packages/libfabrika/src/node/build/compiler.test.ts",
      "next/apps/toy/src/a.new.test.ts",
      "next/apps/toy/src/b.new.test.ts",
    ];
    expect(paths.map(rowOf)).toEqual([0, 0, undefined, undefined]);
    expect(noRow).toBeGreaterThan(0);
    const kept: string[][] = [];

    for (const index of [1, 2]) {
      const vitest = await createVitest("test", { root: ROOT, watch: false, shard: `${index}/2` });

      try {
        const Sequencer = shardsOver(measured);
        const mine = await new Sequencer(vitest).shard(paths.map((path) => ({ moduleId: join(ROOT, path) })) as never);
        kept.push(mine.map((spec) => relative(ROOT, spec.moduleId)));
      } finally {
        await vitest.close();
      }
    }

    expect(kept).toEqual([paths.slice(0, 3), [paths[3]]]);
  });
});

describe("measured", () => {
  it("names only files that are in the repo, so a renamed file cannot quietly keep a row", () => {
    const keys = Object.keys(measured);
    expect(keys.length).toBeGreaterThan(0);
    const isFile = (path: string) => statSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile() === true;
    expect(keys.filter((path) => !isFile(path))).toEqual([]);
  });
});

// Today's CI, every test leg at full depth (`FABRIKA_TEST_DEPTH: full` in check.yaml and scheduled.yaml),
// so the rows of `full` come from these three runs, attempt 1 of each:
//   A: run 44201566907, a pull request check run: related legs 1 to 6 and the next e2e legs 1 and 2.
//   B: run 44155250216, a scheduled full run on main: tests 1 to 5, tooling 1 and 2, e2e 1 and 2.
//   C: run 44077224612, a scheduled full run on main, the same legs.
//   D: run 46124683233, scheduled.yaml on main at ed8f6af (a push), all five next legs green.
//   E: run 45991514997, scheduled.yaml on main at 4ea3051 (a push), all five green.
//   F: run 46169525856, scheduled.yaml on main at d195c81 (a push), legs 2 to 5 green, leg 1 red: a
//      file that passed on leg 1 still gives its sample.
// A sample is the file's seconds in its leg's time table ("Slowest test files", the ten slowest per
// leg), as the leg's job log printed it: `(endTime - startTime) / 1000` of Vitest's report to one
// decimal, which the shard-times law holds equal to what `shard-times` reads. A file missing from a
// run was not among its leg's ten slowest there. Each sample is `[leg, seconds]`, the leg as the
// run named it; `jobs` maps each run's leg to its job id, because GitHub drops job logs after 90
// days. Related leg 7 of run A, the second tooling leg, has no log in hand. This fixed snapshot
// copies the observations, never the table's computed weights. The two Toml settings files are in no
// sample: their rows are not this table's to move. exam/no-promises.integration.test.ts's samples went
// when 0591 moved its laws to oxlint-plugins/, with its full row.
// T1337 added runs D, E and F: 41 files of the `next` project that had no full row and took 5 s or more
// (36 of them under kalfa/), and QuotaRunner.test.ts, whose row of 524 s was more than 60 s from its
// new median, so its samples of B and C went with the row they gave. A sample of D, E and F is the
// per-file line of the default reporter, `✓ next <path> (<n> tests) <ms>ms`, as ms over 1000 to one
// decimal: the same number the leg's time table prints for a file in its ten slowest (job
// 140918939943 shows MemoryRepository as 426840ms and 426.8). The legs' `results-next-N` reports
// expire 7 days after a run, so the job logs are the source. The samples are generated from those
// logs by a script kept out of the repo, never typed. 4 files the size step listed are in none of
// the three runs and keep the fallback.
type Run = "A" | "B" | "C" | "D" | "E" | "F";
const RUNS: readonly Run[] = ["A", "B", "C", "D", "E", "F"];

const fullSamples: {
  readonly jobs: Readonly<Record<Run, Readonly<Record<string, number>>>>;
  readonly files: Readonly<Record<string, Readonly<Partial<Record<Run, readonly [leg: string, seconds: number]>>>>>;
} = {
  jobs: {
    A: {
      "next-e2e-1": 134457005735,
      "next-e2e-2": 134457005823,
      "related-2": 134457805269,
      "related-1": 134457805892,
      "related-6": 134457806165,
      "related-3": 134457806262,
      "related-4": 134457806381,
      "related-5": 134457806493,
    },
    B: {
      "tests-5": 134294246588,
      "tests-1": 134294246880,
      "tests-tooling-1": 134294247039,
      "tests-e2e-1": 134294247172,
      "tests-3": 134294247213,
      "tests-tooling-2": 134294247223,
      "tests-e2e-2": 134294247344,
      "tests-4": 134294247556,
      "tests-2": 134294247591,
    },
    C: {
      "tests-2": 134018347798,
      "tests-tooling-1": 134018348044,
      "tests-tooling-2": 134018348148,
      "tests-e2e-2": 134018348222,
      "tests-1": 134018348242,
      "tests-5": 134018348309,
      "tests-4": 134018348366,
      "tests-e2e-1": 134018348402,
      "tests-3": 134018348507,
    },
    D: {
      "tests-1": 140918939943,
      "tests-2": 140916607434,
      "tests-3": 140916607387,
      "tests-4": 140919274621,
      "tests-5": 140916607401,
    },
    E: {
      "tests-1": 140484863774,
      "tests-2": 140480579831,
      "tests-3": 140480579745,
      "tests-4": 140486255406,
      "tests-5": 140480579787,
    },
    F: {
      "tests-1": 141060112266,
      "tests-2": 141057333155,
      "tests-3": 141057333230,
      "tests-4": 141060174066,
      "tests-5": 141057333175,
    },
  },
  files: {
    ".agents/skills/lead/scripts/box.test.ts": {
      A: ["related-6", 358.9],
      B: ["tests-tooling-1", 416.4],
      C: ["tests-tooling-1", 297.2],
    },
    ".agents/skills/lead/scripts/boxrm.guards.test.ts": {
      A: ["related-6", 167.0],
      B: ["tests-tooling-1", 200.1],
      C: ["tests-tooling-1", 128.4],
    },
    ".agents/skills/lead/scripts/boxrm.storage.test.ts": {
      B: ["tests-tooling-2", 200.1],
      C: ["tests-tooling-2", 204.8],
    },
    ".agents/skills/lead/scripts/boxrm.test.ts": {
      A: ["related-6", 171.6],
      B: ["tests-tooling-1", 206.0],
      C: ["tests-tooling-1", 134.1],
    },
    ".agents/skills/lead/scripts/land.test.ts": { B: ["tests-tooling-2", 45.2], C: ["tests-tooling-2", 43.7] },
    ".agents/skills/lead/scripts/leakgrep.patches.test.ts": {
      A: ["related-6", 166.1],
      B: ["tests-tooling-1", 190.4],
      C: ["tests-tooling-1", 162.9],
    },
    ".agents/skills/lead/scripts/leakgrep.test.ts": { C: ["tests-tooling-1", 29.4] },
    ".agents/skills/lead/scripts/loosening.test.ts": { B: ["tests-tooling-2", 183.3], C: ["tests-tooling-2", 196.3] },
    ".agents/skills/lead/scripts/mutbox.test.ts": { B: ["tests-tooling-2", 40.6], C: ["tests-tooling-2", 41.5] },
    ".agents/skills/plan/scripts/plancheck.draft.test.ts": {
      B: ["tests-tooling-2", 139.8],
      C: ["tests-tooling-2", 162.7],
    },
    ".agents/skills/plan/scripts/plancheck.test.ts": {
      A: ["related-6", 128.9],
      B: ["tests-tooling-1", 142.5],
      C: ["tests-tooling-1", 102.7],
    },
    ".agents/skills/step-commit/scripts/stepcommit.test.ts": {
      B: ["tests-tooling-1", 41.7],
      C: ["tests-tooling-1", 32.9],
    },
    ".github/ci/l11-exercise.test.ts": { B: ["tests-tooling-2", 35.3] },
    ".github/ci/related.test.ts": { C: ["tests-tooling-2", 34.6] },
    ".github/ci/workflow-lint/changes.test.ts": {
      A: ["related-6", 67.6],
      B: ["tests-tooling-2", 34.2],
      C: ["tests-tooling-2", 36.3],
    },
    ".github/ci/workflow-lint/merge-line.test.ts": { A: ["related-6", 58.2], C: ["tests-tooling-1", 25.2] },
    ".github/ci/workflow-lint/next-job.test.ts": { B: ["tests-tooling-1", 137.7], C: ["tests-tooling-2", 102.2] },
    ".github/ci/workflow-lint/scheduled.test.ts": {
      A: ["related-6", 81.9],
      B: ["tests-tooling-1", 88.1],
      C: ["tests-tooling-2", 64.0],
    },
    "kalfa/cli/src/run.test.ts": {
      D: ["tests-1", 30.1],
      E: ["tests-1", 30.8],
      F: ["tests-1", 23.9],
    },
    "kalfa/config/src/App.test.ts": {
      D: ["tests-3", 6.0],
      E: ["tests-3", 6.3],
      F: ["tests-3", 7.5],
    },
    "kalfa/config/src/Cli.refusals.test.ts": {
      D: ["tests-2", 10.4],
      E: ["tests-2", 10.7],
      F: ["tests-2", 10.5],
    },
    "kalfa/config/src/Cli.test.ts": {
      D: ["tests-4", 51.2],
      E: ["tests-4", 40.5],
      F: ["tests-4", 32.8],
    },
    "kalfa/config/src/SettingGroup.cleanup.test.ts": {
      D: ["tests-4", 13.7],
      F: ["tests-4", 8.1],
    },
    "kalfa/config/src/SettingGroup.disk.test.ts": {
      D: ["tests-1", 297.1],
      E: ["tests-4", 193.2],
      F: ["tests-1", 267.5],
    },
    "kalfa/config/src/SettingGroup.edit.test.ts": {
      D: ["tests-2", 39.8],
      E: ["tests-1", 52.5],
      F: ["tests-2", 39.1],
    },
    "kalfa/config/src/SettingGroup.fileOnly.test.ts": {
      D: ["tests-4", 8.1],
      E: ["tests-3", 6.4],
      F: ["tests-4", 4.3],
    },
    "kalfa/config/src/SettingGroup.flags.test.ts": {
      D: ["tests-5", 8.4],
      E: ["tests-2", 8.6],
      F: ["tests-5", 8.5],
    },
    "kalfa/config/src/SettingGroup.fromSnapshots.test.ts": {
      D: ["tests-3", 6.3],
      E: ["tests-5", 6.9],
      F: ["tests-3", 7.7],
    },
    "kalfa/config/src/SettingGroup.live.test.ts": {
      D: ["tests-3", 53.5],
      E: ["tests-5", 55.1],
      F: ["tests-3", 63.2],
    },
    "kalfa/config/src/SettingGroup.record.test.ts": {
      D: ["tests-4", 17.4],
      E: ["tests-3", 11.5],
      F: ["tests-4", 10.6],
    },
    "kalfa/config/src/SettingGroup.snapshot.test.ts": {
      D: ["tests-5", 11.8],
      E: ["tests-2", 11.4],
      F: ["tests-5", 11.3],
    },
    "kalfa/config/src/SettingGroup.test.ts": {
      D: ["tests-1", 10.4],
      E: ["tests-4", 7.6],
      F: ["tests-1", 9.7],
    },
    "kalfa/config/src/SettingGroup.text.test.ts": {
      D: ["tests-3", 8.0],
      E: ["tests-5", 9.1],
      F: ["tests-3", 9.5],
    },
    "kalfa/diagnostics/src/Diagnostic.test.ts": {
      D: ["tests-1", 24.2],
      E: ["tests-4", 12.7],
      F: ["tests-1", 16.8],
    },
    "kalfa/diagnostics/src/Diagnostics.test.ts": {
      D: ["tests-3", 15.6],
      E: ["tests-5", 22.7],
      F: ["tests-3", 21.8],
    },
    "kalfa/git/src/CommitEdit.test.ts": {
      D: ["tests-2", 20.0],
      E: ["tests-1", 28.1],
      F: ["tests-2", 16.0],
    },
    "kalfa/git/src/Fetch.test.ts": {
      D: ["tests-4", 33.2],
      F: ["tests-4", 18.8],
    },
    "kalfa/git/src/MemoryRepository.test.ts": {
      D: ["tests-1", 426.8],
      E: ["tests-3", 136.7],
      F: ["tests-3", 263.9],
    },
    "kalfa/git/src/MergeCommit.test.ts": {
      D: ["tests-3", 10.6],
      E: ["tests-2", 15.3],
      F: ["tests-2", 10.8],
    },
    "kalfa/git/src/ProcessRepository.test.ts": {
      D: ["tests-1", 50.2],
      E: ["tests-1", 52.8],
      F: ["tests-3", 34.8],
    },
    "kalfa/git/src/Values.test.ts": {
      D: ["tests-5", 11.6],
      E: ["tests-2", 11.0],
      F: ["tests-3", 11.9],
    },
    "kalfa/github/src/GitHub.test.ts": {
      D: ["tests-4", 18.7],
      E: ["tests-3", 8.6],
      F: ["tests-1", 13.3],
    },
    "kalfa/github/src/GitHubLive.test.ts": {
      D: ["tests-3", 16.0],
      E: ["tests-5", 15.7],
      F: ["tests-4", 12.0],
    },
    "kalfa/markdown/src/Frontmatter.set.test.ts": {
      D: ["tests-2", 71.9],
      E: ["tests-1", 104.6],
      F: ["tests-5", 73.5],
    },
    "kalfa/markdown/src/Frontmatter.test.ts": {
      D: ["tests-4", 105.6],
      E: ["tests-3", 63.2],
      F: ["tests-1", 92.6],
    },
    "kalfa/markdown/src/Markdown.test.ts": {
      D: ["tests-1", 70.2],
      E: ["tests-4", 44.3],
      F: ["tests-2", 46.6],
    },
    "kalfa/secrets/src/FetchLeak.test.ts": {
      D: ["tests-2", 22.9],
      E: ["tests-4", 21.6],
      F: ["tests-2", 23.2],
    },
    "kalfa/secrets/src/Leak.test.ts": {
      D: ["tests-4", 17.3],
      E: ["tests-5", 13.0],
      F: ["tests-4", 9.9],
    },
    "kalfa/transport/src/Connect.test.ts": {
      D: ["tests-5", 37.4],
      E: ["tests-1", 55.4],
      F: ["tests-5", 39.5],
    },
    "kalfa/transport/src/Format.test.ts": {
      D: ["tests-3", 6.4],
      E: ["tests-2", 7.7],
      F: ["tests-3", 7.9],
    },
    "kalfa/transport/src/Handover.test.ts": {
      D: ["tests-2", 8.5],
      E: ["tests-4", 8.8],
      F: ["tests-2", 8.6],
    },
    "kalfa/transport/src/Leak.test.ts": {
      D: ["tests-5", 9.4],
      E: ["tests-1", 13.3],
      F: ["tests-5", 9.5],
    },
    "kalfa/transport/src/Spans.test.ts": {
      D: ["tests-5", 7.3],
      E: ["tests-1", 9.9],
      F: ["tests-5", 7.1],
    },
    "kalfa/transport/src/Trace.test.ts": {
      D: ["tests-1", 7.2],
      E: ["tests-3", 4.5],
      F: ["tests-1", 6.0],
    },
    "next/apps/fabrika/e2e/chaos-revoke.integration.test.ts": {
      A: ["related-5", 46.8],
      B: ["tests-5", 48.1],
      C: ["tests-3", 46.5],
    },
    "next/apps/fabrika/e2e/client-protocol.visual.test.ts": {
      A: ["next-e2e-2", 45.8],
      B: ["tests-e2e-2", 46.3],
      C: ["tests-e2e-2", 48.2],
    },
    "next/apps/fabrika/e2e/first-window.visual.test.ts": {
      A: ["next-e2e-2", 188.1],
      B: ["tests-e2e-2", 188.1],
      C: ["tests-e2e-2", 227.1],
    },
    "next/apps/fabrika/e2e/instance.visual.test.ts": {
      A: ["next-e2e-2", 20.8],
      B: ["tests-e2e-2", 20.8],
      C: ["tests-e2e-2", 21.3],
    },
    "next/apps/fabrika/e2e/one-file.visual.test.ts": {
      A: ["next-e2e-2", 10.9],
      B: ["tests-e2e-2", 10.6],
      C: ["tests-e2e-2", 11.4],
    },
    "next/apps/fabrika/e2e/page-runtime.laws.visual.test.ts": {
      A: ["next-e2e-2", 12.7],
      B: ["tests-e2e-2", 12.5],
      C: ["tests-e2e-2", 13.1],
    },
    "next/apps/fabrika/e2e/reload.visual.test.ts": {
      A: ["next-e2e-2", 110.1],
      B: ["tests-e2e-2", 112.8],
      C: ["tests-e2e-2", 116.6],
    },
    "next/apps/fabrika/e2e/resources.laws.visual.test.ts": {
      A: ["next-e2e-1", 359.3],
      B: ["tests-e2e-1", 335.1],
      C: ["tests-e2e-1", 362.2],
    },
    "next/apps/fabrika/e2e/tezgah-focus.visual.test.ts": {
      A: ["next-e2e-2", 25.9],
      B: ["tests-e2e-2", 26.8],
      C: ["tests-e2e-2", 27.2],
    },
    "next/apps/fabrika/e2e/tezgah-fold.visual.test.ts": {
      A: ["next-e2e-2", 21.8],
      B: ["tests-e2e-2", 22.9],
      C: ["tests-e2e-2", 23.1],
    },
    "next/apps/fabrika/e2e/tezgah-frame.visual.test.ts": {
      A: ["next-e2e-2", 40.6],
      B: ["tests-e2e-2", 41.8],
      C: ["tests-e2e-2", 42.7],
    },
    "next/apps/fabrika/src/brain-life.integration.test.ts": {
      A: ["related-3", 43.5],
      B: ["tests-4", 37.9],
      C: ["tests-1", 40.2],
    },
    "next/apps/fabrika/src/build.integration.test.ts": {
      A: ["related-1", 181.2],
      B: ["tests-3", 260.4],
      C: ["tests-1", 184.5],
    },
    "next/apps/fabrika/src/chaos.laws.integration.test.ts": {
      A: ["related-3", 71.2],
      B: ["tests-5", 71.0],
      C: ["tests-5", 76.6],
    },
    "next/apps/fabrika/src/checklist-instance.laws.integration.test.ts": {
      A: ["related-1", 53.5],
      B: ["tests-4", 92.7],
      C: ["tests-1", 105.6],
    },
    "next/apps/fabrika/src/door.integration.test.ts": {
      A: ["related-4", 159.0],
      B: ["tests-3", 277.5],
      C: ["tests-4", 175.5],
    },
    "next/apps/fabrika/src/exam/commits-git-chain.integration.test.ts": {
      A: ["related-5", 59.3],
      B: ["tests-2", 53.4],
      C: ["tests-2", 66.4],
    },
    "next/apps/fabrika/src/exam/commits-git-person.integration.test.ts": {
      A: ["related-1", 61.7],
      B: ["tests-4", 54.1],
      C: ["tests-1", 60.5],
    },
    "next/apps/fabrika/src/exam/commits-git-signatures.integration.test.ts": {
      A: ["related-4", 50.9],
      B: ["tests-1", 94.2],
      C: ["tests-4", 66.4],
    },
    "next/apps/fabrika/src/exam/commits-git-steps.integration.test.ts": {
      A: ["related-5", 100.7],
      B: ["tests-5", 101.0],
      C: ["tests-5", 101.1],
    },
    "next/apps/fabrika/src/hands-launcher.integration.test.ts": { A: ["related-3", 39.5], C: ["tests-5", 49.2] },
    "next/apps/fabrika/src/input-recording.integration.test.ts": { A: ["related-4", 45.3], C: ["tests-4", 46.9] },
    "next/apps/fabrika/src/instance-one-file.integration.test.ts": { A: ["related-5", 34.1], B: ["tests-3", 49.2] },
    "next/apps/fabrika/src/instance-records.integration.test.ts": {
      A: ["related-2", 114.3],
      B: ["tests-1", 117.8],
      C: ["tests-2", 110.5],
    },
    "next/apps/fabrika/src/instance-wire.integration.test.ts": {
      A: ["related-3", 211.6],
      B: ["tests-5", 226.4],
      C: ["tests-3", 217.3],
    },
    "next/apps/fabrika/src/runtime-quotas.laws.test.ts": { B: ["tests-2", 50.8], C: ["tests-2", 58.2] },
    "next/apps/fabrika/src/runtime-recovery.laws.integration.test.ts": {
      A: ["related-4", 162.0],
      B: ["tests-4", 144.7],
      C: ["tests-4", 157.3],
    },
    "next/apps/fabrika/src/runtime.laws.integration.test.ts": { A: ["related-1", 27.6] },
    "next/apps/fabrika/src/settings-start.integration.test.ts": { A: ["related-3", 29.4], B: ["tests-4", 26.0] },
    "next/apps/fabrika/src/start-child.laws.integration.test.ts": {
      A: ["related-5", 219.4],
      B: ["tests-2", 193.3],
      C: ["tests-5", 213.5],
    },
    "next/apps/fabrika/src/tezgah-runner.laws.integration.test.ts": { A: ["related-1", 35.1] },
    "next/apps/fabrika/src/worker-mail.integration.test.ts": {
      A: ["related-2", 47.2],
      B: ["tests-4", 44.2],
      C: ["tests-1", 49.4],
    },
    "next/apps/fabrika/src/worker-supervision.integration.test.ts": { C: ["tests-3", 30.6] },
    "next/packages/libfabrika/src/client/WindowMachine.laws.test.ts": { B: ["tests-5", 44.8], C: ["tests-1", 33.6] },
    "next/packages/libfabrika/src/cloudflare/call-spans.laws.test.ts": {
      D: ["tests-2", 5.7],
      E: ["tests-4", 5.1],
      F: ["tests-2", 5.8],
    },
    "next/packages/libfabrika/src/cloudflare/connection.test.ts": { B: ["tests-1", 59.2] },
    "next/packages/libfabrika/src/cloudflare/entry-flows.laws.test.ts": { B: ["tests-1", 74.1], C: ["tests-1", 60.3] },
    "next/packages/libfabrika/src/cloudflare/reload.laws.test.ts": { B: ["tests-5", 64.2], C: ["tests-2", 65.0] },
    "next/packages/libfabrika/src/mcp/Tools.test.ts": {
      D: ["tests-3", 75.7],
      E: ["tests-2", 83.3],
      F: ["tests-3", 88.6],
    },
    "next/packages/libfabrika/src/node/Children.integration.test.ts": {
      A: ["related-2", 75.2],
      B: ["tests-2", 76.7],
      C: ["tests-2", 95.4],
    },
    "next/packages/libfabrika/src/node/ExitReason.integration.test.ts": { A: ["related-3", 44.3] },
    "next/packages/libfabrika/src/node/IsolateUsage.integration.test.ts": { A: ["related-1", 23.0] },
    "next/packages/libfabrika/src/node/Monitor.integration.test.ts": {
      A: ["related-2", 57.8],
      B: ["tests-2", 71.8],
      C: ["tests-5", 66.5],
    },
    "next/packages/libfabrika/src/node/ProgramMailRuntime.integration.test.ts": {
      A: ["related-2", 170.5],
      B: ["tests-1", 210.3],
      C: ["tests-2", 219.8],
    },
    "next/packages/libfabrika/src/node/QuotaRunner.test.ts": {
      D: ["tests-1", 131.5],
      E: ["tests-1", 135.7],
      F: ["tests-1", 115.6],
    },
    "next/packages/libfabrika/src/node/Quotas.test.ts": {
      D: ["tests-1", 30.5],
      E: ["tests-3", 18.2],
      F: ["tests-1", 26.6],
    },
    "next/packages/libfabrika/src/node/RecoveryStoreReads.integration.test.ts": {
      A: ["related-5", 44.9],
      B: ["tests-3", 50.0],
    },
    "next/packages/libfabrika/src/node/Reload.integration.test.ts": {
      A: ["related-2", 54.3],
      B: ["tests-1", 60.4],
      C: ["tests-2", 78.0],
    },
    "next/packages/libfabrika/src/node/Replies.integration.test.ts": {
      A: ["related-4", 45.5],
      B: ["tests-3", 65.2],
      C: ["tests-2", 60.0],
    },
    "next/packages/libfabrika/src/node/RunnerAdmission.integration.test.ts": {
      A: ["related-5", 89.4],
      B: ["tests-4", 74.0],
      C: ["tests-5", 92.9],
    },
    "next/packages/libfabrika/src/node/RunnerLifecycle.test.ts": {
      D: ["tests-3", 11.9],
      E: ["tests-2", 12.8],
      F: ["tests-3", 13.3],
    },
    "next/packages/libfabrika/src/node/StartChild.integration.test.ts": {
      A: ["related-3", 287.1],
      B: ["tests-4", 198.2],
      C: ["tests-3", 301.4],
    },
    "next/packages/libfabrika/src/node/StartChildBoundary.integration.test.ts": {
      A: ["related-5", 262.1],
      B: ["tests-5", 281.8],
      C: ["tests-5", 261.9],
    },
    "next/packages/libfabrika/src/node/StartChildExit.integration.test.ts": {
      A: ["related-3", 99.1],
      B: ["tests-2", 84.8],
      C: ["tests-3", 99.9],
    },
    "next/packages/libfabrika/src/node/Watchers.integration.test.ts": {
      A: ["related-1", 144.8],
      B: ["tests-1", 193.7],
      C: ["tests-1", 147.8],
    },
    "next/packages/libfabrika/src/node/build/build-assets.integration.test.ts": {
      A: ["related-4", 39.5],
      B: ["tests-5", 44.2],
      C: ["tests-4", 44.3],
    },
    "next/packages/libfabrika/src/node/build/build-one-file.integration.test.ts": {
      A: ["related-4", 58.0],
      B: ["tests-3", 99.8],
      C: ["tests-4", 64.6],
    },
    "next/packages/libfabrika/src/node/client/HandsSecrets.laws.test.ts": {
      D: ["tests-4", 12.3],
      E: ["tests-5", 10.8],
      F: ["tests-4", 9.3],
    },
    "next/packages/libfabrika/src/node/dev/dev-control.laws.integration.test.ts": {
      A: ["related-2", 122.0],
      B: ["tests-2", 127.6],
      C: ["tests-1", 122.1],
    },
    "next/packages/libfabrika/src/node/dev/watch.laws.integration.test.ts": {
      A: ["related-2", 402.7],
      B: ["tests-2", 402.7],
      C: ["tests-2", 440.3],
    },
    "next/packages/libfabrika/src/node/gateway/Tasks.integration.test.ts": {
      A: ["related-4", 216.6],
      B: ["tests-5", 297.0],
      C: ["tests-4", 249.9],
    },
    "next/packages/libfabrika/src/node/launchd/BrainControlLaunchd.laws.integration.test.ts": {
      A: ["related-2", 50.5],
      C: ["tests-5", 62.7],
    },
    "next/packages/libfabrika/src/node/repositories/OpenRepository.integration.test.ts": {
      A: ["related-3", 90.2],
      B: ["tests-1", 125.8],
      C: ["tests-3", 90.1],
    },
    "next/packages/libfabrika/src/node/repositories/RepositoriesGit.identity.integration.test.ts": {
      A: ["related-3", 326.4],
      B: ["tests-2", 282.7],
      C: ["tests-3", 344.1],
    },
    "next/packages/libfabrika/src/node/repositories/RepositoriesGit.integration.test.ts": {
      A: ["related-4", 132.1],
      B: ["tests-4", 244.0],
      C: ["tests-4", 200.0],
    },
    "next/packages/libfabrika/src/node/repositories/Sources.integration.test.ts": {
      A: ["related-2", 72.0],
      B: ["tests-2", 61.7],
      C: ["tests-3", 81.0],
    },
    "next/packages/libfabrika/src/node/runtime/RunnerHands.integration.test.ts": {
      A: ["related-5", 83.8],
      B: ["tests-5", 82.2],
      C: ["tests-5", 83.6],
    },
    "next/packages/libfabrika/src/node/runtime/RunnerHands.test.ts": { B: ["tests-4", 46.8], C: ["tests-3", 64.8] },
    "next/packages/libfabrika/src/node/tasks/TasksDiscovery.integration.test.ts": {
      A: ["related-5", 52.5],
      B: ["tests-1", 77.1],
      C: ["tests-2", 75.1],
    },
    "next/packages/libfabrika/src/runtime/Runner.integration.test.ts": {
      A: ["related-1", 76.3],
      B: ["tests-3", 133.4],
      C: ["tests-1", 80.8],
    },
    "next/packages/libfabrika/src/runtime/RunnerSupervision.integration.test.ts": {
      A: ["related-1", 51.3],
      B: ["tests-1", 75.5],
      C: ["tests-5", 69.6],
    },
    "next/packages/libfabrika/src/tasks/internal/task.test.ts": { B: ["tests-3", 47.0] },
    "next/packages/tuval/src/browser/key.laws.visual.test.ts": {
      A: ["next-e2e-2", 4.5],
      B: ["tests-e2e-2", 4.4],
      C: ["tests-e2e-2", 4.6],
    },
    "next/programs/pipeline/src/node/queue.laws.integration.test.ts": {
      A: ["related-1", 34.0],
      B: ["tests-3", 55.6],
      C: ["tests-4", 41.5],
    },
    "oxlint-plugins/advice.test.ts": { B: ["tests-tooling-2", 131.2], C: ["tests-tooling-1", 103.9] },
    "oxlint-plugins/decode-guards.test.ts": { A: ["related-6", 39.1], B: ["tests-tooling-1", 38.7] },
    "oxlint-plugins/plants.test.ts": {
      A: ["related-6", 74.3],
      B: ["tests-tooling-1", 82.1],
      C: ["tests-tooling-1", 55.7],
    },
    "scripts/caps.test.ts": { B: ["tests-tooling-2", 189.4], C: ["tests-tooling-2", 191.9] },
  },
};

/** A spec's path from the repo root. */
const pathOf = (spec: TestSpecification) => relative(ROOT, spec.moduleId);

/**
 * One real Vitest per leg `k/n`, over the real files of the projects the schedule's legs run, as
 * vitest lists them and with no results cache, as in CI (0052). They open one after another, and
 * `close` ends them all.
 */
const openLegs = async (legs: readonly (readonly [k: number, n: number])[]) => {
  type Instance = Awaited<ReturnType<typeof createVitest>>;
  const instances: Instance[] = [];
  const open: { vitest: Instance; specs: TestSpecification[]; k: number; n: number }[] = [];
  const close = () => Promise.all(instances.map((vitest) => vitest.close()));

  try {
    for (const [k, n] of legs) {
      const vitest = await createVitest("test", {
        root: ROOT,
        watch: false,
        cache: false,
        project: ["next", "next-integration"],
        shard: `${k}/${n}`,
      });
      instances.push(vitest);
      const specs = (await vitest.globTestSpecifications()).filter((spec) => {
        const path = pathOf(spec);
        return path.startsWith("next/") || path.startsWith("kalfa/");
      });
      open.push({ vitest, specs, k, n });
    }
  } catch (cause) {
    await close();
    throw cause;
  }

  return { open, close };
};

/** Every leg `k/n` for each count `n` from 1 to `most`. */
const everyLeg = (most: number) =>
  Array.from({ length: most }, (_, i) => i + 1).flatMap((n) =>
    Array.from({ length: n }, (_, i) => [i + 1, n] as const),
  );

/**
 * Rows over some of `paths`, each from 0 to 600 s: a file the table lacks has no row (r), and the
 * median of the rows it has is anywhere in that range, not the merge line's (m).
 */
const rowsOver = (paths: readonly string[]) =>
  fc.subarray([...paths]).chain((some) =>
    fc
      // Whole hundredths: fast-check's doubles lean on tiny values, which keep every median near 0.4 s.
      .array(fc.integer({ min: 0, max: 60_000 }), { minLength: some.length, maxLength: some.length })
      .map((hundredths): Record<string, number> =>
        Object.fromEntries(some.map((path, i) => [path, hundredths[i]! / 100])),
      ),
  );

/** The order a leg's files must start in: every file with no row, then the files with a row, heaviest first. */
const startOrder = (seconds: readonly (number | undefined)[]) => [
  ...seconds.filter((each) => each === undefined),
  ...seconds.filter((each) => each !== undefined).toSorted((a, b) => b - a),
];

// T1337, today's CI. The next job's size step and each leg's `Shards` must cut the files the same way
// whatever the rows are: on run 46189661115 legs.ts split the 376 files by the merge-line rows and
// the legs split them by the full-depth rows, and a file with no row counted 0.4 s in one and 0.5 s
// in the other (the median of each table). S1 holds the two to one cut, for every row table.
// Each leg is a real Vitest (`shardsOver` swaps the rows per case), so the run count is low.
// Plants, each run once and restored (the reach table is in the commit body): `Shards.shard` passes
// no fallback to `assign`, so a file with no row counts the merge-line median (red: (r) and (m));
// legs.ts's `split` passes no fallback either, so it counts `assign`'s default (red: (r) and (m)).
const S1_RUNS = runsFor({ fast: 20, full: 20 });

it("S1: for any rows over the real next files, legs.ts's split for n legs gives leg k exactly the files a Shards over the same rows keeps for shard k/n, for every k and every n from 1 to 5", async () => {
  const legs = await openLegs(everyLeg(5));

  try {
    const paths = legs.open[0]!.specs.map(pathOf);
    expect(paths.length).toBeGreaterThan(0);
    let cases = 0;
    let unplaced = 0;
    let moved = 0;

    await fc.assert(
      fc.asyncProperty(rowsOver(paths), async (rows) => {
        cases += 1;
        const missing = paths.filter((path) => rowIn(rows, path) === undefined).length;
        unplaced += missing > 0 ? 1 : 0;
        moved += missing > 0 && Math.abs(median(Object.values(rows)) - noRow) > 1 ? 1 : 0;

        for (const { vitest, specs, k, n } of legs.open) {
          const kept = await new (shardsOver(rows))(vitest).shard(specs);
          // Each Vitest lists the files in an order of its own, and both cuts go by path, so the files
          // are compared as sets.
          expect(kept.map(pathOf).toSorted(), `leg ${k} of ${n}`).toEqual(split(paths, n, rows)[k - 1]!.toSorted());
        }
      }),
      { seed: 119120, numRuns: S1_RUNS },
    );

    // The reach counts hold only when the property drew its full count.
    expect(cases).toBe(S1_RUNS);
    expect(unplaced, "(r) a case with a file that has no row").toBeGreaterThan(0);
    expect(moved, "(m) a case whose median is not the merge line's").toBeGreaterThan(0);
  } finally {
    await legs.close();
  }
});

describe("full, the rows at full depth", () => {
  const WATCH = "next/packages/libfabrika/src/node/dev/watch.laws.integration.test.ts";
  const GIT = "next/packages/libfabrika/src/node/repositories/RepositoriesGit.integration.test.ts";

  it("names only files that are in the repo, so a renamed file cannot quietly keep a row", () => {
    const keys = Object.keys(full);
    expect(keys.length).toBeGreaterThan(0);
    const isFile = (path: string) => statSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile() === true;
    expect(keys.filter((path) => !isFile(path))).toEqual([]);
  });

  it("vector: F1 a run at full depth reads a file's full row first, then its merge-line row, and a fast run only the merge-line rows", () => {
    // Three files of scheduled runs 43723335863 and 43771306886, and of the refresh from fullSamples:
    // watch.laws had no merge-line row at all, RepositoriesGit's was its 28 s on memory git while the
    // schedule runs real git beside it, and the visual file's merge-line row is the one a pull
    // request's sizing reads while the e2e legs, which run at full depth, split by its full row.
    // Plant, run once and restored: `rowsAt` answers `measured` at both depths (red, all three files).
    const visual = "next/apps/fabrika/e2e/resources.laws.visual.test.ts";
    expect(rowsAt("fast")).toBe(measured);
    expect([WATCH, GIT, visual].map((path) => measured[path])).toEqual([undefined, 28, 366.6]);
    expect([WATCH, GIT, visual].map((path) => rowsAt("full")[path])).toEqual([402.7, 200, 359.3]);

    for (const [path, seconds] of Object.entries(full)) {
      expect(rowsAt("full")[path], path).toBe(seconds);
    }
  });

  it("vector: F3 each sampled file's full row is the median of its samples, or the larger of those in hand, and every sample names a leg with a job", () => {
    // fullSamples above is the whole observation set the rows were refreshed from. The rule is the
    // test file's own `row`, as for the merge line's rows (L5). A sample's run and leg must have a
    // job id, so a later reader can find the log. Coverage: a file with three samples and a file
    // with fewer both occur, so both branches of `row` are held.
    // Plants, each run once and restored: watch.laws's full row at 380.2, its row before its refresh
    // (red, naming that file); T1337's refresh of runs D, E and F: MemoryRepository's new row left
    // out of vitest.shards.full.json (red, naming it) and QuotaRunner kept at 524 (red, naming it).
    const counts = new Set<number>();

    for (const [path, runs] of Object.entries(fullSamples.files)) {
      const samples = RUNS.flatMap((run) => {
        const sample = runs[run];

        if (sample === undefined) {
          return [];
        }

        expect(fullSamples.jobs[run][sample[0]], `${path}: run ${run}, leg ${sample[0]} has a job id`).toBeTypeOf(
          "number",
        );
        return [sample[1]];
      });
      counts.add(samples.length);
      expect(samples.length, path).toBeGreaterThanOrEqual(1);
      expect.soft(full[path], path).toBe(row(samples));
    }

    expect(counts.has(3), "a file with three samples").toBe(true);
    expect(
      [...counts].some((count) => count < 3),
      "a file with fewer than three samples",
    ).toBe(true);
  });

  it("scenario: F2 at full depth the schedule's vitest legs balance by full seconds, and each starts its files with no row first, then its heaviest file", async () => {
    // Today's CI, the schedule: the real config, the real next/ files and the count of vitest legs,
    // check.yaml's, which workflow-lint holds scheduled.yaml's next matrix to (SC7), each leg as
    // vitest runs it at full depth, `sort` after `shard`. On scheduled
    // runs 43723335863 (leg 4) and 43771306886 (leg 5) the split by merge-line rows gave one leg
    // about 2100 s of files at full depth where the others had 1000 to 1500 s, and started
    // watch.laws, 363 to 395 s and with no row, last: 702 s and 632 s into a step that has about
    // 1000 s, so the job's limit canceled both legs with no failed test.
    // Plants, each run once and restored: the sequencer over `measured` (red: leg 1's order by
    // full seconds); `rowsAt` answers `measured` at both depths (red: watch.laws is file 45 of leg
    // 5, as on the canceled run, and F1 is red too); `sort` counts a file with no row at the median
    // (T1337, red: leg 1 starts files with a row before files with none). T1337: a file with no row
    // starts before every file with one, since its length is unknown and a late start is what turned
    // an unknown long file into a canceled leg, so the order is the files with no row, then the rows
    // heaviest first, and watch.laws has only files with no row before it. The balance is by the rows
    // and the fallback `legs.ts` counts, the median of the rows read.
    const legs = vitestLegs(readFileSync(join(ROOT, ".github/workflows/check.yaml"), "utf8")).length;
    expect(legs).toBeGreaterThan(0);
    const rows = rowsAt("full");
    const unmeasured = median(Object.values(rows));
    const Sequencer = shardsOver(rows);
    const loads: number[] = [];
    const seen: string[] = [];

    for (let index = 1; index <= legs; index++) {
      // CI keeps no results cache, so neither does this leg: a file that failed in a local run would
      // otherwise start first, by vitest's failed-first rule, and the leg would not be CI's (0052).
      const vitest = await createVitest("test", {
        root: ROOT,
        watch: false,
        cache: false,
        project: ["next", "next-integration"],
        shard: `${index}/${legs}`,
      });

      try {
        const specs = (await vitest.globTestSpecifications()).filter((spec) => {
          const path = relative(ROOT, spec.moduleId);
          return path.startsWith("next/") || path.startsWith("kalfa/");
        });
        const sequencer = new Sequencer(vitest);
        const order = (await sequencer.sort(await sequencer.shard(specs))).map((spec) => relative(ROOT, spec.moduleId));
        const seconds = order.map((path) => rowIn(rows, path));
        expect(seconds, `leg ${index}`).toEqual(startOrder(seconds));
        loads.push(seconds.reduce((sum: number, each) => sum + (each ?? unmeasured), 0));

        if (order.includes(WATCH)) {
          // A file this heavy has only files with no row before it, so it is among the first its
          // leg's workers start, never the last.
          const before = order.slice(0, order.indexOf(WATCH)).filter((path) => rowIn(rows, path) !== undefined);
          expect(before, `watch.laws on leg ${index} has a file with a row before it`).toEqual([]);
        }

        seen.push(...order);
      } finally {
        await vitest.close();
      }
    }

    expect(seen.toSorted()).toEqual((await nextFiles(ROOT)).toSorted());
    const mean = loads.reduce((sum, load) => sum + load, 0) / legs;
    const heaviest = Math.max(...seen.map((path) => rows[path] ?? unmeasured));
    expect(Math.max(...loads), `loads ${loads.map((load) => load.toFixed(0)).join(", ")}`).toBeLessThanOrEqual(
      mean + heaviest,
    );
  });
});

describe("Shards", () => {
  it("pinned: is vitest's own sequencer with its sharding and its sort changed", () => {
    // The two methods vitest documents for a custom sequencer; L18 and L19 say what `sort` does.
    expect(Object.getPrototypeOf(Shards.prototype)).toBe(BaseSequencer.prototype);
    expect(Object.hasOwn(Shards.prototype, "shard")).toBe(true);
    expect(Object.hasOwn(Shards.prototype, "sort")).toBe(true);
  });

  it("scenario: L18 each next vitest leg starts its files with no row first, then its heaviest file, and runs the rest heaviest first", async () => {
    // Today's CI: the real config, the real next/ files and the workflow's own count of vitest legs,
    // each leg as vitest runs it, `sort` after `shard`. On main runs 43615844695 and 43618656328
    // vitest's own order, by file size with no cache in CI, started StartChild 266 s and 284 s in on
    // leg 3, which then took 748 s and 816 s while leg 4 took 415 s and 468 s.
    // Plants, each run once and restored: `sort` returns `super.sort(files)` (red: leg 1 starts
    // smaller files before Watchers); `sort` orders lightest first (red); T1337: `sort` counts a file with
    // no row at the median (red: a file with a row starts before one with none). The seconds are the rows
    // of this run's depth, the ones the config's sequencer orders by, and a file with no row starts
    // first, since its length is unknown (S3 holds that for any rows).
    const rows = rowsAt(depth);
    const legs = vitestLegs(readFileSync(join(ROOT, ".github/workflows/check.yaml"), "utf8")).length;
    const seen: string[] = [];

    for (let index = 1; index <= legs; index++) {
      // The vitest legs' projects, as the schedule runs them; a pull request's `next` alone is a part.
      // No results cache, as in CI, so a file that failed locally does not start first (0052).
      const vitest = await createVitest("test", {
        root: ROOT,
        watch: false,
        cache: false,
        project: ["next", "next-integration"],
        shard: `${index}/${legs}`,
      });

      try {
        const specs = (await vitest.globTestSpecifications()).filter((spec) => {
          const path = relative(ROOT, spec.moduleId);
          return path.startsWith("next/") || path.startsWith("kalfa/");
        });
        const sequencer = new vitest.config.sequence.sequencer(vitest);
        const order = (await sequencer.sort(await sequencer.shard(specs))).map((spec) => relative(ROOT, spec.moduleId));
        const seconds = order.map((path) => rowIn(rows, path));
        expect(seconds, `leg ${index}`).toEqual(startOrder(seconds));
        seen.push(...order);
      } finally {
        await vitest.close();
      }
    }

    expect(seen.toSorted()).toEqual((await nextFiles(ROOT)).toSorted());
  });

  it("vector: L19 sort keeps vitest's pools and its failed-first, then every file with no row, then the heaviest row, and equal rows keep vitest's order", async () => {
    // vitest 5's `groupSpecs` runs every project of one group order in one pool, a project of one
    // isolated file at a time in a pool of its own, and a file that failed last time first; `sort`
    // keeps the pools apart and orders only by seconds inside them, after the failed file and the
    // files with no row (T1337: an unknown length starts early, S3 holds it for any rows). Projects a and c share group 0's
    // pool, d runs one file at a time and b is group 1. Access.types and compiler both have rows of 0.0 s,
    // so vitest's own order of the two (larger file first) stands.
    // Plants, each run once and restored: order by seconds alone (red: Watchers, in group 1, comes
    // first); key the pool by project too (red: admission, in project c, comes after runner); drop
    // the one-at-a-time pool (red: StartChild comes before admission); drop the failed-first term
    // (red: the failed light file comes after the heavier one); break equal seconds by path (red:
    // Access.types, the smaller, comes before compiler); count a file with no row at the median, today's
    // rule (red: the new file comes after runner, not before admission); put the no-row key before
    // failed-first (red: the new file comes before the failed light file). The rows are the merge
    // line's with the new file's row left out, so the sequencer is built over them.
    const project = (name: string, groupOrder: number, maxWorkers: number) => ({
      name,
      config: { sequence: { groupOrder }, isolate: true, maxWorkers },
    });
    const spec = (path: string, name: string, groupOrder = 0, maxWorkers = 3) => ({
      moduleId: join(ROOT, path),
      project: project(name, groupOrder, maxWorkers),
    });
    const watchers = spec("next/packages/libfabrika/src/node/Watchers.integration.test.ts", "b", 1);
    const admission = spec("next/packages/libfabrika/src/node/RunnerAdmission.integration.test.ts", "c");
    const startChild = spec("next/packages/libfabrika/src/node/StartChild.integration.test.ts", "d", 0, 1);
    const runner = spec("next/packages/libfabrika/src/runtime/Runner.integration.test.ts", "a");
    // 0591 moved the exam's clock and compiler tests; the compiler laws keep their 0.0 s row at their
    // new path, and Access.types stands in for clock: a 0.0 s file, smaller, whose path sorts first.
    const clock = spec("next/packages/libfabrika/src/access/Access.types.test.ts", "a");
    const compiler = spec("next/packages/libfabrika/src/node/build/compiler.test.ts", "a");
    const failedLight = spec("next/packages/libfabrika/src/ledger/Ledger.integration.test.ts", "a");
    // A file of the same pool with no row, a real file whose row is left out of the table.
    const fresh = spec("kalfa/git/src/MemoryRepository.test.ts", "a");
    const freshPath = relative(ROOT, fresh.moduleId);
    const rows = Object.fromEntries(Object.entries(measured).filter(([path]) => path !== freshPath));
    expect(
      [watchers, admission, startChild, runner, clock, compiler, failedLight, fresh].map((s) =>
        rowIn(rows, relative(ROOT, s.moduleId)),
      ),
    ).toEqual([217.6, 258.9, 262.9, 123.8, 0, 0, 3.2, undefined]);
    const vitest = await createVitest("test", { root: ROOT, watch: false });

    try {
      const lastRun = vitest.cache.getTestSpecificationResult.bind(vitest.cache);
      vitest.cache.getTestSpecificationResult = (s) =>
        s === (failedLight as never) ? { failed: true, duration: 3200 } : lastRun(s);
      const ties = await new BaseSequencer(vitest).sort([clock, compiler] as never);
      const order = await new (shardsOver(rows))(vitest).sort([
        clock,
        watchers,
        fresh,
        startChild,
        compiler,
        runner,
        failedLight,
        admission,
      ] as never);
      const paths = (specs: readonly { readonly moduleId: string }[]) => specs.map((s) => relative(ROOT, s.moduleId));
      expect(paths(order)).toEqual(paths([failedLight, fresh, admission, runner, ...ties, startChild, watchers]));
      expect(paths(ties)).toEqual(paths([compiler, clock]));
    } finally {
      await vitest.close();
    }
  });

  // T1337, today's CI. `sort` starts a file with no row before every file with one, whatever its
  // length turns out to be: a file with no row has an unknown length, and a late start is what turns an
  // unknown long file into a leg that runs into the job's limit (watch.laws on runs 43723335863 and
  // 43771306886, then kalfa/git/src/MemoryRepository.test.ts on 46189661115, which started 7.0 min
  // into its leg's step and ran for 4.4 min at least). In each of vitest's pools, a failed file still
  // comes first, then every file with no row, then the files with a row, heaviest first.
  // Each leg is a real Vitest over the real files, the rows are swapped per case, and the pools are
  // the ones `sort` keeps apart, so the run count is low.
  // Plants, each run once and restored (the reach table is in the commit body): `sort` counts a file
  // with no row at the median, today's rule (red: (r) and (w), a heavier row starts before a file with
  // none); the no-row key placed before failed-first (red: (f), a failed file with a row starts after
  // a file with none).
  const S3_RUNS = runsFor({ fast: 10, full: 10 });

  it("S3: on each leg, in each of vitest's pools, every file with no row starts before every file with one, files with a row start heaviest first, and a failed file still starts before both", async () => {
    const check = readFileSync(join(ROOT, ".github/workflows/check.yaml"), "utf8");
    const count = vitestLegs(check).length;
    const legs = await openLegs(Array.from({ length: count }, (_, i) => [i + 1, count] as const));
    const pool = ({ project: { config } }: TestSpecification) =>
      config.isolate === true && config.sequence.groupOrder === 0 && config.maxWorkers === 1
        ? "one at a time"
        : `${config.sequence.groupOrder}`;
    const lastRun = new Map(
      legs.open.map(({ vitest }) => [vitest, vitest.cache.getTestSpecificationResult.bind(vitest.cache)]),
    );
    let cases = 0;
    let unplaced = 0;
    let heavier = 0;
    let failedBeside = 0;

    try {
      const paths = legs.open[0]!.specs.map(pathOf);

      await fc.assert(
        fc.asyncProperty(
          rowsOver(paths),
          fc.array(fc.option(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), { nil: undefined }), {
            minLength: count,
            maxLength: count,
          }),
          async (rows, picks) => {
            cases += 1;
            const unmeasured = median(Object.values(rows));

            for (const [at, { vitest, specs }] of legs.open.entries()) {
              const sequencer = new (shardsOver(rows))(vitest);
              const kept = await sequencer.shard(specs);
              const pick = picks[at];
              const failed = pick === undefined || kept.length === 0 ? undefined : kept[Math.floor(pick * kept.length)];
              vitest.cache.getTestSpecificationResult = (spec) =>
                spec === failed ? { failed: true, duration: 1000 } : lastRun.get(vitest)!(spec);
              const order = await sequencer.sort(kept);
              expect(order.map(pathOf).toSorted(), `leg ${at + 1} holds the files it kept`).toEqual(
                kept.map(pathOf).toSorted(),
              );

              for (const name of new Set(order.map(pool))) {
                const inPool = order.filter((spec) => pool(spec) === name);
                const key = (spec: TestSpecification) => {
                  const seconds = rowIn(rows, pathOf(spec));
                  return [spec === failed ? 0 : 1, seconds === undefined ? 0 : 1, seconds === undefined ? 0 : -seconds];
                };
                const want = inPool.toSorted((a, b) => {
                  const [x, y] = [key(a), key(b)];
                  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
                });
                expect(inPool.map(pathOf), `leg ${at + 1}, pool ${name}`).toEqual(want.map(pathOf));
                const bare = inPool.some((spec) => rowIn(rows, pathOf(spec)) === undefined);
                unplaced += bare ? 1 : 0;
                heavier += bare && inPool.some((spec) => (rowIn(rows, pathOf(spec)) ?? 0) > unmeasured) ? 1 : 0;
                failedBeside +=
                  bare && failed !== undefined && inPool.includes(failed) && rowIn(rows, pathOf(failed)) !== undefined
                    ? 1
                    : 0;
              }
            }
          },
        ),
        { seed: 119120, numRuns: S3_RUNS },
      );

      // The reach counts hold only when the property drew its full count.
      expect(cases).toBe(S3_RUNS);
      expect(unplaced, "(r) a pool with a file that has no row").toBeGreaterThan(0);
      expect(heavier, "(w) a pool with a file with no row and a row heavier than the median").toBeGreaterThan(0);
      expect(failedBeside, "(f) a failed file with a row in a pool with a file with no row").toBeGreaterThan(0);
    } finally {
      await legs.close();
    }
  });

  it("scenario: L13 lane-only shards cover every lane once and balance on top of the rest", async () => {
    // The real repo config selects lanes before sharding. Plant: start lanes from zero.
    const lanes = readdirSync(join(ROOT, LANES))
      .filter((name) => /^lane\..*\.test\.ts$/.test(name))
      .map((name) => `${LANES}/${name}`);
    const kept: string[][] = [];

    for (const index of [1, 2, 3, 4, 5, 6]) {
      // This repo's config, as `vitest run --shard k/6` reads it; nothing runs.
      const vitest = await createVitest("test", { root: ROOT, watch: false, shard: `${index}/6` });

      try {
        const specs = (await vitest.globTestSpecifications()).filter((spec) =>
          inLaneStep(relative(ROOT, spec.moduleId)),
        );
        const Sequencer = vitest.config.sequence.sequencer;
        const mine = await new Sequencer(vitest).shard(specs);
        kept.push(mine.map((spec) => relative(ROOT, spec.moduleId)));
      } finally {
        await vitest.close();
      }
    }

    expect(
      kept
        .flat()
        .filter((p) => lanes.includes(p))
        .toSorted(),
    ).toEqual(lanes.toSorted());
    const rest = Object.entries(measured)
      .filter(([path]) => !path.startsWith("next/") && !inLaneStep(path))
      .map(([path, seconds]) => ({ path, seconds }));
    const placed = assign(rest, 6);
    const loads = Array.from({ length: 6 }, (_, i) =>
      wall(rest.filter((_, j) => placed[j] === i).map((file) => file.seconds)),
    );
    expect(restLoads(6)).toEqual(loads);
    const seconds = kept.map((paths, i) => paths.reduce((sum, p) => sum + (rowOf(p) ?? noRow), loads[i]!));
    const heaviestLane = Math.max(...lanes.map((path) => rowOf(path) ?? noRow));
    const biggest = Math.max(
      ...Object.entries(measured)
        .filter(([path]) => !path.startsWith("next/"))
        .map(([, seconds]) => seconds),
    );
    expect(Math.max(...seconds)).toBeLessThanOrEqual(Math.max(Math.min(...seconds) + heaviestLane, biggest));
  });

  it("scenario: a list holding a lane file and another file is split as `assign` does, from zeros", async () => {
    // Only a list of lane files only starts from `restLoads`: the rest step shares those machines.
    // `assign` reads the rows of this run's depth, the ones the sequencer reads: every tooling leg of
    // CI runs at full depth, where a file's full row comes first.
    // Plants, each run once and restored: start from `restLoads` when any file is a lane file (red);
    // keep `measured` and run at full depth (red on a tooling file with a full row, such as box.test.ts).
    const lanes = readdirSync(join(ROOT, LANES))
      .filter((name) => /^lane\..*\.test\.ts$/.test(name))
      .map((name) => `${LANES}/${name}`);
    const rows = rowsAt(depth);
    const others = Object.keys(rows).filter((path) => !path.startsWith("next/") && !inLaneStep(path));
    const paths = [...lanes, ...others];
    const files = paths.map((path) => ({ path, seconds: rowIn(rows, path) }));
    const placed = assign(files, 6);

    for (const index of [1, 2, 3, 4, 5, 6]) {
      const vitest = await createVitest("test", { root: ROOT, watch: false, shard: `${index}/6` });

      try {
        const Sequencer = vitest.config.sequence.sequencer;
        const mine = await new Sequencer(vitest).shard(paths.map((path) => ({ moduleId: join(ROOT, path) })) as never);
        expect(mine.map((spec) => relative(ROOT, spec.moduleId))).toEqual(
          paths.filter((_, i) => placed[i] === index - 1),
        );
      } finally {
        await vitest.close();
      }
    }
  });
});

it("L9: wall equals the largest file or the shared worker load", () => {
  // Plant: return the plain sum, ignoring parallel workers.
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 10000 })), (seconds) => {
      const biggest = Math.max(0, ...seconds);
      const shared = seconds.reduce((sum, seconds) => sum + seconds, 0) / WORKERS;
      const actual = wall(seconds);
      expect(actual).toBeGreaterThanOrEqual(biggest);
      expect(actual).toBeGreaterThanOrEqual(shared);
      expect([biggest, shared]).toContain(actual);
    }),
    { seed: 119120, numRuns: 100 },
  );
});

it("vector: L12 stale non-lane rows hold the three T554 run medians", () => {
  // Runs 42803733957, 42807559589, 42801440878. Gap >20 s; a file with no row counts the median row.
  // The last four rows (box, boxrm, loosening, program-package-layout) come from PR 757's
  // check run 42874119130, attempts 5 to 14, a median of 10. PR 1252 split boxrm and plancheck: the
  // boxrm and plancheck.draft rows are one reading each, from run 43728081584 attempt 1 (tooling legs).
  // Plant: restore plancheck's older median. Lane rows await the PR's own run.
  // catchup.test.ts had a row here until catchup.sh was retired for GitHub's merge queue (0162).
  const expected = {
    ".agents/skills/lead/scripts/box.test.ts": 348.7,
    ".agents/skills/lead/scripts/boxrm.test.ts": 170.2,
    ".agents/skills/lead/scripts/boxrm.storage.test.ts": 250.2,
    ".agents/skills/lead/scripts/boxrm.guards.test.ts": 206.6,
    ".agents/skills/plan/scripts/plancheck.draft.test.ts": 193.3,
    ".agents/skills/lead/scripts/loosening.test.ts": 234.6,
    "oxlint-plugins/program-package-layout.test.ts": 80.3,
    "packages/fabrika/src/host/fence.laws.test.ts": 117.1,
    "scripts/caps.test.ts": 108.5,
    ".agents/skills/plan/scripts/plancheck.test.ts": 106.2,
    "oxlint-plugins/plants.test.ts": 48.2,
    "oxlint-plugins/padding-line-between-statements.test.ts": 44.7,
    ".agents/skills/lead/scripts/leakgrep.test.ts": 34.2,
    ".agents/skills/lead/scripts/mutbox.test.ts": 34.0,
    ".agents/skills/lead/scripts/skillscheck.test.ts": 25.9,
  };

  for (const [path, seconds] of Object.entries(expected)) {
    expect.soft(measured[path], path).toBe(seconds);
  }
});

// T967, today's CI, about next/'s end-to-end files: since 0536 they are the `next-visual` project's
// `*.visual.test.ts` files, which the next job's legs `e2e-1` to `e2e-N` run with
// `vitest run --project next-visual`, split by `Shards`.
describe("the end-to-end legs", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/check.yaml"), "utf8");

  /** The longest of `count` legs in seconds, as `assign` splits `files`; no row counts the median. */
  const longest = (files: readonly { path: string; seconds: number | undefined }[], count: number) => {
    const placed = assign(files, count);
    return Math.max(
      ...Array.from({ length: count }, (_, leg) =>
        files.reduce((sum, file, i) => sum + (placed[i] === leg ? (file.seconds ?? noRow) : 0), 0),
      ),
    );
  };

  it("scenario: E4 the workflow runs the fewest e2e legs whose longest leg fits in half the job's limit", async () => {
    // The real tables with their fallback, the real end-to-end selection and check.yaml, since the
    // law is about today's legs. A leg's job is its longest `assign` share plus the overhead, the
    // median of e2eSamples' three; it must fit in half of the next job's `timeout-minutes`, the 2x
    // room that limit's own comment sizes. Fewest legs wins over the fastest split: the free plan's
    // 20 jobs at once is what kept the queue waiting. The worst run seen, job 132468626169 (PR 1208's
    // queue group), was canceled at 17 min with resources.laws still running after 622 s; alone on
    // its leg it would have ended near 11.5 min.
    // Both tables are held: the merge-line rows a pull request's sizing reads, and the full rows the
    // legs split by, since every leg runs at full depth (the full table has rows for the visual files
    // from the refresh of fullSamples).
    // Plants, each run once with the 8 rows filled from e2eSamples, and restored: legs e2e-3 and
    // `/3` in check.yaml (red: the fewest that fit is 2; workflow-lint stayed green); chaos-revoke's
    // row at 300 (red: the fewest is 3); resources.laws's merge-line row at 500, then its full row at
    // 500 (each red, naming that file and its table). Without the rows every file counts the median,
    // so 1 leg fits (red).
    const limit = nextMinutes(workflow) * 60;
    expect(limit).toBeGreaterThan(0);
    const budget = limit / 2 - median(e2eSamples.overhead);
    // legs.ts sizes a pull request's end-to-end legs on this same budget; its vitest legs take the
    // size step's BUDGET setting, capped at their own, shorter setup's room (legs.test.ts).
    expect(room(nextMinutes(workflow), E2E_SETUP)).toBe(budget);

    for (const [table, rows] of [
      ["merge-line rows", measured],
      ["full rows", rowsAt("full")],
    ] as const) {
      const files = (await visualFiles(ROOT)).map((path) => ({ path, seconds: rowIn(rows, path) }));
      expect(files.length).toBeGreaterThan(0);
      const heaviest = files.toSorted((x, y) => (y.seconds ?? noRow) - (x.seconds ?? noRow))[0]!;
      // No count of legs makes a leg shorter than its heaviest file: that file must be split.
      expect(
        heaviest.seconds ?? noRow,
        `${heaviest.path} alone takes over the ${budget} s a leg has at ${table}; split the file, as its own ticket`,
      ).toBeLessThanOrEqual(budget);
      const fewest = Array.from({ length: files.length }, (_, i) => i + 1).find(
        (count) => longest(files, count) <= budget,
      );
      expect(e2eLegs(workflow), `at ${table} the fewest e2e legs that fit is ${fewest}`).toHaveLength(fewest!);
    }
  });

  it("scenario: E6 each e2e leg keeps exactly assign's files for it, and every end-to-end file runs once", async () => {
    // The real config's visual project, as `vitest run --project next-visual --shard k/N` reads it,
    // with N the workflow's count of e2e legs; nothing runs. As the two-new-files Shards scenario.
    // `assign` reads the rows of this run's depth, the ones the sequencer reads: every e2e leg of CI
    // runs at full depth, where the visual files have full rows.
    // Plants: drop `sequence.sequencer`, so Vitest's own split by count keeps other files on each leg
    // (red, with the rows and without them; T967, then on vitest.e2e.config.ts); keep `assign` over
    // `measured` and run with FABRIKA_TEST_DEPTH=full (red: the split is 1 and 11 files, against 5 and 7).
    const count = e2eLegs(workflow).length;
    const files = await visualFiles(ROOT);
    const rows = rowsAt(depth);
    const placed = assign(
      files.map((path) => ({ path, seconds: rowIn(rows, path) })),
      count,
    );
    const kept: string[][] = [];

    for (let index = 1; index <= count; index++) {
      const vitest = await createVitest("test", {
        root: ROOT,
        watch: false,
        project: "next-visual",
        shard: `${index}/${count}`,
      });

      try {
        const specs = await vitest.globTestSpecifications();
        const Sequencer = vitest.config.sequence.sequencer;
        const mine = await new Sequencer(vitest).shard(specs);
        kept.push(mine.map((spec) => relative(ROOT, spec.moduleId)).toSorted());
      } finally {
        await vitest.close();
      }
    }

    expect(kept).toEqual(Array.from({ length: count }, (_, leg) => files.filter((_, i) => placed[i] === leg)));
    expect(kept.flat().toSorted()).toEqual(files);
  });

  it("scenario: E7 the visual project, resolved through real Vitest, runs one file at a time from the repo root, with 120 s limits", async () => {
    // The `next-visual` project's values, the end-to-end config's of ticket 967 carried over (0536):
    // one glob, one worker, no file parallelism, the runner's old 120 s test and hook limits, no
    // setup file and no `passWithNoTests`, so a leg with no file fails; `Shards` is the root's
    // sequencer, which every project shares. Plants, each run once on vitest.config.ts and restored:
    // the project's `testTimeout` 60_000 (red); its include `next/apps/fabrika/e2e/*.visual.test.ts`
    // (red, here and in E8). It extends nothing from the root, so it carries the host-only guard
    // itself (0178, caps.test.ts holds what the guard does).
    expect(projects.find((project) => project.test.name === "next-visual")).toEqual({
      extends: false,
      plugins: [expect.objectContaining({ name: "fabrika-local-host-only" })],
      test: {
        name: "next-visual",
        root: ROOT,
        include: ["next/**/*.visual.test.{ts,tsx}"],
        exclude: [
          ...configDefaults.exclude,
          ".agents/skills/*/scripts/**/fixtures/**",
          "next/**/dist/**",
          "kalfa/**/dist/**",
        ],
        maxWorkers: 1,
        fileParallelism: false,
        testTimeout: 120_000,
        hookTimeout: 120_000,
      },
    });
    const vitest = await createVitest("test", { root: ROOT, watch: false, project: "next-visual" });

    try {
      const visual = vitest.projects.find((project) => project.name === "next-visual");
      expect(visual, "vitest.config.ts has a next-visual project").toBeDefined();
      const config = visual!.config;
      expect(config.root).toBe(ROOT);
      expect(config.include).toEqual(["next/**/*.visual.test.{ts,tsx}"]);
      expect(config.setupFiles).toEqual([]);
      // Unset is Vitest's own default, which fails a run with no file.
      expect(vitest.config.passWithNoTests ?? false).toBe(false);
      expect(config.fileParallelism).toBe(false);
      expect(config.maxWorkers).toBe(1);
      expect([config.testTimeout, config.hookTimeout]).toEqual([120_000, 120_000]);
      expect(Object.getPrototypeOf(vitest.config.sequence.sequencer.prototype)).toBe(BaseSequencer.prototype);
      expect(vitest.config.sequence.sequencer.name).toBe(Shards.name);
    } finally {
      await vitest.close();
    }
  });
});

it.each(["vitest.shards.json", "vitest.shards.full.json"])(
  "scenario: L20 a change to the shard table %s alone selects the tests that import vitest.shards.ts, not every test",
  async (table) => {
    // Today's CI. vitest.config.ts imports vitest.shards.ts, and Vitest selects every test when a
    // file its config imports changes. The table is data read from disk, vitest.shards.json, and the
    // config makes it that module's watched file, so a row edit selects the tests that import it and
    // no other. The real config, the real files: the law is about this repo's graph. Plants, each run
    // once and restored: vitest.shards.ts imports the JSON (red: every test); the config's
    // `shardTable` adds no watched file (red: no test). The full-depth table is held the same way.
    const vitest = await createVitest("test", {
      root: ROOT,
      watch: false,
      related: [join(ROOT, table)],
      project: ["tooling", "next"],
    });

    try {
      const picked = (await vitest.specifications.getRelevantTestSpecifications()).map((s) =>
        relative(ROOT, s.moduleId),
      );
      const all = (await vitest.globTestSpecifications()).map((s) => relative(ROOT, s.moduleId));
      // Files that import vitest.shards.ts, directly or through legs.ts, shard-rows.ts or shard-times.ts.
      expect(picked).toEqual(
        expect.arrayContaining([
          "vitest.shards.test.ts",
          ".github/ci/legs.test.ts",
          ".github/ci/shard-rows.test.ts",
          ".github/ci/shard-times.test.ts",
          ".github/ci/related.test.ts",
        ]),
      );

      // Files that import nothing of it.
      for (const path of ["vitest.changed.test.ts", "scripts/testhome.test.ts", "oxlint-plugins/no-of.test.ts"]) {
        expect(picked).not.toContain(path);
      }

      expect(picked.filter((path) => path.startsWith("next/"))).toEqual([]);
      expect(picked.length).toBeLessThan(all.length);
    } finally {
      await vitest.close();
    }
  },
);
