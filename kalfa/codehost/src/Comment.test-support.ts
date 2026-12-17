// The values and generators the comment laws share: a scene drawn from the core's own scene, the world of change requests, issues,
// targets and texts it makes, the blank texts `Comment.Text` refuses, and a stand-in comment service that counts what it is handed.
// `CodeHostTest.test-support.ts` and this package's own laws both read them, so a host adapter passes the same laws as
// `/memory` does.
//
// A generator's reach is part of its law: `reachedComments` names the classes of the plan's Generators section, each read off the
// drawn world itself, so a class dropped from the generator fails the law that names it, loudly.
import { Arbitrary, Effect, Schema } from "effect";

import type * as ChangeRequest from "./ChangeRequest.ts";
import {
  between,
  changeId,
  listing,
  scene,
  WHITE_SPACE,
  type World,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as Comment from "./Comment.ts";
import * as Errors from "./Errors.ts";
import type { Adapter } from "./internal/write.ts";
import * as Issue from "./Issue.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

// ---------------------------------------------------------------------------------------------------------
// What a runner seeds and reads back
// ---------------------------------------------------------------------------------------------------------

/** What a new host holds for the comment laws: change requests, and issues by id. */
export interface CommentSeed {
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly issues: ReadonlyArray<Issue.IssueId>;
}

/** A comment a host holds, as a test reads it back: its id, its target, and its text. */
export interface HeldComment {
  readonly id: Comment.CommentId;
  readonly on: Comment.Target;
  readonly text: string;
}

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const text = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

/** The White_Space characters of ASCII: the space, the tab and the line breaks. */
const ASCII_SPACE = [" ", "\t", "\n", "\r", "\f", "\v"] as const;

/** Every White_Space character past ASCII: U+0085, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000. */
export const OTHER_SPACE: ReadonlyArray<string> = WHITE_SPACE.filter(
  (character) => (character.codePointAt(0) ?? 0) > 0x7f,
);

/** Characters that are not white space, one of each width. */
const VISIBLE = ["x", ".", "设", "\u{1F600}"] as const;

export const issueId = (repository: RepositoryPath, number: number): Issue.IssueId =>
  new Issue.IssueId({ repository, number: Schema.decodeUnknownSync(Issue.IssueNumber)(number) });

export const onIssue = (repository: RepositoryPath, number: number): Comment.OnIssue =>
  new Comment.OnIssue({ id: issueId(repository, number) });

export const onChangeRequest = (
  repository: RepositoryPath,
  number: number,
): Comment.OnChangeRequest => new Comment.OnChangeRequest({ id: changeId(repository, number) });

export const commentText = (value: string): Comment.Text =>
  Schema.decodeUnknownSync(Comment.Text)(value);

/** A target as plain text a law compares: its kind, its repository and its number. */
export const targetKey = (on: Comment.Target): string =>
  `${on._tag} ${on.id.repository}#${on.id.number}`;

/** A held comment as plain data, so two lists compare whole with `toEqual`. */
export const plainComment = (held: HeldComment) => ({
  id: held.id,
  on: targetKey(held.on),
  text: held.text,
});

// ---------------------------------------------------------------------------------------------------------
// The scene and the world it makes
// ---------------------------------------------------------------------------------------------------------

interface CommentScene {
  readonly base: Parameters<typeof worldFrom>[0];
  readonly word: string;
  readonly length: number;
  readonly id: number;
}

/** One drawn scene: the core's scene, a word, the length of the long text, and an id a host may give a comment. */
export const commentScene: Arbitrary.Arbitrary<CommentScene> = Arbitrary.all({
  base: scene,
  word: text(LOWER, 1, 6),
  length: between(10_000, 20_000),
  id: between(7_000_000_000, 8_000_000_000),
});

/** A target with the class of the plan's Generators section it draws. */
interface Aimed {
  readonly label: string;
  readonly on: Comment.Target;
}

/** A target a comment is refused on, and the reason the host gives for it. */
interface Unheld extends Aimed {
  readonly refused: "kind" | "missing";
}

/** A text with the class it draws. */
interface Texted {
  readonly label: string;
  readonly text: Comment.Text;
}

export interface CommentWorld {
  readonly scene: CommentScene;
  readonly world: World;
  readonly seed: CommentSeed;
  /** The repository every target names, `X`, and its look-alike, `Y`. */
  readonly here: RepositoryPath;
  readonly there: RepositoryPath;
  /** The word every text holds, and no span may. */
  readonly mark: string;
  readonly targets: {
    readonly a: ReadonlyArray<Aimed>;
    readonly b: Aimed;
    readonly c: ReadonlyArray<Aimed>;
    readonly w: ReadonlyArray<Unheld>;
    readonly m: ReadonlyArray<Unheld>;
    /** Held in the look-alike `Y` only, as the other kind. */
    readonly m2: ReadonlyArray<Unheld>;
    readonly n: ReadonlyArray<Unheld>;
  };
  /** The targets a comment posts on: (a), (b) and (c). */
  readonly held: ReadonlyArray<Aimed>;
  /** The targets a comment is refused on: (w), (m), (m2) and (n). */
  readonly unheld: ReadonlyArray<Unheld>;
  /** (t1) to (t5). */
  readonly texts: ReadonlyArray<Texted>;
  /** The text of (t1), for a law that needs one text. */
  readonly line: Comment.Text;
  /** (f): the host is down, says no, or answers what cannot be read. */
  readonly troubles: ReadonlyArray<
    Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
  >;
  /** (y) and (z): whether an unclear comment applies. */
  readonly unclear: ReadonlyArray<boolean>;
}

const FILLER = [..."ab 设\u{1F600}\n"];

/** The texts (t1) to (t5), each holding the mark. */
const textsOf = (mark: string, word: string, length: number): ReadonlyArray<Texted> => {
  const head = [...`${mark} `];
  const long = [
    ...head,
    ...Array.from({ length: length - head.length }, (_, index) => FILLER[index % FILLER.length]),
  ];

  return [
    { label: "(t1) one plain line", text: commentText(`${mark} ${word} done`) },
    {
      label: "(t2) Markdown over lines",
      text: commentText(
        `## ${word} ${mark}\n\n- one\n- two\n\n\`\`\`ts\nconst ${word} = 1;\n\`\`\`\n\n| a | b |\n|---|---|\n| ${word} | 2 |\n\nSee #123, @${word}.`,
      ),
    },
    {
      label: "(t3) past ASCII",
      text: commentText(`${mark} \u{1F600}\u{1F44D}\u{1F3FD} é ñ שלום مرحبا ${word}`),
    },
    {
      label: "(t4) white space at the ends, CRLF and a lone CR",
      text: commentText(` \t${mark}\r\n${word}\rend \n `),
    },
    { label: "(t5) a long text", text: commentText(long.join("")) },
  ];
};

/** The world of a scene: `X` holds a change request of each state and issues, and its look-alike `Y` holds the same numbers as the other kind. */
export const commentWorld = (drawn: CommentScene): CommentWorld => {
  const world = worldFrom(drawn.base);
  const n = drawn.base.number;
  const here = world.repository;
  const there = world.other;
  const [onlyThere] = listing(world, there, 1, n + 30);

  if (onlyThere === undefined) {
    throw new Error("listing gives one change request");
  }

  // `world.held` holds, in X: a Draft n, an Open n + 1, a Merged n + 2, a Closed n + 3, an Open n + 4, a Draft n + 5, a Closed n + 6 and a
  // Draft n + 8; in Y: an Open n and a Draft n + 7.
  const seed: CommentSeed = {
    changeRequests: [...world.held, onlyThere],
    issues: [
      issueId(here, n + 10),
      issueId(here, n + 7),
      issueId(there, n + 5),
      issueId(there, n + 20),
    ],
  };

  const targets: CommentWorld["targets"] = {
    a: [
      { label: "(a) a Draft", on: onChangeRequest(here, n) },
      { label: "(a) an Open", on: onChangeRequest(here, n + 1) },
      { label: "(a) a Merged", on: onChangeRequest(here, n + 2) },
      { label: "(a) a Closed", on: onChangeRequest(here, n + 3) },
    ],
    b: { label: "(b) an issue", on: onIssue(here, n + 10) },
    c: [
      { label: "(c) an issue here, a change request there", on: onIssue(here, n + 7) },
      { label: "(c) a change request here, an issue there", on: onChangeRequest(here, n + 5) },
    ],
    w: [
      {
        label: "(w) an issue asked of a change request's number",
        on: onIssue(here, n + 1),
        refused: "kind",
      },
      {
        label: "(w) a change request asked of an issue's number",
        on: onChangeRequest(here, n + 10),
        refused: "kind",
      },
    ],
    m: [
      {
        label: "(m) an issue held in the look-alike only",
        on: onIssue(here, n + 20),
        refused: "missing",
      },
      {
        label: "(m) a change request held in the look-alike only",
        on: onChangeRequest(here, n + 30),
        refused: "missing",
      },
    ],
    m2: [
      {
        label: "(m2) an issue held in the look-alike only, as a change request",
        on: onIssue(here, n + 30),
        refused: "missing",
      },
      {
        label: "(m2) a change request held in the look-alike only, as an issue",
        on: onChangeRequest(here, n + 20),
        refused: "missing",
      },
    ],
    n: [
      { label: "(n) an issue held nowhere", on: onIssue(here, n + 99), refused: "missing" },
      {
        label: "(n) a change request held nowhere",
        on: onChangeRequest(here, n + 99),
        refused: "missing",
      },
    ],
  };

  const texts = textsOf(world.marker, drawn.word, drawn.length);

  return {
    scene: drawn,
    world,
    seed,
    here,
    there,
    mark: world.marker,
    targets,
    held: [...targets.a, targets.b, ...targets.c],
    unheld: [...targets.w, ...targets.m, ...targets.m2, ...targets.n],
    texts,
    line: texts[0]?.text ?? commentText(world.marker),
    troubles: [
      new Errors.HostUnavailable({}),
      new Errors.HostRefused({ reason: "denied" }),
      new Errors.HostUnreadable({}),
    ],
    unclear: [true, false],
  };
};

/** The classes a world reaches, each read off the seed and the drawn values themselves, in the plan's order. */
export const reachedComments = (world: CommentWorld): string => {
  const { seed, here, there } = world;
  const asChange = (repository: RepositoryPath, number: number) =>
    seed.changeRequests.find(
      (each) => each.id.repository === repository && each.id.number === number,
    );
  const asIssue = (repository: RepositoryPath, number: number) =>
    seed.issues.some((each) => each.repository === repository && each.number === number);
  const heldAs = (on: Comment.Target, repository: RepositoryPath) =>
    on._tag === "OnIssue"
      ? asIssue(repository, on.id.number)
      : asChange(repository, on.id.number) !== undefined;
  const heldAsOther = (on: Comment.Target, repository: RepositoryPath) =>
    on._tag === "OnIssue"
      ? asChange(repository, on.id.number) !== undefined
      : asIssue(repository, on.id.number);
  const nowhere = (on: Comment.Target) =>
    [here, there].every((each) => !heldAs(on, each) && !heldAsOther(on, each));
  const codePoints = (value: string) => [...value];
  const [t1, t2, t3, t4, t5] = world.texts.map((each) => each.text);

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    [
      "a",
      new Set(world.targets.a.map((each) => asChange(here, each.on.id.number)?._tag)).size === 4 &&
        world.targets.a.every((each) => each.on.id.repository === here && heldAs(each.on, here)),
    ],
    [
      "b",
      world.targets.b.on._tag === "OnIssue" &&
        heldAs(world.targets.b.on, here) &&
        !heldAsOther(world.targets.b.on, here),
    ],
    [
      "c",
      world.targets.c.some(
        (each) =>
          each.on._tag === "OnIssue" && heldAs(each.on, here) && heldAsOther(each.on, there),
      ) &&
        world.targets.c.some(
          (each) =>
            each.on._tag === "OnChangeRequest" &&
            heldAs(each.on, here) &&
            heldAsOther(each.on, there),
        ) &&
        world.targets.c.every((each) => !heldAs(each.on, there)),
    ],
    [
      "m",
      world.targets.m.length === 2 &&
        world.targets.m.every(
          (each) => !heldAs(each.on, here) && !heldAsOther(each.on, here) && heldAs(each.on, there),
        ),
    ],
    [
      "m2",
      new Set(world.targets.m2.map((each) => each.on._tag)).size === 2 &&
        world.targets.m2.every(
          (each) =>
            !heldAs(each.on, here) &&
            !heldAsOther(each.on, here) &&
            !heldAs(each.on, there) &&
            heldAsOther(each.on, there),
        ),
    ],
    ["n", world.targets.n.length === 2 && world.targets.n.every((each) => nowhere(each.on))],
    [
      "w",
      new Set(world.targets.w.map((each) => each.on._tag)).size === 2 &&
        world.targets.w.every((each) => !heldAs(each.on, here) && heldAsOther(each.on, here)),
    ],
    ["t1", t1 !== undefined && !/[\r\n]/u.test(t1)],
    [
      "t2",
      t2 !== undefined && ["\n", "```", "|---|", "#123", "@"].every((part) => t2.includes(part)),
    ],
    [
      "t3",
      t3 !== undefined &&
        codePoints(t3).some((each) => (each.codePointAt(0) ?? 0) > 0xffff) &&
        /\p{M}/u.test(t3) &&
        /[\p{Script=Hebrew}\p{Script=Arabic}]/u.test(t3),
    ],
    [
      "t4",
      t4 !== undefined &&
        /^\s/u.test(t4) &&
        /\s$/u.test(t4) &&
        t4.includes("\r\n") &&
        /\r(?!\n)/u.test(t4),
    ],
    ["t5", t5 !== undefined && codePoints(t5).length >= 10_000 && codePoints(t5).length <= 20_000],
    [
      "f",
      ["HostUnavailable", "HostRefused", "HostUnreadable"].every((tag) =>
        world.troubles.some((each) => each._tag === tag),
      ),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join(" ");
};

export const COMMENT_REACHED = "a b c m m2 n w t1 t2 t3 t4 t5 f";

// ---------------------------------------------------------------------------------------------------------
// Blank texts (k)
// ---------------------------------------------------------------------------------------------------------

interface Blanks {
  readonly ascii: string;
  readonly other: string;
  readonly visible: string;
}

/** Drawn white space of ASCII and past it, and one visible character. */
export const blanks: Arbitrary.Arbitrary<Blanks> = Arbitrary.all({
  ascii: text(ASCII_SPACE, 1, 8),
  other: Arbitrary.array(
    between(0, OTHER_SPACE.length - 1).pipe(
      Arbitrary.map((index) => OTHER_SPACE[index] ?? "\u3000"),
    ),
    { minLength: 1, maxLength: 8 },
  ).pipe(Arbitrary.map((characters) => characters.join(""))),
  visible: pick(VISIBLE),
});

/** The blank texts (k1) to (k3), which `Comment.Text` refuses. */
export const blankTexts = (drawn: Blanks): ReadonlyArray<readonly [string, string]> => [
  ["(k1) the empty text", ""],
  ["(k2) spaces, tabs and line breaks only", drawn.ascii],
  ["(k3) white space past ASCII only", drawn.other],
];

/** (k4): white space around one visible character, which passes. */
export const aroundVisible = (drawn: Blanks): string =>
  `${drawn.ascii}${drawn.other}${drawn.visible}${drawn.other}${drawn.ascii}`;

// ---------------------------------------------------------------------------------------------------------
// A stand-in comment service for the core's own law
// ---------------------------------------------------------------------------------------------------------

/** What a stand-in's comment service was handed. */
export interface CommentCalls {
  readonly asks: Array<{ readonly on: Comment.Target; readonly text: Comment.Text }>;
}

/** An adapter's comment function that answers `answer` every time, and keeps each target and text it was handed. */
export const countingComments =
  (
    answer: Effect.Effect<Comment.Posted, Errors.HostUnreadable | Errors.WriteError>,
    calls: CommentCalls,
  ): Adapter<"comment"> =>
  ({ on, text }) =>
    Effect.suspend(() => {
      calls.asks.push({ on, text });

      return answer;
    });
