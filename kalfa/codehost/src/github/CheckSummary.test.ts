// V1 of ticket 3842 on GitHub: what is sent for a check's summary, and what a run's own text comes to. PC9 holds the shared part.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, Layer, Redacted, Schema } from "effect";

import * as Check from "../Check.ts";
import { between, SEED, withMost } from "../CodeHost.test-support.ts";
import { HostRefused } from "../Errors.ts";
import {
  AT_FORMS,
  atParts,
  atSign,
  BREAK,
  bytesOf,
  NAMES,
  noted,
  PLACES,
  plainNoted,
  postCheckScene,
  summaryText,
  WIDE,
} from "../PostCheck.test-support.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { checksOf, plainChecks } from "../ReviewCheck.test-support.ts";
import { NEVER_WAIT, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { heldOutputs, postCheckSubject } from "./PostCheckSubject.test-support.ts";
import {
  host,
  pages,
  RUNS,
  runPage,
  runRow,
  STATUS,
  statusAt,
  statusPage,
} from "./ReviewChecks.test-support.ts";
import { CreateCheckRun, ListNamedCheckRuns, UpdateCheckRun } from "./Routes.ts";

const RUN = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// ---------------------------------------------------------------------------------------------------------
// The judge: what a reader of Markdown and HTML sees in a text, worked out here and not by the code
// ---------------------------------------------------------------------------------------------------------

const NAMED: Readonly<Record<string, string>> = { commat: "@", amp: "&", num: "#", semi: ";" };
const point = (value: number) =>
  value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "\ufffd";
/** Every character reference turned into its character, once, as a page shows it. A number needs no semicolon in HTML. */
const decoded = (text: string) =>
  text.replaceAll(
    /&(?:#(\d+);?|#[xX]([\da-fA-F]+);?|([A-Za-z]+);)/gu,
    (whole, decimal?: string, hex?: string, name = "") =>
      decimal !== undefined
        ? point(Number(decimal))
        : hex !== undefined
          ? point(Number.parseInt(hex, 16))
          : (NAMED[name] ?? whole),
  );
const callsSomebody = (text: string) => /@[\p{L}\p{N}_-]/u.test(decoded(text));
const unbroken = (text: string) => text.replaceAll(BREAK, "");
/** A run's text as a read gives it: one invisible character less right after each `@`, and after the `&` of each reference to one. */
const asRead = (text: string) =>
  [...text]
    .filter((each, index, all) => {
      if (each !== BREAK) return true;
      const before = all[index - 1];
      const after = all
        .slice(index)
        .join("")
        .replace(/^\u200b+/u, "");
      return !(before === "@" || (before === "&" && decoded(`&${after}`).startsWith("@")));
    })
    .join("");

it("pinned: the judge of these laws finds a mention in each form, and none in a text that only looks like one", () => {
  for (const text of ["@a", "&#64;a", "&#0064a", "&#x40;a", "&#X0040;a", "&commat;a", "&#64;&#97;"])
    expect(callsSomebody(text), text).toBe(true);
  for (const text of [
    `@${BREAK}a`,
    "@ a",
    "&#640;a",
    "&#x40a;a",
    "&COMMAT;a",
    "&amp;#64;a",
    "&a=1",
  ])
    expect(callsSomebody(text), text).toBe(false);
  for (const [text, read] of [
    [`@${BREAK}a`, "@a"],
    [`@${BREAK}${BREAK}a`, `@${BREAK}a`],
    [`&${BREAK}#0064a`, "&#0064a"],
    [`&${BREAK}${BREAK}#X40;a`, `&${BREAK}#X40;a`],
    [`&${BREAK}commat;a`, "&commat;a"],
  ] as const)
    expect(asRead(text), JSON.stringify(text)).toBe(read);
  for (const text of [
    `${BREAK}@a`,
    `@a${BREAK}`,
    `&${BREAK}#640;a`,
    `&${BREAK}amp;`,
    `&#${BREAK}64;`,
  ])
    expect(asRead(text), JSON.stringify(text)).toBe(text);
});

// Plants: break only the typed `@`; leave out one form; send the name as the title as it is; break every `&`; take out every invisible
// character on a read.
it.effect.prop(
  "GS1 no text or title sent to GitHub calls anybody, nothing else in it changes, and it reads back as posted",
  { world: postCheckScene, text: summaryText, parts: atParts, named: between(0, 3) },
  ({ world: { repository, head, marker, seed }, text, parts, named }) =>
    Effect.gen(function* () {
      const name = NAMES[named]!;
      const placed = AT_FORMS.flatMap((form) =>
        Object.values(PLACES).map((place) => place(atSign(form, parts) + name)),
      );
      let called = 0;
      for (const [index, each] of [text, ...placed].entries()) {
        if (callsSomebody(each)) called += 1;
        const key = Check.CheckName.make(`${index} ${each}`);
        yield* Check.postCheck(repository, head, noted(key, "Failed", each));
        const output = (yield* heldOutputs).at(-1)!;
        for (const [part, was, is] of [
          ["title", key, output.title],
          ["text", each, output.summary],
        ] as const) {
          if (is === null) return expect.fail(`${part} was not sent for ${JSON.stringify(each)}`);
          const label = `${part}: ${JSON.stringify(was)} sent as ${JSON.stringify(is)}`;
          expect(callsSomebody(is), label).toBe(false);
          expect(unbroken(is), label).toBe(unbroken(was));
          if (!decoded(unbroken(was)).includes("@")) expect(is, label).toBe(was);
        }
        const { checks } = yield* checksOf(repository, head);
        expect(plainChecks(checks.filter((check) => check.name === key))).toEqual([
          plainNoted(key, "Failed", each),
        ]);
      }
      // With nothing broken yet, at least the typed and the named form call somebody at every place.
      if (parts.breaks === 0)
        expect(called, marker).toBeGreaterThanOrEqual(2 * Object.keys(PLACES).length);
    }).pipe(Effect.provide(postCheckSubject.host(seed, withMost(100)))),
  RUN,
);

type Output = Schema.Json | undefined;
const runWith = (
  head: string,
  name: string,
  state: "success" | "failure",
  output: Output,
  id = 1,
) => ({
  ...runRow(head, name, "completed", state, "2024-01-01T10:00:00Z", null, id),
  details_url: null,
  ...(output === undefined ? {} : { output }),
});

/** The text the last request sent, or none. */
const lastOutput = (requests: Effect.Success<typeof sent>) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      output: Schema.optionalKey(Schema.Struct({ title: Schema.String, summary: Schema.String })),
    }),
  )(requests.at(-1)?.body).output;

