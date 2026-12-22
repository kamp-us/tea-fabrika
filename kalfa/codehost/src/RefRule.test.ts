// The laws of the ref rule's judge: Q1, Q2, the judge's half of Q3, R1, R4 and R5. A change to CI waits for a listed person's own host review of that exact commit, whatever
// else is said for it. Each scene starts as a commit its rule allows; each class then changes one thing, so a guard is reached with every
// earlier one passing. What must be missing comes from the test's own sets of accounts and names, never from `missing`. They run in memory on
// every pull request.
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { Path } from "@kalfa/git/Tree";
import { Arbitrary, Option, Result, Schema } from "effect";

import * as Author from "./Author.ts";
import * as Check from "./Check.ts";
import { accountId, between, SEED } from "./CodeHost.test-support.ts";
import { HostAccount } from "./HostAccount.ts";
import { type Facts, type Missing, missing, Need, type RefRule, Terms } from "./RefRule.ts";
import * as Review from "./Review.ts";

const RUNS = { arbitrary: { runs: 200, seed: SEED } };

const drawnBoolean = Arbitrary.schema(Schema.Boolean);
const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const commit = (digit: string) => CommitId.make(digit.repeat(40));
const c0 = commit("0");
const c1 = commit("1");

const account = (id: number, kind?: "person" | "bot") =>
  new HostAccount({ id: accountId(id), name: `account ${id}`, ...(kind && { kind }) });

/** Who can answer. `opener` opened the change request; the rules below list some of the others. */
const people = {
  opener: account(1, "bot"),
  ada: account(2, "person"),
  bo: account(3, "person"),
  cy: account(4, "person"),
  robot: account(5, "bot"),
  unsaid: account(6),
} as const;
const everyone = Object.values(people);

const author = (by: HostAccount): Author.Author => new Author.Account({ account: by });
const approve = (reviewer: HostAccount, at: CommitId = c1): Review.Review =>
  new Review.Approve({ reviewer, commit: at });
const ask = (reviewer: HostAccount, at: CommitId = c1): Review.Review =>
  new Review.AskForChanges({ reviewer, commit: at });
const listOf = (reviews: ReadonlyArray<Review.Review>) => new Review.ReviewList({ reviews });
const checksOf = (states: ReadonlyMap<string, Check.CheckState>) =>
  Check.CheckSet.from(
    [...states].map(
      ([name, state]) => new Check.Check({ name: Check.CheckName.make(name), state }),
    ),
  );
const pathsOf = (paths: ReadonlyArray<string>) =>
  paths.map((each) => Schema.decodeUnknownSync(Path)(each));
const names = (texts: ReadonlyArray<string>) => texts.map((each) => Check.CheckName.make(each));

/** What is missing, in one order: the order of the list is no promise. */
const plain = (all: ReadonlyArray<Missing>) => all.map((each) => JSON.stringify(each)).toSorted();

/** How often each class of a law was reached, by the law's name. */
const tallies = new Map<string, Map<string, number>>();
const count = (law: string, name: string) => {
  const tally = tallies.get(law) ?? new Map<string, number>();
  tallies.set(law, tally.set(name, (tally.get(name) ?? 0) + 1));
};
const reached = (law: string) => [...(tallies.get(law)?.keys() ?? [])].toSorted();

// ---------------------------------------------------------------------------------------------------------
// Q1
// ---------------------------------------------------------------------------------------------------------

/** Patterns with the test's own reading of each. */
const PATTERNS = {
  ".github/**": (path: string) => path.startsWith(".github/"),
  "docs/*.md": (path: string) => /^docs\/[^/]+\.md$/u.test(path),
  "src/**/*.{ts,tsx}": (path: string) => /^src\/(?:[^/]+\/)*[^/]*\.tsx?$/u.test(path),
  "**": () => true,
} as const;
const patterns = ["**", ".github/**", "docs/*.md", "src/**/*.{ts,tsx}"] as const;
const PATHS = [
  ".github/workflows/check.yaml",
  ".github/.hidden",
  "docs/a.md",
  "docs/deep/a.md",
  "src/a.ts",
  "src/ui/.cache/b.tsx",
  "README.md",
] as const;

const states = new Map<string, Check.CheckState>([
  ["ci", "Passed"],
  ["lint", "Passed"],
  ["review", "Failed"],
]);

