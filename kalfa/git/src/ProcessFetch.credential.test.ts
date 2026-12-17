// The laws of how a credential reaches git for one fetch, on a stand-in spawner and a recording file system (F22, F24 to F26, F29, ticket 1938
// slice 2): on descriptor 3 of the transfer only, through git's credential helper, out of every output, scrubbed from what git said, and zeroed
// once the call has ended. Real git and a real `sh` hold the rest over HTTP in ProcessRepository.credential.integration.test.ts.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Duration,
  Effect,
  Fiber,
  Logger,
  Option,
  Predicate,
  References,
  Result,
  Schema,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";

import {
  ANY_CREDENTIAL_CLASSES,
  anyCredentialArb,
  credentialFrom,
  everyOverlap,
  fillerArb,
  cutBytes,
  redactedModel,
  SECRET_CLASSES,
  SECRET_PAIRS,
  secretForms,
  smallArb,
  wideArb,
} from "./Credential.test-support.ts";
import * as Credentials from "./Credentials.ts";
import { recorder } from "./Fetch.test-support.ts";
import {
  int,
  URL,
  ID,
  type World,
  GOOD,
  open,
  type FetchFailure,
  named,
  under,
  ANSWER,
} from "./ProcessFetch.test-support.ts";
import * as Remote from "./Remote.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { settle } from "./Settle.test-support.ts";
import { type Call } from "./StandIn.test-support.ts";

/** The call, with a slot that answers `answer`. */
const askAs = (
  repo: Repository.Repository["Service"],
  answer: Option.Option<Credentials.Credential>,
  remote: Remote.Remote = named,
  wanted = under,
) =>
  Effect.gen(function* () {
    const slot = yield* recorder(answer);

    return yield* Effect.result(
      repo.fetch({ remote, under: wanted }).pipe(Effect.provide(slot.layer)),
    );
  });

/** The `-c` values of a command, in order. */
const pinsIn = (call: Call): ReadonlyArray<string> =>
  call.args.flatMap((word, at) => (call.args[at - 1] === "-c" ? [word] : []));

const transferIn = (calls: ReadonlyArray<Call>): Call => {
  const found = calls.find((call) => call.verb === "fetch");

  if (found === undefined) {
    throw new Error("the stand-in saw no transfer");
  }

  return found;
};

const decoder = new TextDecoder();

/** What the one extra descriptor of a transfer was given, as text, and whether it is the only one. */
const descriptorText = (call: Call): string | undefined =>
  Object.keys(call.fds).length === 1 ? decoder.decode(call.fds["fd3"]?.bytes) : undefined;

const ASSIGNED = [
  "protocol.allow=never",
  "protocol.file.allow=always",
  "protocol.https.allow=always",
  "transfer.unpackLimit=1",
  "pack.writeReverseIndex=true",
  "protocol.http.allow=always",
];

const configured = (url: string): World => ({ ...GOOD, config: { code: 0, stdout: `${url}\0` } });