type Pages = ReadonlyArray<ReadonlyArray<ReturnType<typeof runWith>>>;
/** The lookup of a name, one page after another. GitHub counts a run once, though it may list it twice. */
const listing = (held: Pages): GitHubTest.Answer => ({
  route: ListNamedCheckRuns.route,
  reply: (request) => {
    const page = Number(request.query["page"] ?? 1);
    const query = Object.entries({ ...request.query, page: page + 1 });
    const next = query.map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
    return raw(
      request.route,
      200,
      JSON.stringify({
        check_runs: held[page - 1],
        total_count: new Set(held.flat().map(({ id }) => id)).size,
      }),
      page < held.length
        ? { link: `<https://api.github.com${request.path}?${next.join("&")}>; rel="next"` }
        : {},
    ).reply(request);
  },
});

/** Posts over a GitHub that lists these pages of runs and answers a write with this one, and gives the result with the requests sent. */
const posting = (
  { repository, head }: { readonly repository: RepositoryPath; readonly head: CommitId },
  post: Check.CheckPost,
  held: Pages,
  answer: Schema.Json,
) =>
  Effect.gen(function* () {
    const result = yield* Effect.result(Check.postCheck(repository, head, post));
    return { result, requests: yield* sent };
  }).pipe(
    Effect.provide(
      CodeHostGitHub.layer(withMost(5)).pipe(
        Layer.provideMerge(
          recorded(
            GitHubTest.layer(
              [
                listing(held),
                raw(CreateCheckRun.route, 201, JSON.stringify(answer)),
                raw(UpdateCheckRun.route, 200, JSON.stringify(answer)),
              ],
              NEVER_WAIT,
            ),
          ),
        ),
      ),
    ),
  );

