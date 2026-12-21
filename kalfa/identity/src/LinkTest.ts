// The laws of the link flow, LK1 to LK8, exported by the `/test` entry point as `linkLaws`. A runner gives the same `AccountsSubject` the account laws take,
// so a site's adapter runs the whole flow too. Each run starts a new membership log in memory with the changes of its class, scripts what the site answers,
// and runs `link` with the device's key, watching every value, span and log line, how the run ended, how many times the device signed, how many times the
// site was asked, and every change the log kept. Every class of the plan is reached in every run; the draw varies the keys, the ids, the times and the token.
import { describe, expect, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Predicate,
  Redacted,
  Ref,
  Stream,
} from "effect";

import { displays, secretForms, showsAny, spanText } from "./Accounts.test-support.ts";
import { Accounts } from "./Accounts.ts";
import type { AccountsSubject, Scripted } from "./AccountsTest.ts";
import { Device } from "./Device.ts";
import type { DeviceUnavailable } from "./Errors.ts";
import type { Site } from "./Ids.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import {
  type Broken,
  brokenMembership,
  countingDevice,
  deviceFailures,
  keptTexts,
  type LinkRun,
  linkRunTexture,
  linkWorld,
  type LinkWorld,
  revokeOfDevice,
  type Start,
  startClear,
  startsBefore,
  startsPassing,
  startTaken,
} from "./Link.test-support.ts";
import { link, type Linking } from "./Linking.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { SuiteOptions } from "./MembershipTest.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type { Project } from "./Project.ts";
import type { Signed } from "./Signed.ts";

/** How a run's site is bent: it submits a change on the show (d2), or shows and then never answers (f). */
type SiteBend =
  | { readonly _: "submitOnShow"; readonly signed: Signed }
  | { readonly _: "hangAfterShow" };

/** One run: where it starts, what the site answers, and how the site, the device and the membership are bent. */
interface Case {
  readonly start: Start;
  readonly answers: ReadonlyArray<Scripted>;
  readonly site?: SiteBend;
  readonly device?: DeviceUnavailable;
  readonly membership?: Broken;
}

/** What one run did. */
interface Ran {
  readonly values: ReadonlyArray<Linking>;
  readonly exit: Exit.Exit<void, unknown>;
  readonly spans: ReadonlyArray<string>;
  readonly linkSpans: ReadonlyArray<ReadonlyMap<string, unknown>>;
  readonly logs: ReadonlyArray<string>;
  readonly signs: number;
  readonly asks: number;
  /** The changes the log kept before the flow ran, and after. */
  readonly before: ReadonlyArray<{ readonly body: string; readonly key: string }>;
  readonly after: ReadonlyArray<{ readonly body: string; readonly key: string }>;
  /** The project the log holds after the run, read by a membership of its own. */
  readonly project: Option.Option<Project>;
}

/** How a run ended, as plain data: `ended`, `interrupted`, `died`, or the failure's tag and reason. */
const endOf = (exit: Exit.Exit<void, unknown>): unknown => {
  if (Exit.isSuccess(exit)) {
    return "ended";
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return "interrupted";
  }

  return Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => `died: ${Cause.pretty(exit.cause)}`,
    onSome: (error) =>
      Predicate.hasProperty(error, "_tag")
        ? {
            _tag: error._tag,
            reason:
              Predicate.hasProperty(error, "reason") && Predicate.isString(error.reason)
                ? error.reason
                : "-",
          }
        : "failed otherwise",
  });
};

/** The changes a run kept: those after the ones it started with. */
const added = (ran: Ran) => ran.after.slice(ran.before.length);

/** The kept `linked` changes a run added. */
const addedLinks = (ran: Ran) => added(ran).filter(({ body }) => body.includes('"_tag":"linked"'));

/**
 * Runs the link laws, LK1 to LK8, on a subject: the flow over its site, a membership log in memory and a stand-in device.
 *
 * @category laws
 */
