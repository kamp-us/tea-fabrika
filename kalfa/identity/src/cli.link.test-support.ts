// What the laws of `kalfa identity link <site>` share: the host `Command.runWith` asks for, and one run of the command on a memory site named for the run,
// a membership log in memory holding the changes of a class (Link.test-support.ts), and a stand-in device. A run reads the lines the command wrote from
// `TestConsole`, what it reported from `TestDiagnostics`, every span and log line, how many times each site was asked, and every value the site gave.
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import {
  Arbitrary,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Ref,
  Stdio,
  Stream,
  Terminal,
} from "effect";
import { Command } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import { TestConsole } from "effect/testing";

import { spanText } from "./Accounts.test-support.ts";
import { Accounts, type Authorizing } from "./Accounts.ts";
import type { Scripted } from "./AccountsTest.ts";
import { command } from "./cli.ts";
import { Device } from "./Device.ts";
import type { DeviceUnavailable } from "./Errors.ts";
import { Site } from "./Ids.ts";
import { between, watched } from "./Keys.test-support.ts";
import {
  type Broken,
  brokenMembership,
  countingDevice,
  keptTexts,
  type Start,
} from "./Link.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as Memory from "./Memory.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type { Signed } from "./Signed.ts";

/** What `Command.runWith` asks of its host, none of which the command may use: a file system that does nothing, paths, the streams, a terminal and a spawner. */
const host = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(
    Terminal.Terminal,
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die("unused"),
      readInput: Effect.die("unused"),
      readLine: Effect.die("unused"),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die("unused")),
  ),
);

/** One run of the command: where it starts, the site it is built with, what that site answers, and how the device and the membership are bent. */
export interface CliCase {
  readonly start: Start;
  readonly site: Site;
  /** The sites the command knows beside the run's own: each asks nothing, and counts how often it is asked. */
  readonly others?: ReadonlyArray<Site>;
  readonly answers: ReadonlyArray<Scripted>;
  readonly device?: DeviceUnavailable;
  readonly membership?: Broken;
  /** The site shows, then never answers: a run that is interrupted once the show is printed. */
  readonly hang?: boolean;
  /** A change the site submits to the membership log as it shows: the revoke of (d2). */
  readonly revokeOnShow?: Signed;
}

/** Everything a run is built from, before the command runs: the command and what it needs, the log and the counters. */
const prepare = (one: CliCase) =>
  Effect.gen(function* () {
    const log = yield* MemoryLog.make;
    const membership = yield* Effect.provideService(Membership.make, MembershipLog, log);

    for (const signed of one.start.signed) {
      yield* Effect.orDie(membership.submit(signed));
    }

    for (const answer of one.answers) {
      yield* Memory.MemorySite.use((memory) => memory.script(answer));
    }

    const asks = yield* Ref.make(0);
    const shown: Array<Authorizing> = [];
    const inner = yield* Accounts;
    const revoke = one.revokeOnShow;
    const counted = Stream.unwrap(
      Effect.as(
        Ref.update(asks, (count) => count + 1),
        inner.authorize,
      ),
    ).pipe(
      Stream.tap((value) => Effect.sync(() => shown.push(value))),
      Stream.tap((value) =>
        value._tag === "show" && revoke !== undefined
          ? Effect.orDie(membership.submit(revoke))
          : Effect.void,
      ),
    );
    const own = Accounts.make({
      site: inner.site,
      authorize: one.hang === true ? Stream.concat(Stream.take(counted, 1), Stream.never) : counted,
    });
    const others = (one.others ?? []).map(
      (site) =>
        [
          site,
          Layer.succeed(Accounts)({
            site,
            authorize: Stream.unwrap(
              Effect.as(
                Ref.update(asks, (count) => count + 1),
                Stream.empty,
              ),
            ),
          }),
        ] as const,
    );
    const sites = new Map([[inner.site, Layer.succeed(Accounts)(own)] as const, ...others]);
    const { device, signs } = yield* countingDevice(one.start.device, one.device);
    const before = yield* keptTexts(log);

    return {
      identity: command({ sites }),
      needs: Layer.mergeAll(
        host,
        TestDiagnostics.layer,
        Layer.succeed(Membership)(brokenMembership(membership, one.membership)),
        Layer.succeed(Device)(device),
      ),
      log,
      asks,
      signs,
      shown,
      before,
    };
  }).pipe(Effect.provide(Memory.accounts(one.site)));