// Plants: cut the text in place of refusing it; count before the characters are added; count half characters.
it.effect.prop(
  "GS2 a summary that passes GitHub's 65,535 characters once its mentions are broken is refused before anything is sent, and one that just fits is sent whole",
  { world: postCheckScene, wide: between(0, 700), typed: between(0, 1), updates: between(0, 1) },
  ({ world, wide, typed, updates }) =>
    Effect.gen(function* () {
      const { head, name } = world;
      const at = typed === 1 ? "@" : "&#64;";
      // Each `@` makes the text one character longer, so this many of them bring it to the limit exactly.
      const at65535 = (over: number) => {
        const signs = 5600 + 3 * wide;
        const others = 65_535 + over - wide - signs * (at.length + 1);
        const text = WIDE[4].repeat(wide) + "a".repeat(others) + at.repeat(signs);
        return { text, characters: [...text].length + signs };
      };
      const held = [
        updates === 1 ? [runWith(head, name, "failure", { title: name, summary: "old" })] : [],
      ];

      const fits = at65535(0);
      expect(fits.characters).toBe(65_535);
      expect(bytesOf(fits.text)).toBeLessThanOrEqual(60_000);
      const whole = fits.text.replaceAll(at, typed === 1 ? `@${BREAK}` : `&${BREAK}#64;`);
      const answered = yield* posting(
        world,
        noted(name, "Passed", fits.text),
        held,
        runWith(head, name, "success", { title: name, summary: whole }),
      );
      expect(answered.result._tag).toBe("Success");
      expect(lastOutput(answered.requests)?.summary === whole, "sent whole").toBe(true);

      const over = at65535(1);
      expect(over.characters).toBe(65_536);
      expect(bytesOf(over.text)).toBeLessThanOrEqual(60_000);
      const refused = yield* posting(world, noted(name, "Passed", over.text), held, null);
      if (refused.result._tag === "Success") return expect.fail("a text too long was taken");
      expect(refused.result.failure).toEqual(new HostRefused({ reason: "denied" }));
      expect(refused.requests).toEqual([]);
    }),
  RUN,
);

/** What an update says of each state, by GitHub's docs. */
const BODIES = {
  Pending: { status: "queued" },
  Passed: { status: "completed", conclusion: "success" },
  Failed: { status: "completed", conclusion: "failure" },
  None: { status: "completed", conclusion: "neutral" },
};

// Plants: leave `output` out of the clearing update; ask only the first row of a run that is listed twice; clear on every update; do not compare the answer; compare it after the characters
// are taken out.
it.effect.prop(
  "GS3 an update without a summary clears one that is there and says nothing of one that is not, and an answer that does not hold what was asked may have applied",
  { world: postCheckScene, text: summaryText },
  ({ world, text }) =>
    Effect.gen(function* () {
      const { head, name, marker } = world;
      const none: ReadonlyArray<Output> = [
        undefined,
        null,
        {},
        { title: null, summary: null },
        { title: name, summary: "" },
      ];
      const old = { title: name, summary: `old notes of ${marker}` };
      const asked = `@octocat ${marker} ${text}`;
      // What goes out is read off a first post; GS1 says it is right.
      const first = yield* posting(world, noted(name, "Passed", asked), [[]], null);
      const output = lastOutput(first.requests);
      if (output === undefined) return expect.fail("no output was sent");
      const spoiled = [
        old,
        { ...output, summary: output.summary.slice(0, -1) },
        { ...output, summary: `${output.summary} ` },
        // Without the invisible characters the text calls somebody.
        { ...output, summary: output.summary.replaceAll(BREAK, "") },
      ];

      const holding = (output: Output) => [runWith(head, name, "failure", output)];
      for (const runs of [[], ...none.map(holding), holding(old)])
        for (const summary of [undefined, asked]) {
          const right: ReadonlyArray<Output> = summary === undefined ? none : [output];
          const wrong: ReadonlyArray<Output> =
            summary === undefined ? [old] : [...none, ...spoiled];
          for (const [answers, applies] of [
            [right, true],
            [wrong, false],
          ] as const)
            for (const answer of answers) {
              const label = JSON.stringify({ runs, summary, answer });
              const { result, requests } = yield* posting(
                world,
                noted(name, "Passed", summary),
                [runs],
                runWith(head, name, "success", answer),
              );
              expect(lastOutput(requests), label).toEqual(
                summary !== undefined
                  ? output
                  : runs[0]?.output === old
                    ? { title: name, summary: "" }
                    : undefined,
              );
              if (result._tag === "Success") {
                expect(applies, label).toBe(true);
                expect(plainChecks([result.success])).toEqual([
                  plainNoted(name, "Passed", summary),
                ]);
                continue;
              }
              expect(applies, label).toBe(false);
              const { failure } = result;
              expect(failure._tag, label).toBe("WriteMayHaveApplied");
              expect("cause" in failure && Redacted.isRedacted(failure.cause)).toBe(true);
              for (const seen of [String(failure), JSON.stringify(failure), inspect(failure)])
                expect(seen).not.toContain(marker);
            }
        }

      // GitHub may list one run twice, on one page or over two, and the rows need not agree on its text. A run of another name has its own.
      const other = runWith(head, `${name} other`, "failure", old, 2);
      const twice: ReadonlyArray<readonly [Output, Output]> = [
        [old, old],
        ...none.flatMap((output): ReadonlyArray<readonly [Output, Output]> => [
          [old, output],
          [output, old],
          [output, output],
        ]),
      ];
      for (const [first, second] of twice)
        for (const state of Check.CheckState.literals) {
          const body = BODIES[state];
          const a = runWith(head, name, "failure", first);
          const b = runWith(head, name, "failure", second);
          for (const held of [[[a, b, other]], [[a, other], [b]]]) {
            const label = JSON.stringify({ held, state });
            const { result, requests } = yield* posting(
              world,
              noted(name, state, undefined),
              held,
              runWith(head, name, "success", { title: name, summary: "" }),
            );
            expect(result._tag, label).toBe("Success");
            expect(requests.map(({ route }) => route)).toEqual([
              ...held.map(() => ListNamedCheckRuns.route),
              UpdateCheckRun.route,
            ]);
            expect(requests.at(-1)?.body, label).toEqual(
              first === old || second === old
                ? { ...body, output: { title: name, summary: "" } }
                : body,
            );
          }
        }
    }),
  RUN,
);

