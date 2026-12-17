// What the core's own laws of Membership share about logs: stand-ins over the memory log that fail, fail a few times, count their reads, hold a change a
// project refuses, answer the wrong revision or conflict every time. Only these laws use them, never `/test`, so this file may name the Ledger's three error
// classes (decision 0091). A cause is a drawn text that is never shown.
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Cause, Effect, Exit, Redacted, Result, Schema } from "effect";

import { IdentityUnavailable } from "./Errors.ts";
import { Revision } from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog, RevisionConflict } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type { Signed } from "./Signed.ts";

type Failure = Unreachable | StorageFailed | BadRow;

/** The classes of (u), in order. */
export const FAILURE_TAGS = ["Unreachable", "StorageFailed", "BadRow"] as const;

/** (u): one failure of each class, each with a cause made from a drawn text. */
export const failures = (
  text: string,
): ReadonlyArray<{ readonly tag: string; readonly failure: Failure }> => [
  { tag: "Unreachable", failure: new Unreachable({ cause: Redacted.make(new Error(text)) }) },
  { tag: "StorageFailed", failure: new StorageFailed({ cause: Redacted.make(new Error(text)) }) },
  { tag: "BadRow", failure: new BadRow({ cause: Redacted.make(new Error(text)) }) },
];

/** The calls of the port. */
export const CALLS = ["read", "append", "wait"] as const;

type Call = (typeof CALLS)[number];

/** How many times each call of a stand-in ran, and the `after` of every read. */
interface Counts {
  read: number;
  append: number;
  wait: number;
  readonly afters: Array<number>;
}

export const counts = (): Counts => ({ read: 0, append: 0, wait: 0, afters: [] });

/** A log over `inner` that counts its calls and fails `call` with `failure` while `failing` says so. */
export const failingLog = (
  inner: MembershipLog["Service"],
  call: Call | undefined,
  failure: Failure,
  counted: Counts,
  failing: (count: number) => boolean = () => true,
): MembershipLog["Service"] => {
  const fails = (which: Call): boolean => {
    counted[which] += 1;

    return which === call && failing(counted[which]);
  };

  const unavailable = Effect.suspend(() =>
    Effect.fail(new IdentityUnavailable({ reason: failure })),
  );

  return MembershipLog.of({
    read: (after) =>
      Effect.suspend(() => {
        counted.afters.push(after);

        return fails("read") ? unavailable : inner.read(after);
      }),
    append: (kept, expected) =>
      Effect.suspend(() => (fails("append") ? unavailable : inner.append(kept, expected))),
    wait: (after) => Effect.suspend(() => (fails("wait") ? unavailable : inner.wait(after))),
  });
};

/** A new memory log and a service over a stand-in made from it. */
export const serviceOver = (wrap: (inner: MembershipLog["Service"]) => MembershipLog["Service"]) =>
  Effect.gen(function* () {
    const inner = yield* MemoryLog.make;
    const membership = yield* Membership.make.pipe(
      Effect.provideService(MembershipLog, wrap(inner)),
    );

    return { inner, membership };
  });

/** (b1): a memory log that already holds `good`, then `bad`, which a project refuses: the log checks nothing, so it keeps what it is given. */
export const brokenLog = (good: ReadonlyArray<Signed>, bad: Signed) =>
  Effect.gen(function* () {
    const log = yield* MemoryLog.make;

    for (const [index, signed] of [...good, bad].entries()) {
      yield* log.append(new Kept({ signed, keptAt: 0 }), Revision.make(index));
    }

    return log;
  });

/** (b2): a log whose append keeps the change and answers a revision `off` away from the right one. */
export const wrongRevisionLog = (
  inner: MembershipLog["Service"],
  off: number,
): MembershipLog["Service"] =>
  MembershipLog.of({
    ...inner,
    append: (kept, expected) =>
      inner
        .append(kept, expected)
        .pipe(Effect.map((revision) => Revision.make(Math.max(0, revision + off)))),
  });

/** (b8): a log whose append answers `RevisionConflict` for its first `times` calls, keeping nothing, then appends. */
export const conflictingLog = (
  inner: MembershipLog["Service"],
  times: number,
  counted: Counts,
): MembershipLog["Service"] =>
  MembershipLog.of({
    ...inner,
    append: (kept, expected) =>
      Effect.suspend(() => {
        counted.append += 1;

        return counted.append <= times
          ? Effect.fail(new RevisionConflict({ expected, actual: Revision.make(expected + 1) }))
          : inner.append(kept, expected);
      }),
  });

/** The typed failure of an exit, or undefined. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

const isUnavailable = Schema.is(IdentityUnavailable);

/** The `IdentityUnavailable` an exit failed with, or undefined. */
export const unavailability = <A, E>(exit: Exit.Exit<A, E>): IdentityUnavailable | undefined => {
  const found = failureOf(exit);

  return isUnavailable(found) ? found : undefined;
};

/** The message of the one defect an exit died with, or undefined. */
export const defectMessage = <A, E>(exit: Exit.Exit<A, E>): string | undefined => {
  if (Exit.isSuccess(exit) || Cause.hasFails(exit.cause)) {
    return undefined;
  }

  const found = Cause.findDefect(exit.cause);

  return Result.isSuccess(found) && found.success instanceof Error
    ? found.success.message
    : undefined;
};