/** The accounts whose newest answer is an approval of c1, and those whose newest answer asks for changes, read off the reviews in order. */
const standing = (reviews: ReadonlyArray<Review.Review>) => {
  const last = new Map<number, string>();

  for (const each of reviews) {
    last.set(each.reviewer.id, each._tag === "AskForChanges" ? "no" : each.commit);
  }

  return {
    yes: everyone.filter((each) => last.get(each.id) === c1),
    no: everyone.filter((each) => last.get(each.id) === "no"),
  };
};

interface Judged {
  readonly rule: RefRule;
  readonly author: HostAccount;
  readonly reviews: ReadonlyArray<Review.Review>;
  readonly states: ReadonlyMap<string, Check.CheckState>;
  readonly paths: ReadonlyArray<string>;
}

const factsOf = (judged: Judged): Facts => ({
  rule: Option.some(judged.rule),
  ci: [],
  commit: c1,
  author: author(judged.author),
  reviews: listOf(judged.reviews),
  checks: checksOf(judged.states),
  paths: Option.some(pathsOf(judged.paths)),
});

/** The model: every check passed, and each need a changed path touches has enough counting yeses and no no from an account it names. */
const modelOf = (judged: Judged): ReadonlyArray<Missing> => {
  const red = judged.rule.checks.filter((name) => judged.states.get(name) !== "Passed");
  const { yes, no } = standing(judged.reviews);

  return [
    ...(red.length > 0 ? [{ _tag: "checks", names: red } as const] : []),
    ...judged.rule.needs.flatMap((need): ReadonlyArray<Missing> => {
      const touched = judged.paths.some((path) =>
        patterns.some((each) => need.paths.includes(each) && PATTERNS[each](path)),
      );
      const names = (who: HostAccount) => need.from === "any" || need.from.includes(who.id);
      const counted = yes.filter(
        (who) =>
          names(who) && who.id !== judged.author.id && (!need.person || who.kind === "person"),
      );

      return touched && (counted.length < need.approvals || no.some(names))
        ? [{ _tag: "review", paths: need.paths, person: need.person }]
        : [];
    }),
  ];
};

const drawnNeed = Arbitrary.all({
  paths: Arbitrary.array(pick(patterns), { minLength: 1, maxLength: 2 }),
  approvals: between(0, 2),
  any: drawnBoolean,
  person: drawnBoolean,
}).pipe(
  Arbitrary.map(({ paths: [first = "**", ...rest], approvals, any, person }): Need => ({
    paths: [first, ...rest],
    approvals,
    from: any
      ? "any"
      : [people.ada.id, people.bo.id, people.robot.id, people.unsaid.id, people.opener.id],
    person,
  })),
);

/** A commit its rule allows: every named check passed, and ada's and bo's newest answers approve it, after any older answers of anyone. */
const allowed = Arbitrary.all({
  required: Arbitrary.array(pick(["ci", "lint"]), { minLength: 1, maxLength: 3 }),
  needs: Arbitrary.array(drawnNeed, { minLength: 1, maxLength: 3 }),
  paths: Arbitrary.array(pick(PATHS), { minLength: 1, maxLength: 4 }),
  older: Arbitrary.array(
    Arbitrary.all([between(0, 1), drawnBoolean, drawnBoolean]).pipe(
      Arbitrary.map(([who, yes, now]) => {
        const by = [people.ada, people.bo][who] ?? people.ada;

        return yes ? approve(by, now ? c1 : c0) : ask(by, now ? c1 : c0);
      }),
    ),
    { minLength: 0, maxLength: 4 },
  ),
}).pipe(
  Arbitrary.map(({ required, needs, paths, older }): Judged => ({
    rule: { checks: names(required), needs },
    author: people.opener,
    reviews: [...older, approve(people.ada), approve(people.bo)],
    states,
    paths,
  })),
);

const reviewed = (judged: Judged, reviews: ReadonlyArray<Review.Review>): Judged => ({
  ...judged,
  reviews: [...judged.reviews, ...reviews],
});