// Plants: give a run's text as GitHub has it; take every invisible character out; decode a run's text with the limit of a post; fail the read on an odd output; compare the summaries of tied rows.
it.effect.prop(
  "GS4 whatever another app wrote on its run, the commit's checks read: no text is no summary, a long one is never cut, only an invisible character that breaks a mention is taken out, and tied rows of one state may differ in it",
  { world: postCheckScene, text: summaryText, parts: atParts, named: between(0, 3) },
  ({ world: { repository, head, marker }, text, parts, named }) =>
    Effect.gen(function* () {
      const long = `${marker} ${"\u8a9e".repeat(65_535 - marker.length - 1)}`;
      const cases: ReadonlyArray<readonly [output: Output, summary: string | undefined]> = [
        [undefined, undefined],
        [null, undefined],
        [{}, undefined],
        ["text", undefined],
        [{ summary: null }, undefined],
        [{ summary: "" }, undefined],
        [{ summary: 7 }, undefined],
        [{ summary: [marker] }, undefined],
        [{ title: null, summary: " " }, " "],
        [{ title: marker, summary: `@octocat ${marker}` }, `@octocat ${marker}`],
        [{ title: marker, summary: text }, asRead(text)],
        [{ title: marker, summary: long, text: marker }, long],
      ];
      // Another program may write the invisible character too, once or more, at each place that calls somebody.
      const written = AT_FORMS.flatMap((form) =>
        Object.values(PLACES).flatMap((place) =>
          [parts.breaks, 1].map((breaks): (typeof cases)[number] => {
            const summary = place(atSign(form, { ...parts, breaks }) + NAMES[named]!);
            return [{ title: null, summary }, asRead(summary)];
          }),
        ),
      );
      const all = [...cases, ...written];
      const rows = all.map(([output], index) =>
        runWith(head, `${100 + index}`, "success", output, index + 1),
      );
      const read = (status: ReadonlyArray<Schema.Json>, runs: ReadonlyArray<Schema.Json>) =>
        checksOf(repository, head).pipe(
          Effect.map(({ checks }) => plainChecks(checks)),
          Effect.provide(
            host([pages(STATUS, statusPage(head, ...status)), pages(RUNS, runPage(...runs))], 100),
          ),
        );
      expect(yield* read([], rows)).toEqual(
        all.map(([, summary], index) => plainNoted(`${100 + index}`, "Passed", summary)),
      );

      // Two rows of one name at one instant, or both without one, and a status at that instant.
      for (const [a, summaryA] of cases)
        for (const [b, summaryB] of [cases[0]!, cases[9]!]) {
          const pair = [
            runWith(head, marker, "success", a, 1),
            runWith(head, marker, "success", b, 2),
          ];
          for (const [status, runs, mayBe] of [
            [[], pair, [summaryA, summaryB]],
            [[], pair.map((run) => ({ ...run, completed_at: null })), [summaryA, summaryB]],
            [
              [statusAt(marker, "success", "2024-01-01T10:00:00Z")],
              pair,
              [summaryA, summaryB, undefined],
            ],
          ] as const) {
            const [only, ...more] = yield* read(status, runs);
            expect(more).toEqual([]);
            expect(only).toMatchObject({ name: marker, state: "Passed" });
            expect(mayBe).toContain(only?.summary);
          }
        }
    }),
  RUN,
);
