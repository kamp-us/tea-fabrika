// F6, F7 and F8: the credential slot, its secrets and the fetch's span. One group of the laws of fetch: Fetch.test-support.ts's `suite` runs it last.

import { it, expect } from "@effect/vitest";
import { Effect, Option, Logger, References, Cause, Result, Predicate } from "effect";

import { credentialArb, CREDENTIAL_CLASSES, credentialFrom } from "./Credential.test-support.ts";
import * as Credentials from "./Credentials.ts";
import {
  fetchCarrier,
  call,
  EMPTY,
  refsOfFolders,
  shown,
  eachAttempt,
  remoteFor,
  found,
} from "./Fetch.carrier.test-support.ts";
import { recorder, remoteText, NOWHERE, type FetchSubject } from "./Fetch.subject.test-support.ts";
import { textureArb } from "./History.test-support.ts";
import { failed, traced, expectNamedSpan } from "./Laws.test-support.ts";
import * as Remote from "./Remote.ts";
import { expectFailure } from "./Repository.test-support.ts";
import type { Laws } from "./SharedChecks.test-support.ts";

export const credentials: Laws<FetchSubject> = (subject, run) => {
  // Plant: ask the slot once per layer (`Effect.cached`), so two fetches give one ask, F6 red; ask with the name text, red; fetch first and then ask,
  // so a failing slot leaves the store changed, red.
  it.effect.prop(
    "F6 the slot is asked once on every fetch with the URL: two fetches give two asks, each holding the URL of the remote (the configured one for a name); a slot that fails gives NoCredential, and the repository is as it was",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const scenario = carrier.scenarios.plain;
        const under = "refs/heads/main";

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(scenario.remote, scenario.local, scenario.settings);
            const slot = yield* recorder(Option.none());

            yield* call(seeded, seeded.named, under, slot.layer);
            expect(yield* slot.asked, "one fetch, one ask, with the configured URL").toEqual([
              seeded.configured,
            ]);

            yield* call(seeded, seeded.named, under, slot.layer);
            expect(yield* slot.asked, "two fetches, two asks").toEqual([
              seeded.configured,
              seeded.configured,
            ]);

            for (const url of seeded.urls) {
              yield* call(seeded, url, under, slot.layer);
            }

            expect(yield* slot.asked, "a URL is asked as it is").toEqual([
              seeded.configured,
              seeded.configured,
              ...seeded.urls.map(remoteText),
            ]);
          }),
        );

        // A repository that holds none of the remote's history, so a fetch that ran before the slot failed would have left objects in it.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(scenario.remote, EMPTY, scenario.settings);
            const refusing = yield* recorder("fails");
            const before = yield* seeded.fingerprint;
            const folders = yield* refsOfFolders(seeded);
            const error = yield* failed(
              call(seeded, seeded.named, under, refusing.layer),
              "a failing slot",
            );
            expectFailure(
              error,
              Credentials.NoCredential,
              { url: seeded.configured },
              "the slot failed",
            );
            expect(yield* refusing.asked, "the slot was asked").toEqual([seeded.configured]);
            expect(yield* seeded.fingerprint, "the repository is as it was").toEqual(before);
            expect(yield* refsOfFolders(seeded), "the refs are as they were").toEqual(folders);
          }),
        );
      }),
    run,
  );

  // [secrets] Plant: annotate `git.fetch` with the user name, F7 red; `Effect.logDebug` the password in `make`, red; put the user name in
  // `FetchFailed.stderr` in memory, red; memory keeps the last credential in its cell, red.
  it.effect.prop(
    "F7 [secrets] the credential stays out of every output: with a drawn credential, across a fetch that answers, a name with no remote, a URL that reaches nothing, a cut remote and one ref past the limit, neither the user name nor the password is in any span, any log line, the answer, any failure or the memory store",
    { texture: textureArb, drawn: credentialArb },
    ({ texture, drawn }) =>
      Effect.gen(function* () {
        expect(drawn.classes, "the credential reaches every class").toEqual(CREDENTIAL_CLASSES);
        const carrier = fetchCarrier(texture);
        const slot = yield* recorder(Option.some(credentialFrom(drawn)));

        // Each secret as plain text, as the inside of a JSON string, as that again inside a JSON string, and percent-encoded: the forms a leak takes.
        const secrets = [drawn.username, drawn.password].flatMap((secret) => {
          const once = JSON.stringify(secret).slice(1, -1);

          return [secret, once, JSON.stringify(once).slice(1, -1), encodeURIComponent(secret)];
        });

        const logs: Array<string> = [];

        const logger = Logger.make((entry) => {
          logs.push(
            JSON.stringify([
              entry.message,
              shown(entry.fiber.getRef(References.CurrentLogAnnotations)),
              Cause.pretty(entry.cause),
            ]),
          );
        });

        const wanted = [
          "plain, name, refs/heads/main",
          "plain, nowhere",
          "plain, unnamed",
          "cut, name, refs/heads/main",
          "past, name, heads",
        ];

        const chosen = carrier.attempts.filter((attempt) =>
          wanted.some((label) => attempt.label.startsWith(label)),
        );
        expect(chosen.length, "the law holds every case").toBe(wanted.length);

        yield* eachAttempt(
          subject,
          carrier,
          (attempt) => chosen.includes(attempt),
          (seeded, _scenario, attempt) =>
            Effect.gen(function* () {
              const remote = remoteFor(seeded, attempt, undefined);

              const outcome = yield* traced(
                Effect.result(call(seeded, remote, attempt.under, slot.layer)).pipe(
                  Effect.provide(Logger.layer([logger])),
                  Effect.provideService(References.MinimumLogLevel, "All"),
                ),
              );

              const place = attempt.label;

              const texts = [
                shown(outcome.answer),
                Result.isFailure(outcome.answer) ? String(outcome.answer.failure) : "",
                Result.isFailure(outcome.answer)
                  ? Cause.pretty(Cause.fail(outcome.answer.failure))
                  : "",
                shown(yield* seeded.fingerprint),
                shown(
                  outcome.spans.map((span) => [
                    span.name,
                    [...span.attributes],
                    span.events,
                    span.status,
                  ]),
                ),
                ...logs,
              ];

              for (const secret of secrets) {
                for (const text of texts) {
                  expect(text.includes(secret), `${place}: no output holds the credential`).toBe(
                    false,
                  );
                }
              }

              expectNamedSpan(
                place,
                outcome.spans,
                "git.fetch",
                {},
                [],
                [...secrets, ...seeded.hidden],
              );
            }),
        );
      }),
    run,
  );

  // Plant: put the URL in the span, F8 red; write `fetch` with `Effect.fnUntraced`, so there is no span, red; annotate the count before the call,
  // so the count is wrong, red.
  it.effect.prop(
    "F8 the span: each fetch makes one git.fetch, ended, with kalfa.git.remote, kalfa.git.under, kalfa.git.credential and, on an answer, kalfa.git.refs; no attribute holds the URL, the name or a path",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const scenario = carrier.scenarios.plain;
        const gives = credentialFrom({ username: "span-user", password: "span-password" });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(scenario.remote, scenario.local, scenario.settings);

            const secrets = [
              seeded.configured,
              "origin",
              ...seeded.urls.map(remoteText),
              ...seeded.hidden,
              "span-user",
              "span-password",
            ];

            const under = "refs/heads/main";

            for (const [label, slot, remote, credential] of [
              ["by name, no credential", yield* recorder(Option.none()), seeded.named, false],
              [
                "by URL, a credential",
                yield* recorder(Option.some(gives)),
                found(seeded.urls[0], "URL"),
                true,
              ],
            ] as const) {
              const made = yield* traced(Effect.result(call(seeded, remote, under, slot.layer)));
              expect(Result.isSuccess(made.answer), `${label}: it answers`).toBe(true);

              expectNamedSpan(
                label,
                made.spans,
                "git.fetch",
                {
                  "kalfa.git.remote": Predicate.isTagged(remote, "Named") ? "named" : "url",
                  "kalfa.git.under": under,
                  "kalfa.git.credential": credential,
                  "kalfa.git.refs": Result.isSuccess(made.answer) ? made.answer.success.length : -1,
                },
                [],
                secrets,
              );
            }

            // A fetch that fails still ends its span, with no count of refs, and a slot that was never asked leaves no `kalfa.git.credential`.
            const lost = yield* traced(
              Effect.result(
                call(seeded, Remote.named(NOWHERE), under, (yield* recorder(Option.none())).layer),
              ),
            );

            expect(Result.isFailure(lost.answer), "a name with no remote fails").toBe(true);

            expectNamedSpan(
              "a name with no remote",
              lost.spans,
              "git.fetch",
              { "kalfa.git.remote": "named", "kalfa.git.under": under },
              ["kalfa.git.refs", "kalfa.git.credential"],
              secrets,
            );
          }),
        );
      }),
    run,
  );
};