/** Every line some console calls wrote, a line holding a raw line break counted as two. */
const linesOf = (calls: ReadonlyArray<unknown>): ReadonlyArray<string> =>
  calls.flatMap((line) => String(line).split(/\r\n|\n|\r/u));

/** Runs `identity ...args` on a case to its end: how it ended, what it wrote and reported, every span and log line, and what it kept. */
export const runCli = (one: CliCase, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const ready = yield* prepare(one);
    const logs = (yield* TestConsole.logLines).length;
    const errors = (yield* TestConsole.errorLines).length;
    const watching = yield* watched(
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Command.runWith(ready.identity, { version: "0.0.0" })(args),
        );

        return { exit, reported: yield* TestDiagnostics.reported };
      }).pipe(Effect.provide(ready.needs)),
    );
    const ran = yield* watching.exit;

    return {
      exit: ran.exit,
      reported: ran.reported,
      printed: linesOf((yield* TestConsole.logLines).slice(logs)),
      written: linesOf((yield* TestConsole.errorLines).slice(errors)),
      spans: watching.spans.map(spanText),
      logs: watching.logs,
      asks: yield* Ref.get(ready.asks),
      signs: yield* Ref.get(ready.signs),
      shown: ready.shown,
      added: (yield* keptTexts(ready.log)).slice(ready.before.length),
    };
  });

/**
 * Runs `identity link <site>` on a case whose site shows and never answers, and interrupts it once its first two lines are printed: how it ended, what it
 * wrote and reported, and what it kept.
 */
export const runInterrupted = (one: CliCase) =>
  Effect.gen(function* () {
    const ready = yield* prepare({ ...one, hang: true });

    return yield* Effect.gen(function* () {
      const logs = (yield* TestConsole.logLines).length;
      const fiber = yield* Effect.forkChild(
        Command.runWith(ready.identity, { version: "0.0.0" })(["link", one.site]),
      );

      // The command prints its two lines as it takes the show; it then waits on the site for ever.
      for (
        let tries = 0;
        tries < 1000 && (yield* TestConsole.logLines).length - logs < 2;
        tries++
      ) {
        yield* Effect.yieldNow;
      }

      const exit = yield* Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber));

      return {
        exit,
        reported: yield* TestDiagnostics.reported,
        printed: linesOf((yield* TestConsole.logLines).slice(logs)),
        signs: yield* Ref.get(ready.signs),
        shown: ready.shown,
        added: (yield* keptTexts(ready.log)).slice(ready.before.length),
      };
    }).pipe(Effect.provide(ready.needs));
  });

// ---- the site argument

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

/** Some lowercase letters, `minLength` to `maxLength` of them. */
const lowers = (minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(between(0, LOWER.length - 1), { minLength, maxLength }).pipe(
    Arbitrary.map((drawn) => drawn.map((index) => LOWER[index]).join("")),
  );

/**
 * (e1): text that is no site name, each of its four kinds: an upper-case letter in it, a leading digit, 33 characters, and nothing at all.
 */
export const notASite = Arbitrary.all({
  word: lowers(1, 20),
  digit: between(0, 9),
  at: between(0, 19),
}).pipe(
  Arbitrary.map(({ word, digit, at }) => {
    const cut = Math.min(at, word.length - 1);

    return [
      {
        kind: "an upper-case letter",
        text: `${word.slice(0, cut)}${word.charAt(cut).toUpperCase()}${word.slice(cut + 1)}`,
      },
      { kind: "a leading digit", text: `${digit}${word}` },
      { kind: "33 characters", text: `a${word.repeat(40).slice(0, 32)}` },
      { kind: "nothing", text: "" },
    ] as const;
  }),
);

/** (e2): a site name the command does not know: a valid name that is none of the sites it was given. */
export const unknownSite = lowers(1, 32).pipe(
  Arbitrary.map((text) => Site.make(`z${text}`.slice(0, 32))),
);