// Plant (F22): put the password in the transfer's environment as `Redacted`, so its environment differs from slice 1's; give descriptor 3 to every command of the call; put the helper pins before
// `credential.helper=` so the reset clears ours; add the helper pins and a descriptor 3 with `none` too; write the host as the parsed host (`new URL(url).host`) in descriptor 3.
it.effect.prop(
  "F22 the credential reaches the transfer only: with a credential, the fetch command's pins hold slice 1's, then `credential.helper=` and one fixed helper pin that holds no secret, before the flags, its descriptor 3 got the protocol, the authority as written, then the user name and the password, no other command got a descriptor, and its environment is slice 1's; with none there is no helper pin and no descriptor",
  {
    drawn: anyCredentialArb,
    other: anyCredentialArb,
    host: fillerArb,
    port: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
  },
  ({ drawn, other, host, port }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const word = host.replaceAll(/[^a-z0-9]/gi, "x") || "x";
      const served = port === 443 || port === 80 ? 8443 : port;

      // Every kind of URL a credential goes with: https, with a port and with capital letters, an IPv6 host, and plain http to each address of this machine, with and without a port.
      const urls = [
        `https://${word}.test/r.git`,
        `https://${word.toUpperCase()}.Test:${served}/r.git`,
        `https://[::1]:${served}/r.git`,
        "http://127.0.0.1/r.git",
        `http://127.0.0.1:${served}/r.git`,
        "http://[::1]/r.git",
        `http://[::1]:${served}/r.git`,
      ];

      const helpers: Array<string> = [];

      for (const at of urls) {
        const protocol = at.slice(0, at.indexOf("://"));
        const authority = at.slice(protocol.length + 3).split("/")[0] ?? "";

        for (const given of [drawn, other]) {
          const place = `${at}, user ${JSON.stringify(given.username)}`;
          const { repo, stand } = yield* open(configured(at), "removes");
          const result = yield* askAs(repo, Option.some(credentialFrom(given)));
          expect(Result.isSuccess(result), `${place}: the call answers`).toBe(true);

          const calls = yield* stand.calls;
          const transfer = transferIn(calls);
          const config = calls.find((call) => call.verb === "config");
          const list = pinsIn(transfer);
          const reset = list.indexOf("credential.helper=");

          expect(reset, `${place}: the reset pin is there`).toBeGreaterThan(-1);
          expect(
            list.filter((pin) => pin.startsWith("credential.helper")).length,
            `${place}: the reset and one helper`,
          ).toBe(2);
          const helper = list[reset + 1] ?? "";
          expect(
            helper.startsWith("credential.helper=!"),
            `${place}: the helper runs in the shell`,
          ).toBe(true);
          helpers.push(helper);

          for (const pin of ASSIGNED) {
            const index = list.indexOf(pin);
            expect(index, `${place}: slice 1's pin ${pin} comes before the reset`).toBeGreaterThan(
              -1,
            );
            expect(index < reset, `${place}: ${pin} is before the reset`).toBe(true);
          }

          expect(list.slice(reset + 2), `${place}: nothing is pinned after the helper`).toEqual([]);
          expect(
            transfer.args.indexOf(helper) < transfer.args.indexOf("fetch"),
            `${place}: the helper pin comes before the flags`,
          ).toBe(true);
          expect(
            transfer.rest.slice(-3),
            `${place}: the flags end with the URL as read and one refspec`,
          ).toEqual(["--", at, "+refs/heads/main*:refs/fetched/refs/heads/main*"]);

          expect(
            descriptorText(transfer),
            `${place}: descriptor 3, the only one, got the protocol, the host as written, the user name and the password`,
          ).toBe(
            `${protocol}\n${authority}\nusername=${given.username}\npassword=${given.password}\n`,
          );

          for (const call of calls.filter((each) => each !== transfer)) {
            expect(Object.keys(call.fds), `${place}: ${call.verb} got no extra descriptor`).toEqual(
              [],
            );
          }

          expect(transfer.env, `${place}: the environment is slice 1's`).toEqual({
            ...config?.env,
            GIT_ASKPASS: "",
          });
          expect(transfer.extendEnv, `${place}: no inherited environment`).toBe(false);
          expect(
            helper.includes(given.username) || helper.includes(given.password),
            `${place}: no secret in the helper`,
          ).toBe(false);
        }
      }

      expect(new Set(helpers).size, "the helper is the same text every time").toBe(1);

      // (k) the slot answers none, by the absent answer and by no slot at all: no helper pin, no descriptor.
      for (const [label, ask] of [
        [
          "a slot that answers none",
          (repo: Repository.Repository["Service"]) => askAs(repo, Option.none()),
        ],
        [
          "the none filler",
          (repo: Repository.Repository["Service"]) =>
            Effect.result(
              repo.fetch({ remote: named, under }).pipe(Effect.provide(Credentials.none)),
            ),
        ],
      ] as const) {
        const { repo, stand } = yield* open(GOOD, "removes");
        yield* ask(repo);
        const calls = yield* stand.calls;
        const transfer = transferIn(calls);
        const list = pinsIn(transfer);

        expect(
          list.filter((pin) => pin.startsWith("credential.helper")),
          `${label}: no helper pin`,
        ).toEqual([]);
        expect(list, `${label}: plain http is let through`).toContain("protocol.http.allow=always");

        for (const call of calls) {
          expect(Object.keys(call.fds), `${label}: ${call.verb} got no extra descriptor`).toEqual(
            [],
          );
        }

        expect(transfer.env, `${label}: the environment is slice 1's`).toEqual({
          ...calls.find((call) => call.verb === "config")?.env,
          GIT_ASKPASS: "",
        });
      }
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** What git says: both values, so the scrub has something to find. */
const SAYS = (secrets: ReadonlyArray<string>) =>
  `fatal: unable to access with ${secrets.join(" and ")}`;

// Plant (F24): drop the scrub; pass `firstText(limits.bytes)` for the transfer with a credential too, so the values stay; keep `firstText(limits.bytes)` and scrub after, so a secret across the mark
// leaves its first half; scrub with an empty list for `none`, through a pattern that matches the empty text.
it.effect.prop(
  "F24 the scrub is wired: with a credential, FetchFailed.stderr is the first limits.bytes bytes of everything git said with each value scrubbed, however far into it a value starts, past limits.bytes included, so no part of a value is left, for a user name and a password that hold each other or start each other, an empty one, pattern characters, and a secret across limits.bytes; with none it is the first limits.bytes bytes as git said them",
  {
    drawn: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    before: wideArb,
    between: wideArb,
    after: wideArb,
    most: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 700 }))),
    // How far before the mark the value that crosses it starts, which of the two values crosses, which one opens what git said, and the byte where git's stderr comes in two chunks: each drawn on its own.
    n: int(0, 1000),
    pick: int(0, 1),
    lead: int(0, 2),
    chunk: int(0, 1_000_000),
    // What follows the mark: each item is a value, both side by side, or both overlapping by each size they can, so a value starts at every depth past `limits.bytes`.
    crowd: Arbitrary.array(int(1, 64), { minLength: 250, maxLength: 260 }),
  },
  ({ drawn, small, before, between, after, most, n, pick, lead, chunk, crowd }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const reached: Array<string> = [];

      for (const [label, secrets] of SECRET_PAIRS(drawn.username, drawn.password, small)) {
        const [user, password] = secrets;
        const present = secrets.filter((secret) => secret !== "");
        const longest = Math.max(
          0,
          ...secrets.map((secret) => new TextEncoder().encode(secret).length),
        );

        // The secret that crosses the mark starts `k` bytes before it, and every other occurrence lies whole before that. One of a single byte cannot cross it.
        const long = present.filter((secret) => new TextEncoder().encode(secret).length > 1);
        const crossing = pick === 0 ? (long[0] ?? "") : (long.at(-1) ?? "");
        const other = secrets.find((secret) => secret !== crossing) ?? "";
        const k = crossing === "" ? 0 : 1 + (n % (new TextEncoder().encode(crossing).length - 1));
        // Git's stderr may open with a value, so it is the first bytes a decoder reads.
        const opening = [user, password, ""][lead] ?? "";
        const head = `${opening}fatal: ${before} '${other}' ${between} `;
        const padded = `${head}${"x".repeat(Math.max(0, most - k - new TextEncoder().encode(head).length))}`;

        const items = [
          user,
          password,
          `${user}${password}`,
          ...everyOverlap(user, password),
          ...everyOverlap(password, user),
          ...everyOverlap(user, user),
          ...everyOverlap(password, password),
        ];

        const tail = crowd.map((item) => `${after} ${items[(item - 1) % items.length]}`).join("");

        const said = `${padded}${crossing}'${tail}`;

        if (crossing !== "") {
          const at = new TextEncoder().encode(
            said.slice(0, said.indexOf(crossing, padded.length)),
          ).length;
          expect(
            at < most && at + new TextEncoder().encode(crossing).length > most,
            `${label}: a secret crosses the mark`,
          ).toBe(true);

          // Past the mark, and past the longest read the plan once gave (the mark plus the longest value), secrets start at every depth.
          const last = new TextEncoder().encode(said.slice(0, said.lastIndexOf(crossing))).length;
          expect(last > most + longest * 20, `${label}: a value starts far past the mark`).toBe(
            true,
          );
        }

        // Git's stderr comes in two chunks, cut at any byte, in the middle of a character too.
        const bytes = new TextEncoder().encode(said);
        const cut = chunk % (bytes.length + 1);
        const chunks = [bytes.subarray(0, cut), bytes.subarray(cut)];

        for (const code of [1, 128]) {
          const place = `${label}, exit ${code}`;

          const { repo } = yield* open({ ...GOOD, fetch: { code, stderr: chunks } }, "removes", {
            bytes: most,
          });

          const result = yield* askAs(
            repo,
            Option.some(credentialFrom({ username: user, password })),
          );
          expect(Result.isFailure(result), `${place}: the call fails`).toBe(true);

          if (Result.isFailure(result)) {
            expectFailure(
              result.failure,
              Remote.FetchFailed,
              { url: URL, code, stderr: cutBytes(redactedModel(said, secrets), most) },
              `${place}: stderr is the first bytes of the scrub of everything git said`,
            );
            const kept = Schema.is(Remote.FetchFailed)(result.failure) ? result.failure.stderr : "";
            expect(
              present.some((secret) => kept.includes(secret)),
              `${place}: no value is left whole`,
            ).toBe(false);
            expect(
              present.some(
                (secret) =>
                  secret.length >= 12 &&
                  (kept.includes(secret.slice(0, 12)) || kept.includes(secret.slice(-12))),
              ),
              `${place}: no first or last part of a value is left`,
            ).toBe(false);
          }

          // (k) the slot answers none: what git said is kept as slice 1 keeps it, with the values in it.
          const plain = yield* open({ ...GOOD, fetch: { code, stderr: chunks } }, "removes", {
            bytes: most,
          });

          const unscrubbed = yield* askAs(plain.repo, Option.none());
          expect(Result.isFailure(unscrubbed), `${place}, none: the call fails`).toBe(true);

          if (Result.isFailure(unscrubbed)) {
            expectFailure(
              unscrubbed.failure,
              Remote.FetchFailed,
              { url: URL, code, stderr: cutBytes(said, most) },
              `${place}, none: stderr as git said it`,
            );
          }
        }

        reached.push(label);
      }

      // The worst case for a read that is too short: every byte before the cut is a value that shrinks as much as a value can, and that cannot overlap itself (40 bytes to the ten of
      // `<redacted>`), so the value that starts at the last scrubbed byte the cut keeps is only whole in a read that goes one value past the factor's reach.
      const bold = `${"a".repeat(39)}z`;
      const quiet = "b".repeat(30);
      const exact = 10 * Math.floor(most / 10) + 1;
      const crowded = bold.repeat(80);
      const worst = yield* open({ ...GOOD, fetch: { code: 128, stderr: crowded } }, "removes", {
        bytes: exact,
      });
      const bad = yield* askAs(
        worst.repo,
        Option.some(credentialFrom({ username: bold, password: quiet })),
      );
      expect(Result.isFailure(bad), "the worst case: the call fails").toBe(true);

      if (Result.isFailure(bad)) {
        expectFailure(
          bad.failure,
          Remote.FetchFailed,
          { url: URL, code: 128, stderr: cutBytes(redactedModel(crowded, [bold, quiet]), exact) },
          "the worst case: a value that starts at the last byte kept is whole in the read, so only its first scrubbed byte is kept",
        );
      }

      expect(reached, "every class of secret").toEqual(SECRET_CLASSES);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

const utf8 = new TextEncoder();

/** The bytes of `said` cut at each of `places`, taken as byte places, so a chunk can end inside a character; two places at one byte give an empty chunk. */
const byteChunks = (said: string, places: ReadonlyArray<number>): ReadonlyArray<Uint8Array> => {
  const bytes = utf8.encode(said);
  const cuts = places.map((place) => place % (bytes.length + 1)).toSorted((a, b) => a - b);

  return [...cuts, bytes.length].map((cut, at) => bytes.subarray(at === 0 ? 0 : cuts[at - 1], cut));
};

/** Whether the call failed with `FetchFailed` and exactly `expected` as its stderr, told as a yes or no so no text of the answer is printed. */
const failedWith = (
  result: Result.Result<unknown, FetchFailure>,
  code: number,
  expected: string,
): boolean =>
  Result.isFailure(result) &&
  Schema.is(Remote.FetchFailed)(result.failure) &&
  result.failure.code === code &&
  result.failure.stderr === expected;

// Plant (F32): decode with `Stream.decodeText()`, which drops a byte order mark at the head, so a value that opens with one is no longer found; decode each chunk on its
// own, with no stream mode, so a character a chunk cuts turns into U+FFFD; keep the plain first bytes for the transfer and scrub after, so a value across the mark leaves
// its head. Today's code answers this law too, its 16 MiB case only slower, since it reads up to `most` times the shrink of the longest value and copies on each chunk.
it.effect.prop(
  "F32 the scrub streams, wired: with a credential, FetchFailed.stderr is the model's text cut to limits.bytes for what git said in 2 to 64 byte chunks cut inside a character too, opening with a value or a byte order mark, for every class of secret, and for 16 MiB of one 2000-character password; with none it is the first limits.bytes bytes of what git said",
  {
    drawn: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    before: wideArb,
    most: int(40, 400),
    places: Arbitrary.array(int(0, 1_000_000), { minLength: 1, maxLength: 63 }),
    crowd: Arbitrary.array(int(1, 64), { minLength: 20, maxLength: 40 }),
  },
  ({ drawn, small, before, most, places, crowd }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const reached: Array<string> = [];

      const answered = (
        chunks: ReadonlyArray<Uint8Array>,
        limit: number,
        answer: Option.Option<Credentials.Credential>,
      ) =>
        Effect.flatMap(
          open({ ...GOOD, fetch: { code: 128, stderr: chunks } }, "removes", { bytes: limit }),
          ({ repo }) => askAs(repo, answer),
        );

      for (const [label, secrets] of SECRET_PAIRS(drawn.username, drawn.password, small)) {
        const [user = "", password = ""] = secrets;
        const items = [
          user,
          password,
          `${user}${password}`,
          ...everyOverlap(user, password),
          ...everyOverlap(password, user),
        ];
        // Values past the mark at every depth, so the read is full mid-stream and later chunks still hold values.
        const tail = crowd.map((item) => `${before}${items[(item - 1) % items.length]}`).join("");

        // What git said opens with a value, and with a byte order mark before a value, so the decoder's first bytes are one.
        for (const [index, said] of [
          `${user}fatal: ${before} '${password}' ${tail}`,
          `\uFEFF${password}${user}${tail}`,
        ].entries()) {
          const chunks = byteChunks(said, places);
          expect(chunks.length, `${label}, saying ${index}: 2 to 64 chunks`).toBeGreaterThanOrEqual(
            2,
          );

          const scrubbed = yield* answered(
            chunks,
            most,
            Option.some(credentialFrom({ username: user, password })),
          );
          expect(
            failedWith(scrubbed, 128, cutBytes(redactedModel(said, secrets), most)),
            `${label}, saying ${index}, a credential: stderr is the model's text cut`,
          ).toBe(true);

          const plain = yield* answered(chunks, most, Option.none());
          expect(
            failedWith(plain, 128, cutBytes(said, most)),
            `${label}, saying ${index}, none: stderr as git said it, cut`,
          ).toBe(true);
        }

        reached.push(label);
      }

      expect(reached, "every class of secret").toEqual(SECRET_CLASSES);

      // (h) 16 MiB of one long password: 256 references to one block of about 64 KB made of whole copies of it. Its last character is in no other place of it, so
      // it cannot overlap itself and each copy is one placeholder; the user name is in no two copies side by side, so it adds none.
      const points = Array.from(drawn.password).filter((point) => point !== "\u{10FFFF}");
      const long = `${Array.from({ length: 1999 }, (_, at) => points[at % points.length]).join("")}\u{10FFFF}`;
      expect(
        `${long}${long}`.includes(drawn.username),
        "the user name is not in the long password's text",
      ).toBe(false);
      const copies = Math.max(1, Math.floor(65_536 / utf8.encode(long).length));
      const block = utf8.encode(long.repeat(copies));
      const huge = Array.from({ length: 256 }, () => block);
      const limit = 4096;
      const enough = long.repeat(Math.ceil(limit / utf8.encode(long).length) + 1);

      const big = yield* answered(
        huge,
        limit,
        Option.some(credentialFrom({ username: drawn.username, password: long })),
      );
      expect(
        failedWith(big, 128, cutBytes("<redacted>".repeat(Math.ceil(limit / 10) + 1), limit)),
        "16 MiB, a credential: stderr is placeholders up to the limit",
      ).toBe(true);

      const bigPlain = yield* answered(huge, limit, Option.none());
      expect(
        failedWith(bigPlain, 128, cutBytes(enough, limit)),
        "16 MiB, none: the first bytes as git said them",
      ).toBe(true);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** One way the call ends after the transfer started, what the stand-in says to make it, and what the call then is. */
interface Ending {
  readonly label: string;
  readonly world: (said: string) => World;
  readonly limits: Parameters<typeof settings>[0];
  readonly kind: "ends" | "timeout" | "interrupt";
  readonly is: (outcome: Result.Result<unknown, FetchFailure> | undefined) => boolean;
}

const failsWith =
  (is: (error: FetchFailure) => boolean) =>
  (outcome: Result.Result<unknown, FetchFailure> | undefined) =>
    outcome !== undefined && Result.isFailure(outcome) && is(outcome.failure);

const ENDINGS_Z: ReadonlyArray<Ending> = [
  {
    label: "an answer",
    world: () => ANSWER,
    limits: {},
    kind: "ends",
    is: (outcome) => outcome !== undefined && Result.isSuccess(outcome),
  },
  {
    label: "FetchFailed",
    world: (said) => ({ ...GOOD, fetch: { code: 128, stderr: said } }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Remote.FetchFailed)),
  },
  {
    label: "TooMany",
    world: () => ({
      ...GOOD,
      refs: `${ID} commit  refs/fetched/refs/heads/main\n${ID} commit  refs/fetched/refs/heads/main/x\n`,
    }),
    limits: { refs: 1 },
    kind: "ends",
    is: failsWith(Schema.is(Repository.TooMany)),
  },
  {
    label: "HistoryTooShort",
    world: () => ({ ...GOOD, fetchedShallow: true }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Repository.HistoryTooShort)),
  },
  {
    label: "RefNotCommit",
    world: () => ({ ...GOOD, refs: `${ID} tag  refs/fetched/refs/heads/main\n` }),
    limits: {},
    kind: "ends",
    is: failsWith(Schema.is(Repository.RefNotCommit)),
  },
  {
    label: "TimedOut",
    world: () => ({ ...GOOD, fetch: "hang" }),
    limits: {},
    kind: "timeout",
    is: failsWith(Schema.is(Repository.TimedOut)),
  },
  {
    label: "an interrupt from outside",
    world: () => ({ ...GOOD, fetch: "hang" }),
    limits: {},
    kind: "interrupt",
    is: (outcome) => outcome === undefined,
  },
];

const ENDING_LABELS = ENDINGS_Z.map((ending) => ending.label);

/** A call that ended one of these ways, and everything it left to read: the commands, the file system's events, the logs and the spans. */
const endedWith = (ending: Ending, answer: Option.Option<Credentials.Credential>, said: string) =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const spans: Array<Tracer.NativeSpan> = [];

    const logger = Logger.make((entry) => {
      logs.push(
        JSON.stringify([
          entry.message,
          entry.fiber.getRef(References.CurrentLogAnnotations),
          Cause.pretty(entry.cause),
        ]),
      );
    });

    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const { repo, stand, disk } = yield* open(ending.world(said), "removes", {
      remote: "10 seconds",
      kill: "1 second",
      ...ending.limits,
    });

    const fiber = yield* Effect.forkDetach(
      askAs(repo, answer).pipe(
        Effect.provide(Logger.layer([logger])),
        Effect.provideService(References.MinimumLogLevel, "All"),
        Effect.withTracer(tracer),
      ),
    );

    yield* settle;
    yield* TestClock.adjust(Duration.millis(1));
    yield* settle;

    if (ending.kind === "timeout") {
      yield* TestClock.adjust(Duration.seconds(10));
      yield* settle;
    }

    if (ending.kind === "interrupt") {
      yield* Fiber.interrupt(fiber);
    }

    const outcome = ending.kind === "interrupt" ? undefined : yield* Fiber.join(fiber);

    return { outcome, calls: yield* stand.calls, events: yield* disk.events, logs, spans };
  });

