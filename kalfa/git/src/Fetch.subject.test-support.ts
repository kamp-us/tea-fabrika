// What a runner of the laws of fetch gives, `FetchSubject`, and the values the laws share: the remote's names and a
// slot that records what it is asked. Part of the laws of fetch; Fetch.test-support.ts re-exports what `/test` gives.

import { Effect, Deferred, type Scope, Schema, Predicate, Layer, Option, Ref as Cell } from "effect";
import type * as CommitId from "./CommitId.ts";
import * as Credentials from "./Credentials.ts";
import type { History } from "./History.test-support.ts";
import type { Run } from "./Rebase.test-support.ts";
import * as Remote from "./Remote.ts";
import * as Repository from "./Repository.ts";
import type { Plain } from "./RepositoryTest.ts";
import type * as Settings from "./Settings.ts";

// ---------------------------------------------------------------------------------------------------------
// What a runner gives
// ---------------------------------------------------------------------------------------------------------

/** Where a subject can hold a fetch, each after the step it names has run: the remote's read, the alternates file, the stow's listing, and each rename of a pack's file. */
export type Hold = "read" | "alternates" | "listing" | "pack" | "rev" | "idx";

/** A hold the law waits at: `reached` ends when the fetch is there, and the fetch goes on after `open`. */
export interface Gate {
  readonly reached: Effect.Effect<void>;
  readonly open: Effect.Effect<void>;
}

/** A gate, and the step the held fetch runs: it says it is there, and waits to be opened. */
export const holdGate: Effect.Effect<{ readonly gate: Gate; readonly hold: Effect.Effect<void> }> = Effect.gen(
  function* () {
    const reached = yield* Deferred.make<void>();
    const opened = yield* Deferred.make<void>();

    return {
      gate: { reached: Deferred.await(reached), open: Effect.asVoid(Deferred.succeed(opened, undefined)) },
      hold: Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(opened)),
    };
  },
);

/** A local repository that fetches from a remote, and what the laws may look at. */
export interface FetchSeeded {
  /** The local repository: the service the laws call `fetch` on. */
  readonly repository: Repository.Repository["Service"];
  /** The remote, opened as a repository of its own, so a law reads what the remote holds. */
  readonly remote: Repository.Repository["Service"];
  /** The id of each commit of the local history, by index. A commit the remote and the local share has one id in both. */
  readonly ids: ReadonlyArray<CommitId.CommitId>;
  /** The id of each commit of the remote's history, by index. */
  readonly remoteIds: ReadonlyArray<CommitId.CommitId>;
  /** The remote by the name this repository holds for it, `origin`. */
  readonly named: Remote.Remote;
  /** The URL that name stands for, as this repository holds it. */
  readonly configured: Remote.Url;
  /** The remote by each URL the subject gives, with no name added. */
  readonly urls: ReadonlyArray<Remote.Remote>;
  /** A URL that reaches no repository. */
  readonly nowhere: Remote.Url;
  /** Whether the local repository is shallow now. */
  readonly shallow: Effect.Effect<boolean>;
  /** The local repository read out as plain data when it runs, anything that changes when it changes. */
  readonly fingerprint: Effect.Effect<Plain>;
  /** Text that must never appear in a span, such as the repositories' paths. */
  readonly hidden: ReadonlyArray<string>;
  /** Points a ref of the remote at its commit `commit`, by index. */
  readonly moveRemoteRef: (ref: string, commit: number) => Effect.Effect<void>;
  /** Every place this subject can hold a fetch of the local repository, in the order a fetch passes them. */
  readonly holds: ReadonlyArray<Hold>;
  /** Arms the next fetch of the local repository to wait at `at`, once, after the step it names has run. */
  readonly hold: (at: Hold) => Effect.Effect<Gate>;
  /** The names in the local repository's pack folder: none where there is no folder. */
  readonly packs: Effect.Effect<ReadonlyArray<string>>;
  /** How many files `git count-objects -v` calls garbage in the local repository: a pack with no index is one. None where there are no files. */
  readonly garbage: Effect.Effect<number>;
}

export interface FetchSubject {
  /** Seeds the remote's history, and a local repository holding `local`, whose remote `origin` is the remote. */
  readonly seed: (
    remote: History,
    local: History,
    settings: Settings.Settings,
  ) => Effect.Effect<FetchSeeded, never, Scope.Scope>;
}

/** One group of the laws of fetch, registered for one subject at one run setting. */
export type FetchLaws = (subject: FetchSubject, run: Run) => void;

// ---------------------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------------------

const nameFrom = (text: string): Remote.Name => Schema.decodeUnknownSync(Remote.Name)(text);

/** The name every subject gives its local repository's one remote, and a name it has none for. */
export const ORIGIN = nameFrom("origin");

export const NOWHERE = nameFrom("nowhere");

/** The text of a `Url` remote's URL. */
export const remoteText = (remote: Remote.Remote): string => (Predicate.isTagged(remote, "Url") ? remote.url : "");

/** A slot that records each URL it is asked about, and then answers with `answer`, or fails. */
export interface Recorder {
  readonly layer: Layer.Layer<Credentials.Credentials>;
  readonly asked: Effect.Effect<ReadonlyArray<string>>;
}

export const recorder = (answer: Option.Option<Credentials.Credential> | "fails"): Effect.Effect<Recorder> =>
  Effect.gen(function* () {
    const seen = yield* Cell.make<ReadonlyArray<string>>([]);

    return {
      layer: Layer.succeed(Credentials.Credentials)({
        ask: (url) =>
          Effect.andThen(
            Cell.update(seen, (all) => [...all, url]),
            answer === "fails" ? Effect.fail(new Credentials.NoCredential({ url })) : Effect.succeed(answer),
          ),
      }),
      asked: Cell.get(seen),
    };
  });