export const linkLaws = <R, E>(
  name: string,
  subject: AccountsSubject<R, E>,
  options: SuiteOptions,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const site: Site = subject.site;

  /** The service a run's flow sees: the subject's site, counted and bent as the case says. */
  const bent = (
    inner: Accounts["Service"],
    asks: Ref.Ref<number>,
    membership: Membership["Service"],
    bend: SiteBend | undefined,
  ): Accounts["Service"] => {
    const counted = Stream.unwrap(
      Effect.as(
        Ref.update(asks, (count) => count + 1),
        inner.authorize,
      ),
    );

    switch (bend?._) {
      case undefined:
        return { site: inner.site, authorize: counted };
      case "submitOnShow":
        return Accounts.make({
          site: inner.site,
          authorize: counted.pipe(
            Stream.tap((value) =>
              value._tag === "show" ? Effect.orDie(membership.submit(bend.signed)) : Effect.void,
            ),
          ),
        });
      case "hangAfterShow":
        return Accounts.make({
          site: inner.site,
          authorize: Stream.concat(Stream.take(counted, 1), Stream.never),
        });
    }
  };

  /** Builds one run: the log with the case's changes, the site scripted, the device and the membership; gives what the flow needs, and the counters. */
  const prepare = (one: Case) =>
    Effect.gen(function* () {
      const log = yield* MemoryLog.make;
      const real = yield* Effect.provideService(Membership.make, MembershipLog, log);

      for (const signed of one.start.signed) {
        yield* Effect.orDie(real.submit(signed));
      }

      for (const answer of one.answers) {
        yield* subject.script(answer);
      }

      const asks = yield* Ref.make(0);
      const { device, signs } = yield* countingDevice(one.start.device, one.device);
      const membership = brokenMembership(real, one.membership);
      const accounts = bent(yield* Accounts, asks, real, one.site);
      const before = yield* keptTexts(log);

      return { log, real, asks, signs, device, membership, accounts, before };
    });

  /** One run of `link`, to its end. */
  const linkOnce = (one: Case) =>
    Effect.gen(function* () {
      const values: Array<Linking> = [];
      const ready = yield* prepare(one);
      const watching = yield* watched(
        Stream.runForEach(link, (value) => Effect.sync(() => values.push(value))).pipe(
          Effect.provideService(Accounts, ready.accounts),
          Effect.provideService(Membership, ready.membership),
          Effect.provideService(Device, ready.device),
        ),
      );

      return {
        values,
        exit: watching.exit,
        spans: watching.spans.map(spanText),
        linkSpans: watching.spans
          .filter((span) => span.name === "identity.link")
          .map((span) => span.attributes),
        logs: watching.logs,
        signs: yield* Ref.get(ready.signs),
        asks: yield* Ref.get(ready.asks),
        before: ready.before,
        after: yield* keptTexts(ready.log),
        project: yield* Effect.orDie(ready.real.view),
      } satisfies Ran;
    }).pipe(Effect.provide(subject.accounts));

  const authorizeOf = (world: LinkWorld, drawn: LinkRun): Scripted => ({
    _tag: "authorize",
    id: world.fresh,
    token: drawn.token,
  });

  /** The site's refusals, each with a label, the scripted answer and its failure. */
  const REFUSALS: ReadonlyArray<{
    readonly kind: string;
    readonly answer: Scripted;
    readonly tag: string;
    readonly reason: string;
  }> = [
    { kind: "deny", answer: { _tag: "deny" }, tag: "NotAuthorized", reason: "denied" },
    { kind: "expire", answer: { _tag: "expire" }, tag: "NotAuthorized", reason: "expired" },
    {
      kind: "unreachable",
      answer: { _tag: "unreachable" },
      tag: "AccountsUnavailable",
      reason: "unreachable",
    },
    {
      kind: "rateLimited",
      answer: { _tag: "rateLimited" },
      tag: "AccountsUnavailable",
      reason: "rateLimited",
    },
    ...(["switchedOff", "unknownApp", "unexpected"] as const).map((reason) => ({
      kind: `refuse ${reason}`,
      answer: { _tag: "refuse", reason } as const,
      tag: "AppRefused",
      reason,
    })),
  ];

  /** (d1) to (d5), each with the failure it must end with. */
  const laterCases = (world: LinkWorld, drawn: LinkRun) => {
    const clear = startClear(world);
    const authorize = authorizeOf(world, drawn);

    return [
      {
        cls: "(d1)",
        one: { start: startTaken(world, site), answers: [authorize] },
        end: { _tag: "ChangeRefused", reason: "AccountKnown" },
        asked: true,
      },
      {
        cls: "(d2)",
        one: {
          start: clear,
          answers: [authorize],
          site: { _: "submitOnShow", signed: revokeOfDevice(world) },
        },
        end: { _tag: "ChangeRefused", reason: "KeyOut" },
        asked: true,
      },
      ...deviceFailures.map((failure) => ({
        cls: `(d3) ${failure.reason}`,
        one: { start: clear, answers: [authorize], device: failure },
        end: { _tag: "DeviceUnavailable", reason: failure.reason },
        asked: true,
      })),
      {
        cls: "(d4)",
        one: { start: clear, answers: [authorize], membership: "submit" },
        end: { _tag: "IdentityUnavailable", reason: "-" },
        asked: true,
      },
      {
        cls: "(d5)",
        one: { start: clear, answers: [], membership: "view" },
        end: { _tag: "IdentityUnavailable", reason: "-" },
        asked: false,
      },
    ] satisfies ReadonlyArray<{
      readonly cls: string;
      readonly one: Case;
      readonly end: unknown;
      readonly asked: boolean;
    }>;
  };

  describe(`${name}: the laws of the link flow`, () => {
    // LK1. Plant: submit the account the site gave with `id + 1`; sign with the project's first key in place of the device's.
    it.effect.prop(
      "LK1 linked: for a device key whose human has no link on the site, the run gives one show, then one linked with the subject's site, the drawn id and the revision submit gave; the log keeps exactly one more change, a linked of that account signed by the device's key; behind(account) is then the device's human",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);

          for (const begin of startsPassing(world, site)) {
            const label = `${begin.cls} ${begin.note}`;
            const ran = yield* linkOnce({ start: begin, answers: [authorizeOf(world, drawn)] });
            const last = ran.values.at(-1);

            expect(endOf(ran.exit), `${label}: it ends`).toBe("ended");
            expect(
              ran.values.map((value) => value._tag),
              `${label}: one show, then one linked`,
            ).toEqual(["show", "linked"]);
            expect(
              last?._tag === "linked" ? { ...last.account, revision: last.revision } : undefined,
              `${label}: the account, and the revision it was kept at`,
            ).toEqual({ site, id: world.fresh, revision: ran.after.length });
            expect(added(ran), `${label}: one more kept change, signed by the device`).toEqual([
              {
                body: `${JSON.stringify({ _tag: "linked", project: world.ctx.project, account: { site, id: world.fresh } })}\n`,
                key: begin.device.key,
              },
            ]);

            expect(
              Option.flatMap(ran.project, (project) => project.behind({ site, id: world.fresh })),
              `${label}: the device's human is behind the account`,
            ).toEqual(begin.human);
            expect(Option.isSome(begin.human), `${label}: the device has a human`).toBe(true);
          }
        }),
      run,
    );

    // LK2. Plant: drop the `checkLink` line: (c3) and (c5) ask the site.
    it.effect.prop(
      "LK2 refused before the site: (c1) to (c5) each fail ChangeRefused with its reason, and (d5), a view that fails, fails IdentityUnavailable; the site is never asked, nothing is signed, nothing is kept and nothing is given",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);
          const refusedCases: ReadonlyArray<{
            readonly label: string;
            readonly one: Case;
            readonly end: unknown;
          }> = [
            ...startsBefore(world, site).flatMap((begin) =>
              Option.match(begin.refused, {
                onNone: () => [],
                onSome: (reason) => [
                  {
                    label: `${begin.cls} ${begin.note}`,
                    one: { start: begin, answers: [] },
                    end: { _tag: "ChangeRefused", reason },
                  },
                ],
              }),
            ),
            ...laterCases(world, drawn)
              .filter(({ asked }) => !asked)
              .map(({ cls, one, end }) => ({ label: cls, one, end })),
          ];

          expect(refusedCases.length, "every class before the site is tried").toBe(7);

          for (const { label, one, end } of refusedCases) {
            const ran = yield* linkOnce(one);

            expect(endOf(ran.exit), `${label}: the failure`).toEqual(end);
            expect(ran.asks, `${label}: the site is never asked`).toBe(0);
            expect(ran.signs, `${label}: nothing signed`).toBe(0);
            expect(added(ran), `${label}: nothing kept`).toEqual([]);
            expect(ran.values, `${label}: nothing given`).toEqual([]);
          }
        }),
      run,
    );

    // LK3. Plants: catch `NotAuthorized` and ask the site once more (the second ask has nothing scripted and dies); in `link`, `Effect.orDie` on
    // `AppRefused`; in `answerOf`, give `_tag` for `AppRefused` (LK7 reads the reason).
    it.effect.prop(
      "LK3 the site's refusals pass through: deny and expire fail NotAuthorized with reason denied and expired, unreachable and rateLimited fail AccountsUnavailable with reason unreachable and rateLimited, and a refuse of our app fails AppRefused with its reason, switchedOff, unknownApp or unexpected; each with the subject's site; the site is asked once, nothing is signed, nothing is kept and no linked is given",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);

          for (const { kind, answer, tag, reason } of REFUSALS) {
            const ran = yield* linkOnce({ start: startClear(world), answers: [answer] });

            expect(endOf(ran.exit), `${kind}: the failure`).toEqual({ _tag: tag, reason });
            expect(
              Exit.isFailure(ran.exit)
                ? Option.map(Cause.findErrorOption(ran.exit.cause), (error) =>
                    Predicate.hasProperty(error, "site") ? error.site : undefined,
                  )
                : Option.none(),
              `${kind}: the subject's site`,
            ).toEqual(Option.some(site));
            expect(ran.asks, `${kind}: asked once`).toBe(1);
            expect(ran.signs, `${kind}: nothing signed`).toBe(0);
            expect(added(ran), `${kind}: nothing kept`).toEqual([]);
            expect(
              ran.values.filter((value) => value._tag === "linked"),
              `${kind}: no linked`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // LK4. Plant: give `linked` before submitting, so a refused run still gave one.
    it.effect.prop(
      "LK4 refused at submit: (d1), an account another human links, fails ChangeRefused AccountKnown, and (d2), the device's key revoked while the person is on the site, fails ChangeRefused KeyOut; each after one show and no linked, and no linked is kept",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);

          for (const { cls, one, end } of laterCases(world, drawn).slice(0, 2)) {
            const ran = yield* linkOnce(one);

            expect(endOf(ran.exit), `${cls}: the failure`).toEqual(end);
            expect(
              ran.values.map((value) => value._tag),
              `${cls}: one show, no linked`,
            ).toEqual(["show"]);
            expect(addedLinks(ran), `${cls}: no linked kept`).toEqual([]);
          }
        }),
      run,
    );

    // LK5. Plant: `Effect.orDie` on the sign: (d3) dies in place of failing.
    it.effect.prop(
      "LK5 the device's and the membership's failures are typed and pass through: (d3), the device missing its key and its key store failing, fails DeviceUnavailable with reason missing and failed, (d4), a submit that fails, and (d5), a view that fails, fail IdentityUnavailable; nothing is kept",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);

          for (const { cls, one, end } of laterCases(world, drawn).slice(2)) {
            const ran = yield* linkOnce(one);

            expect(endOf(ran.exit), `${cls}: the failure`).toEqual(end);
            expect(added(ran), `${cls}: nothing kept`).toEqual([]);
          }
        }),
      run,
    );

    // LK6. Plant: annotate the span with the code's value; in the memory adapter, log the token at debug inside `accountFor`.
    it.effect.prop(
      "LK6 no token, code or address escapes: for every kind of site answer on (c7), each refuse of our app among them, and for (d1) to (d4), the scripted token, whole, encoded or any 12 characters of it, is in no span, log line, value the run gives, failure however it is shown, or kept change; the code and the address are in no span or log line; and a show prints its code as redacted however it is shown",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);
          const held = authorizeOf(world, drawn);
          const cases: ReadonlyArray<{ readonly label: string; readonly one: Case }> = [
            { label: "(c7) authorize", one: { start: startClear(world), answers: [held] } },
            // A refusal is scripted ahead of an authorize of the drawn token, so the site holds the token while it refuses.
            ...REFUSALS.map(({ kind, answer }) => ({
              label: `(c7) ${kind}`,
              one: { start: startClear(world), answers: [answer, held] },
            })),
            ...laterCases(world, drawn)
              .filter(({ asked }) => asked)
              .map(({ cls, one }) => ({ label: cls, one })),
          ];
          const tokens = secretForms(drawn.token);

          for (const { label, one } of cases) {
            const ran = yield* linkOnce(one);
            const failures = Exit.isFailure(ran.exit)
              ? [...displays(Cause.squash(ran.exit.cause)), Cause.pretty(ran.exit.cause)]
              : [];
            const kept = ran.after.flatMap(({ body }) => [body]);

            // Every case but an unreachable site shows its code: a run that never got there tells nothing. A site may refuse our app before its show or
            // after, so a refuse is held to neither.
            if (!label.startsWith("(c7) refuse ")) {
              expect(
                ran.values.some((value) => value._tag === "show"),
                `${label}: the site showed its code`,
              ).toBe(label !== "(c7) unreachable");
            }

            expect(
              showsAny(
                [...ran.spans, ...ran.logs, ...ran.values.flatMap(displays), ...failures, ...kept],
                tokens,
              ),
              `${label}: no token`,
            ).toEqual([]);

            for (const value of ran.values) {
              if (value._tag !== "show") {
                continue;
              }

              const code = Redacted.isRedacted(value.code)
                ? Redacted.value(value.code)
                : String(value.code);

              expect(code.length, `${label}: a code is shown`).toBeGreaterThan(0);
              expect(
                showsAny([...ran.spans, ...ran.logs], [code, value.address]),
                `${label}: no code or address in a span or a log line`,
              ).toEqual([]);
              expect(
                showsAny([...displays(value), ...failures], [code]),
                `${label}: the show prints no code`,
              ).toEqual([]);
              expect(String(value.code), `${label}: the code prints as redacted`).toBe(
                "<redacted>",
              );
            }
          }
        }),
      run,
    );

    // LK7. Plant: name the span per value inside `mapEffect`, so a linked run has two; put the account on a refused (d1) run.
    it.effect.prop(
      "LK7 one span per run: every run, linked or not, makes exactly one identity.link span, with the subject's site, the answer (linked, the failure's reason, or DeviceUnavailable and IdentityUnavailable by tag), and the account's number and the revision only when linked",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);
          const authorize = authorizeOf(world, drawn);
          const cases: ReadonlyArray<{
            readonly label: string;
            readonly one: Case;
            readonly answer: string;
          }> = [
            ...startsBefore(world, site).map((begin) => ({
              label: `${begin.cls} ${begin.note}`,
              one: { start: begin, answers: Option.isNone(begin.refused) ? [authorize] : [] },
              answer: Option.getOrElse(begin.refused, () => "linked"),
            })),
            ...REFUSALS.map(({ kind, answer, reason }) => ({
              label: kind,
              one: { start: startClear(world), answers: [answer] },
              answer: reason,
            })),
            ...laterCases(world, drawn).map(({ cls, one, end }) => ({
              label: cls,
              one,
              answer: end._tag === "ChangeRefused" ? end.reason : end._tag,
            })),
          ];

          for (const { label, one, answer } of cases) {
            const ran = yield* linkOnce(one);
            const linked = ran.values.find((value) => value._tag === "linked");

            expect(ran.linkSpans.length, `${label}: one identity.link span`).toBe(1);
            expect(
              ["site", "answer", "account", "revision"].map((key) =>
                ran.linkSpans[0]?.get(`kalfa.identity.${key}`),
              ),
              `${label}: its attributes`,
            ).toEqual([
              site,
              answer,
              answer === "linked" ? world.fresh : undefined,
              linked?._tag === "linked" ? linked.revision : undefined,
            ]);
            expect(
              answer !== "linked" || linked !== undefined,
              `${label}: a linked run gave its link`,
            ).toBe(true);
          }
        }),
      run,
    );

    // LK8. Plant: make the stream uninterruptible from the show on, so the interrupt waits for ever (the law's timeout fails it).
    it.effect.prop(
      "LK8 an interrupt after the show stops everything: a site that shows and never answers, interrupted once the show is given, ends the run interrupted; the device signed nothing and nothing is kept",
      { drawn: linkRunTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = linkWorld(drawn.scene, drawn.draw);
          const ready = yield* prepare({
            start: startClear(world),
            answers: [authorizeOf(world, drawn)],
            site: { _: "hangAfterShow" },
          });
          const shown = yield* Deferred.make<void>();
          const fiber = yield* Stream.runForEach(link, (value) =>
            value._tag === "show" ? Deferred.succeed(shown, undefined) : Effect.void,
          ).pipe(
            Effect.provideService(Accounts, ready.accounts),
            Effect.provideService(Membership, ready.membership),
            Effect.provideService(Device, ready.device),
            Effect.forkChild,
          );

          // A run that ends before its show is no run of this law.
          yield* Effect.raceFirst(
            Deferred.await(shown),
            Effect.andThen(
              Fiber.await(fiber),
              Effect.die(new Error("the run ended before its show")),
            ),
          );

          const exit = yield* Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)));

          expect(endOf(exit), "the run ends interrupted").toBe("interrupted");
          expect(yield* Ref.get(ready.signs), "nothing signed").toBe(0);
          expect(yield* keptTexts(ready.log), "nothing kept").toEqual(ready.before);
        }).pipe(Effect.provide(subject.accounts)),
      run,
    );
  });
};
