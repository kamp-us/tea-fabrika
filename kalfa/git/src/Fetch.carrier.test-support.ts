// The carrier of the laws of fetch, one remote history, the local one and every case, and how a law runs an attempt
// and reads a repository. Part of the laws of fetch; Fetch.test-support.ts re-exports what `RepositoryTest.FetchTest` gives.

import { expect } from "@effect/vitest";
import { Layer, Effect, Schema, Result, Predicate } from "effect";

import type * as CommitId from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import { type FetchSeeded, NOWHERE, type FetchSubject } from "./Fetch.subject.test-support.ts";
import {
  type History,
  type Texture,
  shapes,
  walkModel,
  refsModel,
  cutShallow,
} from "./History.test-support.ts";
import { numAt, refNameFrom, idAt, encodeCommit, plainRefs } from "./Laws.test-support.ts";
import * as Remote from "./Remote.ts";
import { settings, expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type * as Settings from "./Settings.ts";
import * as Tree from "./Tree.ts";

// ---------------------------------------------------------------------------------------------------------
// The carrier: one remote history, the local one, and every case
// ---------------------------------------------------------------------------------------------------------

const SCENARIO_KEYS = ["plain", "cut", "shallow", "exact", "past"] as const;

type ScenarioKey = (typeof SCENARIO_KEYS)[number];

export interface Scenario {
  readonly remote: History;
  readonly local: History;
  readonly settings: Settings.Settings;
}

type Outcome =
  | {
      readonly kind: "refs";
      readonly refs: ReadonlyArray<{ readonly name: string; readonly commit: number }>;
    }
  | { readonly kind: "no-such-remote" }
  | { readonly kind: "fetch-failed" }
  | { readonly kind: "too-short" }
  | { readonly kind: "too-many"; readonly most: number };

interface Attempt {
  readonly label: string;
  readonly scenario: ScenarioKey;
  readonly via: "name" | "url" | "unnamed" | "nowhere";
  readonly under: string;
  readonly outcome: Outcome;
}

interface Carrier {
  readonly scenarios: Readonly<Record<ScenarioKey, Scenario>>;
  readonly attempts: ReadonlyArray<Attempt>;
  /** The ref of the plain scenario that moves between two fetches, and the commit it moves to. */
  readonly move: { readonly ref: string; readonly to: number };
  /** What the slot does in a law: it gives a login, gives none, or fails. */
  readonly slots: ReadonlyArray<"gives none" | "fails">;
}

export const found = <A>(item: A | undefined, place: string): A => {
  if (item === undefined) {
    throw new Error(`the carrier found no ${place}`);
  }

  return item;
};

const historyLabeled = (texture: Texture, label: string): History =>
  found(
    shapes(texture).find((shape) => shape.label === label),
    label,
  ).history;

/** The first `k` commits of the remote, and refs of their own: a branch of the same name at another commit, and some a fetch must leave alone. */
const prefix = (remote: History, texture: Texture): History => {
  const count = remote.nodes.length;

  const main = found(
    remote.refs.find((ref) => ref.name === "refs/heads/main"),
    "main",
  ).commit;

  // At least two commits, so the branch of the same name has another commit to sit at, and the remote's `main` is held, so an answered tip is.
  const size = Math.min(count, Math.max(2, 1 + (numAt(texture, 5) % count), main + 1));

  return {
    nodes: remote.nodes.slice(0, size),
    refs: [
      { name: "refs/heads/main", commit: main === 0 ? 1 : 0 },
      { name: "refs/heads/local-only", commit: size - 1 },
      { name: "refs/remotes/origin/main", commit: 0 },
      { name: "refs/tags/local-tag", commit: 1 },
    ],
    shallow: [],
  };
};

export const EMPTY: History = { nodes: [], refs: [], shallow: [] };

/** Whether any remote ref the model answers reaches a commit the remote cut. */
const reachesCut = (remote: History, refs: ReadonlyArray<{ readonly commit: number }>): boolean =>
  remote.shallow.some((cut) =>
    walkModel(
      remote,
      refs.map((ref) => ref.commit),
      [],
    ).includes(cut),
  );

const UNDERS = (remote: History): ReadonlyArray<string> => [
  "refs/heads/main",
  found(
    remote.refs.find((ref) => ref.name.startsWith("refs/kalfa/candidates/")),
    "candidate ref",
  ).name,
  "refs/heads",
  "refs/heads/z-",
  "refs/nothing/here",
];

const modelOutcome = (remote: History, under: string): Outcome => {
  const refs = refsModel(remote, under);

  return reachesCut(remote, refs) ? { kind: "too-short" } : { kind: "refs", refs };
};

/** The carrier of one run: the scenarios and every attempt, drawn from one texture. */
export const fetchCarrier = (texture: Texture): Carrier => {
  const random = historyLabeled(texture, "a random graph");
  const line = historyLabeled(texture, "a line");
  const count = random.nodes.length;
  const lineCount = line.nodes.length;
  const base = settings({});
  const heads = refsModel(random, "refs/heads").length;

  // A line with a ref at its tip, which reaches the first commit that has a parent, and a ref at its root, which does not.
  const tipped: History = {
    ...line,
    refs: [
      { name: "refs/heads/main", commit: lineCount - 1 },
      { name: "refs/heads/root", commit: 0 },
    ],
  };

  const scenarios: Carrier["scenarios"] = {
    plain: { remote: random, local: prefix(random, texture), settings: base },
    cut: { remote: { ...tipped, shallow: [1] }, local: EMPTY, settings: base },
    shallow: {
      remote: tipped,
      local: found(cutShallow(prefix(tipped, texture)), "a local history that can be cut"),
      settings: base,
    },
    exact: { remote: random, local: prefix(random, texture), settings: settings({ refs: heads }) },
    past: {
      remote: random,
      local: prefix(random, texture),
      settings: settings({ refs: heads - 1 }),
    },
  };

  const plain = (under: string, via: Attempt["via"]): Attempt => ({
    label: `plain, ${via}, ${under}`,
    scenario: "plain",
    via,
    under,
    outcome: modelOutcome(random, under),
  });

  const cut = (under: string): Attempt => ({
    label: `cut, name, ${under}`,
    scenario: "cut",
    via: "name",
    under,
    outcome: modelOutcome(scenarios.cut.remote, under),
  });

  const attempts: ReadonlyArray<Attempt> = [
    ...UNDERS(random).flatMap((under) => [plain(under, "name"), plain(under, "url")]),
    { ...plain("refs/heads/main", "unnamed"), outcome: { kind: "no-such-remote" } },
    { ...plain("refs/heads/main", "nowhere"), outcome: { kind: "fetch-failed" } },
    ...["refs/heads/main", "refs/heads/root", "refs/heads", "refs/nothing/here"].map(cut),
    {
      label: "shallow, name, main",
      scenario: "shallow",
      via: "name",
      under: "refs/heads/main",
      outcome: { kind: "too-short" },
    },
    {
      label: "exact, name, heads",
      scenario: "exact",
      via: "name",
      under: "refs/heads",
      outcome: modelOutcome(random, "refs/heads"),
    },
    {
      label: "past, name, heads",
      scenario: "past",
      via: "name",
      under: "refs/heads",
      outcome: { kind: "too-many", most: heads - 1 },
    },
  ];

  const main = found(
    random.refs.find((ref) => ref.name === "refs/heads/main"),
    "main",
  ).commit;

  return {
    scenarios,
    attempts,
    move: { ref: "refs/heads/main", to: (main + 1 + (numAt(texture, 9) % (count - 1))) % count },
    slots: ["gives none", "fails"],
  };
};

export const FETCH_CLASSES = [
  "(a) one branch, exactly",
  "(a) one ref outside the branches, exactly",
  "(b) a folder of refs",
  "(c) a remote ref that shares the text",
  "(d) nothing there",
  "(f) the local repository holds an answered tip",
  "(f) a branch of the same name at another commit",
  "(h) the remote by name",
  "(i) a name with no remote",
  "(j) the remote by a URL",
  "(k) a URL that reaches no repository",
  "(l) a remote whose history is cut",
  "(m) a remote ref that moves",
  "(n) one more ref than the limit",
  "(n) exactly the limit",
  "(p) the slot fails",
  "(q) the local repository is shallow",
];

/** The classes a carrier reaches, each decided from the carrier's own data. */
export const reachedClasses = (carrier: Carrier): ReadonlyArray<string> => {
  const plainRemote = carrier.scenarios.plain.remote;
  const plainLocal = carrier.scenarios.plain.local;
  const answered = carrier.attempts.flatMap((attempt) =>
    attempt.outcome.kind === "refs" ? [attempt] : [],
  );
  const only = (attempt: Attempt) => (attempt.outcome.kind === "refs" ? attempt.outcome.refs : []);

  const shares = (under: string): boolean =>
    plainRemote.refs.some(
      (ref) =>
        ref.name.startsWith(under) && ref.name !== under && !ref.name.startsWith(`${under}/`),
    );

  const localMain = plainLocal.refs.find((ref) => ref.name === "refs/heads/main")?.commit;
  const remoteMain = plainRemote.refs.find((ref) => ref.name === "refs/heads/main")?.commit;

  const checks: ReadonlyArray<readonly [string, boolean]> = [
    [
      "(a) one branch, exactly",
      answered.some(
        (a) =>
          only(a).length === 1 && only(a)[0]?.name === a.under && a.under.startsWith("refs/heads/"),
      ),
    ],
    [
      "(a) one ref outside the branches, exactly",
      answered.some(
        (a) =>
          only(a).length === 1 && only(a)[0]?.name === a.under && a.under.startsWith("refs/kalfa/"),
      ),
    ],
    [
      "(b) a folder of refs",
      answered.some(
        (a) => only(a).length >= 2 && only(a).every((r) => r.name.startsWith(`${a.under}/`)),
      ),
    ],
    [
      "(c) a remote ref that shares the text",
      answered.some((a) => a.scenario === "plain" && shares(a.under)),
    ],
    ["(d) nothing there", answered.some((a) => only(a).length === 0)],
    [
      "(f) the local repository holds an answered tip",
      answered.some(
        (a) => a.scenario === "plain" && only(a).some((r) => r.commit < plainLocal.nodes.length),
      ),
    ],
    [
      "(f) a branch of the same name at another commit",
      localMain !== undefined && remoteMain !== undefined && localMain !== remoteMain,
    ],
    [
      "(h) the remote by name",
      carrier.attempts.some((a) => a.via === "name" && a.outcome.kind === "refs"),
    ],
    ["(i) a name with no remote", carrier.attempts.some((a) => a.via === "unnamed")],
    [
      "(j) the remote by a URL",
      carrier.attempts.some((a) => a.via === "url" && a.outcome.kind === "refs"),
    ],
    ["(k) a URL that reaches no repository", carrier.attempts.some((a) => a.via === "nowhere")],
    [
      "(l) a remote whose history is cut",
      carrier.attempts.some((a) => a.scenario === "cut" && a.outcome.kind === "too-short"),
    ],
    ["(m) a remote ref that moves", carrier.move.to !== remoteMain],
    [
      "(n) one more ref than the limit",
      carrier.attempts.some((a) => a.outcome.kind === "too-many"),
    ],
    [
      "(n) exactly the limit",
      carrier.attempts.some((a) => a.scenario === "exact" && a.outcome.kind === "refs"),
    ],
    ["(p) the slot fails", carrier.slots.includes("fails")],
    ["(q) the local repository is shallow", carrier.attempts.some((a) => a.scenario === "shallow")],
  ];

  return checks.filter(([, reached]) => reached).map(([name]) => name);
};

// ---------------------------------------------------------------------------------------------------------
// Running an attempt
// ---------------------------------------------------------------------------------------------------------

export const remoteFor = (
  seeded: FetchSeeded,
  attempt: Attempt,
  url: Remote.Remote | undefined,
): Remote.Remote => {
  switch (attempt.via) {
    case "name":
      return seeded.named;
    case "unnamed":
      return Remote.named(NOWHERE);
    case "nowhere":
      return Remote.url(seeded.nowhere);
    case "url":
      return found(url, "URL form");
  }
};

/** The forms an attempt is made in: a URL attempt is made once for each URL the subject gives, the others once. */
export const remoteForms = (seeded: FetchSeeded, attempt: Attempt): ReadonlyArray<Remote.Remote> =>
  attempt.via === "url" ? seeded.urls : [remoteFor(seeded, attempt, undefined)];

export const call = (
  seeded: FetchSeeded,
  remote: Remote.Remote,
  under: string,
  slot: Layer.Layer<Credentials.Credentials>,
) => seeded.repository.fetch({ remote, under: refNameFrom(under) }).pipe(Effect.provide(slot));

/** The remote's refs of a model answer, as the answer holds them: by name and commit id. */
export const modelRefs = (
  seeded: FetchSeeded,
  refs: ReadonlyArray<{ readonly name: string; readonly commit: number }>,
): ReadonlyArray<{ readonly name: string; readonly commit: CommitId.CommitId }> =>
  refs.map((ref) => ({ name: ref.name, commit: idAt(seeded.remoteIds, ref.commit) }));

/** Every commit the answered refs reach, read from this repository and equal to the remote's own. */
export const readBack = (
  seeded: FetchSeeded,
  scenario: Scenario,
  refs: ReadonlyArray<{ readonly commit: number }>,
  place: string,
) =>
  Effect.forEach(
    walkModel(
      scenario.remote,
      refs.map((ref) => ref.commit),
      [],
    ),
    (index) =>
      Effect.gen(function* () {
        const id = idAt(seeded.remoteIds, index);
        const here = yield* seeded.repository.readCommit(id);
        const there = yield* seeded.remote.readCommit(id);
        expect(encodeCommit(here), `${place}: commit ${index} reads back as the remote's`).toEqual(
          encodeCommit(there),
        );

        // The files come with the commit: each path reads the remote's bytes, or fails as the remote's read does.
        for (const file of scenario.remote.nodes[index]?.files ?? []) {
          const path = Schema.decodeUnknownSync(Tree.Path)(file.path);
          const mine = yield* Effect.result(seeded.repository.readFile(id, path));
          const theirs = yield* Effect.result(seeded.remote.readFile(id, path));

          expect(Result.isSuccess(mine), `${place}: commit ${index} reads ${file.path}`).toBe(
            Result.isSuccess(theirs),
          );

          if (Result.isSuccess(mine) && Result.isSuccess(theirs)) {
            expect(mine.success, `${place}: commit ${index}, the bytes of ${file.path}`).toEqual(
              theirs.success,
            );
          }
        }
      }),
    { concurrency: 1 },
  );

/** What a failed attempt must have failed with, by the model. */
export const expectOutcome = (
  place: string,
  result: Result.Result<ReadonlyArray<{ readonly name: string; readonly commit: string }>, unknown>,
  attempt: Attempt,
  seeded: FetchSeeded,
): void => {
  const { outcome } = attempt;

  if (outcome.kind === "refs") {
    expect(Result.isSuccess(result), `${place}: it answers`).toBe(true);

    if (Result.isSuccess(result)) {
      expect(result.success, `${place}: the answer`).toEqual(modelRefs(seeded, outcome.refs));
    }

    return;
  }

  expect(Result.isFailure(result), `${place}: it fails (${outcome.kind})`).toBe(true);

  if (!Result.isFailure(result)) {
    return;
  }

  switch (outcome.kind) {
    case "no-such-remote":
      return expectFailure(result.failure, Remote.NoSuchRemote, { remote: NOWHERE }, place);
    case "fetch-failed":
      return expectFailure(result.failure, Remote.FetchFailed, { url: seeded.nowhere }, place);
    case "too-short":
      return expectFailure(result.failure, Repository.HistoryTooShort, {}, place);
    case "too-many":
      return expectFailure(
        result.failure,
        Repository.TooMany,
        { limit: "refs", most: outcome.most },
        place,
      );
  }
};

/** Seeds each scenario the attempts use, and runs `check` for each attempt with its subject. */
export const eachAttempt = <A, E>(
  subject: FetchSubject,
  carrier: Carrier,
  chosen: (attempt: Attempt) => boolean,
  check: (seeded: FetchSeeded, scenario: Scenario, attempt: Attempt) => Effect.Effect<A, E>,
): Effect.Effect<ReadonlyArray<A>, E> =>
  Effect.forEach(
    SCENARIO_KEYS.filter((key) =>
      carrier.attempts.some((attempt) => attempt.scenario === key && chosen(attempt)),
    ),
    (key) =>
      Effect.scoped(
        Effect.gen(function* () {
          const scenario = carrier.scenarios[key];
          const seeded = yield* subject.seed(scenario.remote, scenario.local, scenario.settings);

          return yield* Effect.forEach(
            carrier.attempts.filter((attempt) => attempt.scenario === key && chosen(attempt)),
            (attempt) => check(seeded, scenario, attempt),
            { concurrency: 1 },
          );
        }),
      ),
    { concurrency: 1 },
  ).pipe(Effect.map((all) => all.flat()));

// ---------------------------------------------------------------------------------------------------------
// What the laws read of a repository
// ---------------------------------------------------------------------------------------------------------

const FOLDERS = ["refs/heads", "refs/kalfa", "refs/remotes", "refs/tags", "refs/fetched"];

/** Every ref of each folder a fetch must leave alone. The limit on refs is lifted for the read, so a small limit never hides a ref. */
export const refsOfFolders = (seeded: FetchSeeded) =>
  Effect.forEach(
    FOLDERS,
    (folder) => seeded.repository.readRefs(refNameFrom(folder)).pipe(Effect.result),
    {
      concurrency: 1,
    },
  ).pipe(
    Effect.map((all) =>
      all.map((one) => (Result.isSuccess(one) ? plainRefs(one.success) : "too many")),
    ),
  );

/** A value as text a leak can be found in: a Map and a Set show what they hold, and bytes show as the text they encode. */
export const shown = <A>(value: A): string =>
  JSON.stringify(value, (_key, item) => {
    if (item instanceof Map || item instanceof Set) {
      return [...item];
    }

    if (item instanceof Uint8Array) {
      return new TextDecoder().decode(item);
    }

    // A span's clock is a bigint, which JSON has no form for.
    return Predicate.isBigInt(item) ? String(item) : item;
  });