/** Each class changes one thing of an allowed commit. */
const CHANGES: Readonly<Record<string, (judged: Judged) => Judged>> = {
  "nothing changed": (judged) => judged,
  "a check failed": (judged) => ({ ...judged, states: new Map([...states, ["ci", "Failed"]]) }),
  "a check pending": (judged) => ({ ...judged, states: new Map([...states, ["ci", "Pending"]]) }),
  "a check with no answer": (judged) => ({
    ...judged,
    states: new Map([...states, ["ci", "None"]]),
  }),
  "a check absent": (judged) => ({ ...judged, states: new Map([["lint", "Passed"]]) }),
  "both approved an earlier commit last": (judged) =>
    reviewed(judged, [approve(people.ada, c0), approve(people.bo, c0)]),
  "one approval alone": (judged) => ({ ...judged, reviews: [approve(people.ada)] }),
  "no review": (judged) => ({ ...judged, reviews: [] }),
  "a listed ask on this commit": (judged) => reviewed(judged, [ask(people.ada)]),
  "a listed ask on an earlier commit": (judged) => reviewed(judged, [ask(people.robot, c0)]),
  "an ask, then the same account's approval": (judged) =>
    reviewed(judged, [ask(people.ada), approve(people.ada)]),
  "an unlisted ask": (judged) => reviewed(judged, [ask(people.cy)]),
  "an unlisted, a bot's and an unsaid approval": (judged) => ({
    ...judged,
    reviews: [approve(people.cy), approve(people.robot), approve(people.unsaid)],
  }),
  "the author is one of the two": (judged) => ({ ...judged, author: people.ada }),
};

// Q1. Plant: count approvals from any commit.
it.prop(
  "Q1 nothing is missing exactly when every required check passed and every need a changed path touches has its approvals of this commit, each account by its newest answer and never the author's, with no ask for changes from an account the need names; else exactly the unmet ones are named",
  { drawn: allowed },
  ({ drawn }) => {
    for (const [name, change] of Object.entries(CHANGES)) {
      const judged = change(drawn);
      const model = modelOf(judged);
      expect(plain(missing(factsOf(judged))), name).toEqual(plain(model));
      count("Q1", `${name}: ${model.length === 0 ? "yes" : "no"}`);
    }
  },
  RUNS,
);

it("Q1 scenario: every class was reached, and each that can stop a commit stopped one", () => {
  const seen = reached("Q1");
  expect(
    Object.keys(CHANGES).filter((name) => !seen.some((each) => each.startsWith(name))),
  ).toEqual([]);
  expect(
    Object.keys(CHANGES).filter((name) => !seen.includes(`${name}: no`)),
    "never a no",
  ).toEqual(["nothing changed", "an ask, then the same account's approval"]);
});

// ---------------------------------------------------------------------------------------------------------
// Q2 and R1: a change to CI
// ---------------------------------------------------------------------------------------------------------

const CI = [".github/**"] as const;
const ciNeed = (from: Need["from"], over: Partial<Need> = {}): Need => ({
  paths: CI,
  approvals: 1,
  from,
  person: true,
  ...over,
});

const ciFacts = (
  need: ReadonlyArray<Need>,
  reviews: ReadonlyArray<Review.Review>,
  over: Partial<Facts> = {},
): Facts => ({
  rule: Option.some({ checks: [], needs: need }),
  ci: CI,
  commit: c1,
  author: author(people.opener),
  reviews: listOf(reviews),
  // A review verdict of an agent is a check, and it never stands in for a review.
  checks: checksOf(new Map([["review", "Passed"]])),
  paths: Option.some(pathsOf([".github/workflows/check.yaml", "README.md"])),
  ...over,
});

const waitsForPerson = [{ _tag: "review", paths: CI, person: true }];

/** The lists a CI rule may hold, and the listed person whose yes meets it, if there is one. */
const LISTS = {
  "a person and others": {
    from: [people.ada.id, people.robot.id, people.unsaid.id, people.opener.id],
    who: Option.some(people.ada),
  },
  "bots alone": { from: [people.robot.id, people.opener.id], who: Option.none<HostAccount>() },
  "accounts the host no longer has": {
    from: [accountId(900), accountId(901)],
    who: Option.none<HostAccount>(),
  },
} as const;

/** Yeses that never count for a CI path, whoever is on the list. */
const EMPTY_YESES = {
  "a listed bot": [approve(people.robot)],
  "an account the host did not say of": [approve(people.unsaid)],
  "an unlisted person": [approve(people.cy), approve(people.bo)],
  "the change's author": [approve(people.opener)],
  "a listed person on an earlier commit": [approve(people.ada, c0)],
} as const;