/** Everything a call put anywhere but descriptor 3, as text. */
const everywhere = (ended: Effect.Success<ReturnType<typeof endedWith>>): ReadonlyArray<string> => {
  const outcome = ended.outcome;

  const result =
    outcome === undefined
      ? []
      : Result.isSuccess(outcome)
        ? [JSON.stringify(outcome.success)]
        : [
            String(outcome.failure),
            JSON.stringify(outcome.failure),
            Cause.pretty(Cause.fail(outcome.failure)),
            ...Object.values(outcome.failure).map((field) =>
              Predicate.isString(field) ? field : JSON.stringify(field),
            ),
          ];

  return [
    ...result,
    ...ended.calls.flatMap((call) => [
      JSON.stringify([call.args, call.env]),
      decoder.decode(call.input),
      ...Object.entries(call.fds)
        .filter(([name]) => !(call.verb === "fetch" && name === "fd3"))
        .map(([, fd]) => decoder.decode(fd.bytes)),
    ]),
    JSON.stringify(ended.events),
    JSON.stringify(ended.spans.map((span) => [span.name, [...span.attributes], span.events])),
    ...ended.logs,
  ];
};

// Plant (F25): put the credential in the URL (`https://u:p@...`); write the credential to a file in the folder for the helper to read; hand it on the transfer's stdin; `Effect.logDebug` the password in the adapter;
// leave git's stderr unscrubbed in `FetchFailed`.
it.effect.prop(
  "F25 [secrets] every `/process` output: with a drawn credential and each ending of the call after the transfer started, neither value is in any argument, environment value, stdin byte, file written, span, log line, failure or answer, in any form a leak takes; the only place either appears is the transfer's descriptor 3",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      expect(drawn.classes, "the credential reaches every class").toEqual(ANY_CREDENTIAL_CLASSES);
      const reached: Array<string> = [];
      const said = SAYS([drawn.username, drawn.password]);

      for (const ending of ENDINGS_Z) {
        const ended = yield* endedWith(ending, Option.some(credentialFrom(drawn)), said);
        const text = everywhere(ended).join("\n");

        expect(ending.is(ended.outcome), `${ending.label}: the call ended so`).toBe(true);

        for (const secret of [drawn.username, drawn.password]) {
          for (const form of secretForms(secret)) {
            expect(
              text.includes(form),
              `${ending.label}: no output holds ${JSON.stringify(form)}`,
            ).toBe(false);
          }
        }

        const fd3 = descriptorText(transferIn(ended.calls)) ?? "";
        expect(
          fd3.includes(drawn.username) && fd3.includes(drawn.password),
          `${ending.label}: descriptor 3 holds both values`,
        ).toBe(true);
        reached.push(ending.label);
      }

      expect(reached, "every ending").toEqual(ENDING_LABELS);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (F26): zero the bytes only after an answer, so a failure leaves them; zero them before the child ends, so descriptor 3 holds zeros; drop the zeroing.
it.effect.prop(
  "F26 scrubbed after: for each ending of the call after the transfer started, once the call has ended every byte of every chunk the transfer's descriptor 3 was given is 0, and the descriptor got the credential before; with none there is no such chunk",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];
      const said = SAYS([drawn.username, drawn.password]);

      for (const ending of ENDINGS_Z) {
        const ended = yield* endedWith(ending, Option.some(credentialFrom(drawn)), said);
        const fd3 = transferIn(ended.calls).fds["fd3"];

        expect(
          fd3?.bytes.some((byte) => byte !== 0),
          `${ending.label}: the child was given the credential`,
        ).toBe(true);
        expect(
          fd3?.chunks.length ?? 0,
          `${ending.label}: descriptor 3 was given a chunk`,
        ).toBeGreaterThan(0);

        for (const chunk of fd3?.chunks ?? []) {
          expect(chunk.length, `${ending.label}: the chunk has bytes`).toBeGreaterThan(0);
          expect(
            chunk.every((byte) => byte === 0),
            `${ending.label}: every byte of the chunk is zero`,
          ).toBe(true);
        }

        const none = yield* endedWith(ending, Option.none(), said);
        expect(
          Object.keys(transferIn(none.calls).fds),
          `${ending.label}, none: no descriptor, so no chunk`,
        ).toEqual([]);
        reached.push(ending.label);
      }

      expect(reached, "every ending").toEqual(ENDING_LABELS);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// Plant (F29): read the child's stdout to its end and then its stderr (`{ concurrency: 1 }` where `exec` reads them), so a child that waits for its stderr to be read before it ends its stdout blocks the call for good.
it.effect.prop(
  "F29 a command's stdout and stderr are read together: a child that ends its stdout only once its stderr is being read, and its stderr only once its stdout is, does not block the call, for the read of a named remote's URL and for the transfer, with a credential and with none",
  { drawn: anyCredentialArb },
  ({ drawn }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const [label, answer] of [
        ["none", Option.none()],
        ["a credential", Option.some(credentialFrom(drawn))],
      ] as const) {
        const { repo } = yield* open(
          {
            ...GOOD,
            config: { code: 0, stdout: `${URL}\0`, stderr: "note", readTogether: true },
            fetch: { code: 0, stdout: "out", stderr: "warning", readTogether: true },
          },
          "removes",
        );

        const fiber = yield* Effect.forkDetach(askAs(repo, answer));
        yield* settle;
        const ended = fiber.pollUnsafe() !== undefined;

        if (!ended) {
          yield* Fiber.interrupt(fiber);
        }

        expect(ended, `${label}: the call ended without waiting on one stream for the other`).toBe(
          true,
        );
        const result = yield* Fiber.join(fiber);
        expect(Result.isSuccess(result), `${label}: the call answers`).toBe(true);
        reached.push(label);
      }

      expect(reached, "both slots").toEqual(["none", "a credential"]);
    }),
  { arbitrary: { runs: 20, seed: 119120 } },
);
