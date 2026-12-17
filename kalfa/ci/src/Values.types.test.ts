// T1 to T3, the types of the pure core: what `apply` and `Read.build` answer, the ids and names a plain string is not, what a build request takes, the settings' values and the two
// errors that wrap a Ledger's. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and
// it must stay a compile error. Each helper holds a law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import type { EntryId } from "@kalfa/ledger";
import type {
  AdmissionRefused,
  BadRow,
  IdReused,
  RevisionConflict,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import { Effect, type Result } from "effect";

import * as Build from "./Build.ts";
import type * as Errors from "./Errors.ts";
import type { Fact } from "./Fact.ts";
import type { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";
import type { Applied, Slots } from "./Slots.ts";

const wantsBuild = (_build: Build.BuildId) => undefined;

const wantsClass = (_class: Build.PriorityClass) => undefined;

const wantsJob = (_job: Build.JobName) => undefined;

const wantsNumber = (_number: Build.EndingNumber) => undefined;

const wantsCanceler = (_canceler: Build.Canceler) => undefined;

interface Plain {
  readonly text: string;
  readonly entry: EntryId;
  readonly commit: CommitId;
  readonly klass: Build.PriorityClass;
  readonly job: Build.JobName;
  readonly slots: Slots;
  readonly fact: Fact;
  readonly read: typeof Read;
  readonly count: number;
}

// T1. Plant: type `BuildId` as `EntryId` (the line that hands an `EntryId` where a `BuildId` is asked compiles): red; make `jobs` `Schema.optional` (the `undefined` line compiles): red; type `apply`'s error as
// `UnknownClass` alone, or as a union with a third error: red; give `RequestId` a brand of its own: red.
// T1 amended. Plant: type `Read.slots` as `Read<Slots, NoSuchBuild>`: red; put `Canceled` in `Verdict`: red.
const valueTypes = ({ text, entry, commit, klass, job, slots, fact, read, count }: Plain) => {
  expectTypeOf<Build.Build>().toEqualTypeOf<
    Build.Waiting | Build.Running | Build.Passed | Build.Failed | Build.Canceled
  >();
  expectTypeOf<Build.Verdict>().toEqualTypeOf<Build.Passed | Build.Failed>();
  expectTypeOf<Build.Ending>().toEqualTypeOf<Build.Passed | Build.Failed | Build.Canceled>();
  expectTypeOf<Build.Canceler>().toEqualTypeOf<"person">();
  expectTypeOf(read.slots).toEqualTypeOf<Read<Slots, never>>();
  expectTypeOf<Build.Numbered["ending"]>().toEqualTypeOf<Build.Ending>();
  expectTypeOf<Build.Numbered["number"]>().toEqualTypeOf<Build.EndingNumber>();

  expectTypeOf(slots.apply(fact)).toEqualTypeOf<
    Result.Result<Applied, Errors.UnknownClass | Errors.NoSuchBuild>
  >();
  expectTypeOf(read.build(Build.buildFor(entry))).toEqualTypeOf<
    Read<Build.Build, Errors.NoSuchBuild>
  >();
  expectTypeOf(Build.buildFor(entry)).toEqualTypeOf<Build.BuildId>();

  // A request id is an entry id, with no mapping between them.
  expectTypeOf<Build.RequestId>().toEqualTypeOf<EntryId>();

  // A build request takes its jobs left out, or one at least.
  expectTypeOf(
    new Build.BuildRequest({ commit, class: klass }),
  ).toEqualTypeOf<Build.BuildRequest>();
  expectTypeOf(
    new Build.BuildRequest({ commit, class: klass, jobs: [job] }),
  ).toEqualTypeOf<Build.BuildRequest>();

  const refused = [
    // @ts-expect-error a plain string is no build id
    wantsBuild(text),
    // @ts-expect-error an entry id is no build id: only `buildFor` makes one
    wantsBuild(entry),
    // @ts-expect-error a plain string is no priority class
    wantsClass(text),
    // @ts-expect-error a plain string is no job name
    wantsJob(text),
    // @ts-expect-error a class is no job name, and a job name is no class
    wantsClass(job),
    // @ts-expect-error no job at all is none: jobs are left out, or one at least
    new Build.BuildRequest({ commit, class: klass, jobs: [] }),
    // @ts-expect-error the jobs are left out and never given as undefined (exactOptionalPropertyTypes)
    new Build.BuildRequest({ commit, class: klass, jobs: undefined }),
    // @ts-expect-error a plain number is no ending number
    wantsNumber(count),
    // @ts-expect-error a canceler is only one CI knows
    wantsCanceler("robot"),
    // @ts-expect-error a plain string is no canceler
    wantsCanceler(text),
  ];

  expectTypeOf(refused).toBeArray();
};

interface Counts {
  readonly values: Settings.Values;
  readonly classes: Settings.Values["classes"];
  readonly slots: Settings.Values["slots"];
  readonly jobs: Settings.Values["jobs"];
  readonly conflicts: Settings.Values["conflicts"];
  readonly count: number;
}

// T2. Plant: widen `slots` to `number` in `Values` (the plain number line compiles): red; make `jobs` optional (the line with no jobs compiles): red; add a fifth key: red; widen `conflicts`: red.
const settingTypes = ({ values, classes, slots, jobs, conflicts, count }: Counts) => {
  expectTypeOf<keyof Settings.Values>().toEqualTypeOf<"classes" | "slots" | "jobs" | "conflicts">();

  // The values a group gives are what a value of `Values` is, as a literal of its parts or as a variable, and a slot count widens to a number where one is asked.
  const literal: Settings.Values = { classes, slots, jobs, conflicts };
  const widened: number = values.slots;
  const bound: number = values.conflicts;

  expectTypeOf(literal).toEqualTypeOf<Settings.Values>();
  expectTypeOf(widened).toBeNumber();
  expectTypeOf(bound).toBeNumber();
  expectTypeOf(values.jobs).toEqualTypeOf<Settings.Values["jobs"]>();

  const refused = [
    // @ts-expect-error a plain number is no slot count: only a value that passed the setting is one
    { classes, slots: count, jobs, conflicts } satisfies Settings.Values,
    // @ts-expect-error a plain number is no conflict bound
    { classes, slots, jobs, conflicts: count } satisfies Settings.Values,
    // @ts-expect-error the jobs have no default, so they are never left out
    { classes, slots, conflicts } satisfies Settings.Values,
  ];

  expectTypeOf(refused).toBeArray();
};

interface Reasons {
  readonly refusal: Errors.CiRefused;
  readonly unavailable: Errors.CiUnavailable;
}

// T3. Plant: make `NothingCounts` a reason of `CiRefused`: red. Plant: add `BadEntry` to `CiRefused`'s reason (the exact-union line fails): red; drop `override readonly cause` from either error (the cause line fails): red; name a reason of `CiUnavailable` `Refused`: red.
const errorTypes = ({ refusal, unavailable }: Reasons) => {
  // `BuildCanceled` is its own error at the top: not a reason of `CiRefused` or `CiUnavailable`.
  expectTypeOf<Errors.BuildCanceled["_tag"]>().toEqualTypeOf<"BuildCanceled">();
  expectTypeOf<Errors.BuildCanceled["canceler"]>().toEqualTypeOf<Build.Canceler>();
  expectTypeOf<Errors.BuildCanceled["build"]>().toEqualTypeOf<Build.BuildId>();
  expectTypeOf<
    Extract<Errors.CiRefused["reason"] | Errors.CiUnavailable["reason"], Errors.BuildCanceled>
  >().toBeNever();

  // `NothingCounts` too, and it names the jobs that were asked.
  expectTypeOf<Errors.NothingCounts["_tag"]>().toEqualTypeOf<"NothingCounts">();
  expectTypeOf<Errors.NothingCounts["jobs"]>().toEqualTypeOf<
    readonly [Build.JobName, ...Array<Build.JobName>]
  >();
  expectTypeOf<
    Extract<Errors.CiRefused["reason"] | Errors.CiUnavailable["reason"], Errors.NothingCounts>
  >().toBeNever();

  expectTypeOf<Errors.CiRefused["reason"]>().toEqualTypeOf<AdmissionRefused | TooBig | IdReused>();
  expectTypeOf<Errors.CiUnavailable["reason"]>().toEqualTypeOf<
    Unreachable | StorageFailed | BadRow | Errors.HostError | RevisionConflict
  >();
  expectTypeOf<Errors.CiRefused["_tag"]>().toEqualTypeOf<"CiRefused">();
  expectTypeOf<Errors.CiUnavailable["_tag"]>().toEqualTypeOf<"CiUnavailable">();

  // The cause is typed as the reason, so a caller reads `cause._tag` with no cast.
  expectTypeOf(refusal.cause).toEqualTypeOf<Errors.CiRefused["reason"]>();
  expectTypeOf(unavailable.cause).toEqualTypeOf<Errors.CiUnavailable["reason"]>();

  // A reason is caught by its tag, and the error stays for the other reasons.
  const handled = Effect.fail(refusal).pipe(
    Effect.catchReason("CiRefused", "IdReused", () => Effect.succeed("again")),
  );

  expectTypeOf(handled).toEqualTypeOf<Effect.Effect<string, Errors.CiRefused>>();
};

it("T1 type: apply answers a Result of UnknownClass or NoSuchBuild, Read.build is a Read of a Build, a request id is an entry id, and a plain string, an entry id, an empty jobs list and an undefined one do not compile; Build is exactly the five states, Verdict is Passed or Failed, Ending adds Canceled, Read.slots is a Read of Slots that never fails, a plain number is no ending number and a canceler is only person", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(valueTypes).toBeFunction();
});

it("T2 type: Values has exactly classes, slots, jobs and conflicts, a literal and a variable compile, a slot count widens to a number, and a plain number slot count and a missing jobs do not", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(settingTypes).toBeFunction();
});

it("T3 type: the reasons of CiRefused and CiUnavailable are exactly the plan's unions, each cause is typed as its reason, and catchReason of IdReused compiles; BuildCanceled and NothingCounts are each their own error, never a reason", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(errorTypes).toBeFunction();
});