// Q2. Plant: treat a missing `kind` as a person; treat the starter, the listed person whose bot opened the change, as its author; drop the
// listed accounts that cannot count and read the empty list as met.
it.prop(
  "Q2 for a CI path no mix of a bot's, an unsaid, an unlisted person's, the author's or an earlier commit's approvals and a passing review check is enough, and a listed person's yes alone is, the one who started the work included; a list no account can satisfy still waits for a review, never for a rule",
  {
    mix: Arbitrary.array(
      pick([
        "a listed bot",
        "an account the host did not say of",
        "an unlisted person",
        "the change's author",
        "a listed person on an earlier commit",
      ]),
      { minLength: 0, maxLength: 8 },
    ),
  },
  ({ mix }) => {
    const empty = mix.flatMap((each) => {
      count("Q2", each);

      return EMPTY_YESES[each];
    });

    for (const [name, { from, who }] of Object.entries(LISTS)) {
      const [first, ...rest] = from;
      const need = [ciNeed([first, ...rest])];
      expect(missing(ciFacts(need, empty)), `${name}: waits`).toEqual(waitsForPerson);
      count("Q2", name);

      if (Option.isSome(who)) {
        // The bot account opened the change, so the person who started the work is not its author.
        expect(
          missing(ciFacts(need, [...empty, approve(who.value)])),
          `${name}: a listed person's yes`,
        ).toEqual([]);
        expect(
          missing(ciFacts(need, [approve(who.value)], { author: author(who.value) })),
          `${name}: but not of their own change`,
        ).toEqual(waitsForPerson);
        count("Q2", "the starter");
      }
    }
  },
  RUNS,
);

it("Q2 scenario: every class was reached", () => {
  expect(reached("Q2")).toEqual(
    [...Object.keys(EMPTY_YESES), ...Object.keys(LISTS), "the starter"].toSorted(),
  );
});

// Q2, an account whose reviews do not agree on its kind. Plant: take a person's `kind` from any of its reviews.
it("Q2 scenario: an account counts as what its newest review says it is: a person before and unsaid or a bot now waits, and the other way round is enough", () => {
  const as = (kind?: "person" | "bot") => account(people.ada.id, kind);
  const need = [ciNeed([people.ada.id])];

  for (const now of [undefined, "bot"] as const) {
    for (const older of [c0, c1]) {
      expect(
        missing(ciFacts(need, [approve(as("person"), older), approve(as(now))])),
        `a person, then ${now ?? "unsaid"}`,
      ).toEqual(waitsForPerson);
    }

    expect(
      missing(ciFacts(need, [approve(as(now)), approve(as("person"))])),
      `${now ?? "unsaid"}, then a person`,
    ).toEqual([]);
  }
});

// Q2, the ghost. Plant: hold back every change of a ghost.
it("Q2 scenario: a ghost is no account, so a listed person's yes is enough for its change, and no yes is not", () => {
  const ofGhost = { author: Author.ghost };
  const need = [ciNeed([people.ada.id])];
  expect(missing(ciFacts(need, [approve(people.ada)], ofGhost)), "a listed person's yes").toEqual(
    [],
  );
  expect(missing(ciFacts(need, [], ofGhost)), "no yes").toEqual(waitsForPerson);
});

// ---------------------------------------------------------------------------------------------------------
// Q3, the judge's half
// ---------------------------------------------------------------------------------------------------------

// Q3. Plant: read unreadable paths as none changed; leave out the red checks.
it.prop(
  "Q3 a change whose paths cannot be read waits for a rule, though every need has its reviews and whatever the CI list, and names the red checks beside it",
  { drawn: allowed, listsCi: drawnBoolean },
  ({ drawn, listsCi }) => {
    const unread = { ci: listsCi ? CI : [], paths: Option.none() };
    expect(missing(factsOf(drawn)), "read, nothing is missing").toEqual([]);
    expect(missing({ ...factsOf(drawn), ...unread }), "unread").toEqual([
      { _tag: "rule", paths: [] },
    ]);
    expect(
      missing({ ...factsOf({ ...drawn, states: new Map() }), ...unread }),
      "unread, and its checks are absent",
    ).toEqual([
      { _tag: "rule", paths: [] },
      { _tag: "checks", names: drawn.rule.checks },
    ]);
  },
  RUNS,
);

const listed: Need["from"] = [people.ada.id];
const fromAda = (over: Partial<Need> = {}) => ciNeed(listed, over);

/** Rules that do not ask a listed person's review of a CI path. Mending the one thing makes `fromAda()` of each. */
const LOOSE: Readonly<Record<string, ReadonlyArray<Need>>> = {
  "no need": [],
  "a need of other paths": [fromAda({ paths: ["docs/**"] })],
  "person: false": [fromAda({ person: false })],
  "approvals: 0": [fromAda({ approvals: 0 })],
  'from: "any"': [ciNeed("any")],
  "the parts split over two needs": [fromAda({ person: false }), ciNeed("any")],
};

// R1, the judge's half. Plant: skip the adequacy check; then drop each of its three parts in turn.
it.prop(
  "R1 for a CI path a rule with no need for it, or one with person false, no approvals or anyone's, waits with `rule` and names the path whatever the reviews say; mended, a listed person's yes is enough; a rule that covers one CI path covers no other, and no rule at all waits",
  { others: Arbitrary.array(drawnBoolean, { minLength: 4, maxLength: 4 }) },
  ({ others }) => {
    const reviews = [
      ...[people.robot, people.unsaid, people.cy, people.bo].filter((_, index) => others[index]),
      people.ada,
    ].map((who) => approve(who));

    for (const [name, needs] of Object.entries(LOOSE)) {
      expect(missing(ciFacts(needs, reviews)), name).toEqual([
        { _tag: "rule", paths: [".github/workflows/check.yaml"] },
      ]);
    }

    expect(missing(ciFacts([fromAda()], reviews)), "mended").toEqual([]);

    const folder = fromAda({ paths: [".github/workflows/**"] });
    const both = {
      paths: Option.some(pathsOf([".github/workflows/check.yaml", ".github/CODEOWNERS"])),
    };
    expect(missing(ciFacts([folder], reviews, both)), "one path of two").toEqual([
      { _tag: "rule", paths: [".github/CODEOWNERS"] },
    ]);
    expect(
      missing(ciFacts([folder, fromAda({ paths: [".github/CODEOWNERS"] })], reviews, both)),
      "each path by its own need",
    ).toEqual([]);
    expect(missing(ciFacts([], reviews, { rule: Option.none() })), "no rule").toEqual([
      { _tag: "rule", paths: [] },
    ]);
    expect(
      missing(ciFacts([], reviews, { paths: Option.some(pathsOf(["README.md"])) })),
      "no CI path changed",
    ).toEqual([]);
    expect(missing(ciFacts([], reviews, { ci: [] })), "a rule judged as it is").toEqual([]);
  },
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// R4
// ---------------------------------------------------------------------------------------------------------

const segment = Arbitrary.all([
  drawnBoolean,
  Arbitrary.array(pick([..."abz09-_ é设:", "\n"]), { minLength: 1, maxLength: 4 }),
]).pipe(Arbitrary.map(([dot, text]) => ({ dot, name: `${dot ? "." : ""}x${text.join("")}` })));

// R4. Plant: leave out `dot: true`; match the path as it is, so a first part such as `C:` is read as a root.
it.prop(
  "R4 a name that starts with a dot matches, at every depth under a pattern, and so does every file under a first folder named like a drive: the need asks its reviews for it, and the CI list covers it",
  {
    segments: Arbitrary.array(segment, { minLength: 1, maxLength: 4 }),
    drive: pick(["", "a:/", "c:/", "C:/", "Z:/"]),
  },
  ({ segments, drive }) => {
    const inner = segments.map((each) => each.name).join("/");
    const under = `${drive}${inner}`;
    const path = `.github/${inner}`;
    count("R4", drive !== "" ? "a first folder like a drive" : "another first folder");

    for (const [index, each] of segments.entries()) {
      if (each.dot) {
        count("R4", `a dot name at depth ${index + 1} of ${segments.length}`);
      }
    }

    const at = (text: string) => ({ paths: Option.some(pathsOf([text])) });
    expect(missing(ciFacts([fromAda()], [], at(path))), path).toEqual(waitsForPerson);
    expect(missing(ciFacts([], [], at(path))), `${path}: on the CI list`).toEqual([
      { _tag: "rule", paths: [path] },
    ]);

    expect(
      missing(ciFacts([], [], { ...at(under), ci: ["**"] })),
      `${under}: on a CI list of everything`,
    ).toEqual([{ _tag: "rule", paths: [under] }]);

    for (const [pattern, text] of [
      ["**", path],
      ["**", under],
      ["*/**", `${under}/last`],
      ["**/*.sh", `${under}/run.sh`],
      ["{docs,**}/*.sh", `${under}/run.sh`],
      [`${"*/".repeat(segments.length)}*`, path],
    ] as const) {
      expect(
        missing(ciFacts([fromAda({ paths: [pattern] })], [], { ...at(text), ci: [] })),
        `${pattern} matches ${text}`,
      ).toEqual([{ _tag: "review", paths: [pattern], person: true }]);
    }
  },
  RUNS,
);

it("R4 scenario: a dot name was drawn at every depth, and a first folder like a drive", () => {
  expect(reached("R4")).toEqual(
    [
      ...[1, 2, 3, 4].flatMap((of) =>
        Array.from({ length: of }, (_, index) => `a dot name at depth ${index + 1} of ${of}`),
      ),
      "a first folder like a drive",
      "another first folder",
    ].toSorted(),
  );
});

// ---------------------------------------------------------------------------------------------------------
// R5
// ---------------------------------------------------------------------------------------------------------

/** Endings and parts that no path has, after a drawn start: a pattern with one matches no file. */
const NEVER = [
  (start: string) => `${start}/`,
  (start: string) => `${start}/**/`,
  (start: string) => `${start}/.`,
  (start: string) => `${start}/../a.md`,
  (start: string) => `../${start}`,
  () => ".",
  () => "/",
];

const starts = pick([".github", "docs", "**", "*", "{docs,.github}", "src/**", "C:"]);
const decodes = {
  "a need": (pattern: string) =>
    Result.isSuccess(Schema.decodeUnknownResult(Need)({ ...fromAda(), paths: [pattern] })),
  "a CI list": (pattern: string) =>
    Result.isSuccess(
      Schema.decodeUnknownResult(Terms)({ rule: { checks: [], needs: [] }, ci: [...CI, pattern] }),
    ),
};

// R5. Plant: accept every text that is not empty; refuse a leading `/` or `!`; take any text on the CI list of an ask's terms.
it.prop(
  "R5 a pattern that ends in `/` or `/.`, is `.`, or has a `..` part and no braces matches no path, and is refused as it is decoded, in a need and on the CI list of an ask's terms; one that can match some path is taken in both and matches it",
  { start: starts, segments: Arbitrary.array(segment, { minLength: 1, maxLength: 3 }) },
  ({ start, segments }) => {
    const name = segments.map((each) => each.name).join("/");
    const isTouched = (pattern: string, path: string) =>
      missing(
        ciFacts([fromAda({ paths: [pattern] })], [], {
          ci: [],
          paths: Option.some(pathsOf([path])),
        }),
      ).length > 0;

    const isTaken = (pattern: string, taken: boolean) => {
      for (const [place, decode] of Object.entries(decodes)) {
        expect(decode(pattern), `${pattern} in ${place}`).toBe(taken);
      }
    };
    isTaken(start, true);

    for (const never of NEVER) {
      const pattern = never(start);
      // A brace may hold the step up in one of its parts alone, so only the endings are refused there.
      const isRefused = !(start.includes("{") && pattern.includes(".."));
      isTaken(pattern, !isRefused);

      for (const path of [name, `docs/${name}`, `.github/${name}`, "docs", "a.md", "docs/a.md"]) {
        expect(isTouched(pattern, path), `${pattern} matches no ${path}`).toBe(false);
      }
    }

    for (const [pattern, path] of [
      ["/.github/**", `.github/${name}`],
      ["!docs/**", `!docs/${name}`],
      ["{docs/,a.md}", "a.md"],
      ["{docs/../b,a.md}", "a.md"],
      ["docs/..a", "docs/..a"],
      ["docs/a.", "docs/a."],
    ] as const) {
      isTaken(pattern, true);
      expect(isTouched(pattern, path), `${pattern} matches ${path}`).toBe(true);
    }
  },
  RUNS,
);
