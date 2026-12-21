// The values and generators the laws of `@kalfa/codehost` share: a scene drawn from plain text and numbers, the world of change requests it makes,
// the stand-in adapters that answer wrongly or honestly, and a recorder for spans. `CodeHostTest.test-support.ts` and this package's own laws
// both read them, so a host adapter passes the same laws as `/memory` does.
//
// A generator's reach is part of its law: `reached` names the classes the plan's Generators section lists, each one read off the drawn value itself, so a
// class dropped from a generator fails the law that names it, loudly.
import { expect } from "@effect/vitest";
import {
  Arbitrary,
  Duration,
  Effect,
  Fiber,
  Option,
  Predicate,
  Schema,
  type Tracer,
  Tracer as Trace,
} from "effect";

import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import type * as CodeHost from "./CodeHost.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import type * as Read from "./Read.ts";
import * as RepositoryPath from "./RepositoryPath.ts";
import * as Settings from "./Settings.ts";

export const SEED = 119120;

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const alphabetText = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

const HEX = [..."0123456789abcdef"];

/** Past U+024F inside the Basic Multilingual Plane, from U+E000 up, and outside the plane. */
const WIDE = ["é", "ɐ", "设", "ｚ", "\u{1F600}"];

/** The opening and closing marks of the word a law looks for in a span: no part of a path or a number holds either. */
const MARKS = ["«", "»"] as const;

// ---------------------------------------------------------------------------------------------------------
// Branded values, made from text
// ---------------------------------------------------------------------------------------------------------

export const path = (text: string): RepositoryPath.RepositoryPath =>
  Schema.decodeUnknownSync(RepositoryPath.RepositoryPath)(text);

const number = (value: number): ChangeRequest.ChangeNumber =>
  Schema.decodeUnknownSync(ChangeRequest.ChangeNumber)(value);

export const accountId = (value: number): HostAccount.AccountId =>
  Schema.decodeUnknownSync(HostAccount.AccountId)(value);

// The commit id and the branch name are the schemas of the change request's own fields, so this file, which the shared laws load, imports no other package.
const Commit = ChangeRequest.Draft.fields.newest;

const Branch = ChangeRequest.Draft.fields.target;

type CommitId = typeof Commit.Type;

type BranchName = typeof Branch.Type;

const commit = (text: string): CommitId => Schema.decodeUnknownSync(Commit)(text);

const branch = (text: string): BranchName => Schema.decodeUnknownSync(Branch)(text);

const most = (value: number): Settings.Most => Schema.decodeUnknownSync(Settings.Most)(value);

export const withMost = (value: number): Settings.Values => ({ most: most(value) });

/** Twenty turns for other fibers, with the clock still: what needs no wait, such as a watch's first read, ends in them. */
export const turns: Effect.Effect<void> = Effect.forEach(
  Array.from({ length: 20 }),
  () => Effect.yieldNow,
  { discard: true },
);

/** The fiber's answer, once it has one: a law never waits on a pull the clock or the host did not finish. */
export const finished = <A, E>(fiber: Fiber.Fiber<A, E>, label: string): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    expect(fiber.pollUnsafe(), `${label}: it has its answer`).not.toBe(undefined);
    return Fiber.join(fiber);
  });

/** How a service a test makes by hand watches: it reads again after each 30 seconds of the clock. Plain data, as `Watching` is. */
export const polled: CodeHost.Watching = { _tag: "Polled", every: Duration.seconds(30) };

export const changeId = (
  repository: RepositoryPath.RepositoryPath,
  value: number,
): ChangeRequest.ChangeRequestId =>
  new ChangeRequest.ChangeRequestId({ repository, number: number(value) });

// ---------------------------------------------------------------------------------------------------------
// The scene: plain drawn text and numbers
// ---------------------------------------------------------------------------------------------------------

/** A part of a repository path: a letter first (so never `.` or `..`), then letters of both cases, digits, marks and wide characters. */
const pathPart: Arbitrary.Arbitrary<string> = alphabetText(
  [...LOWER, ...UPPER, ...DIGITS, "-", "_", ".", ...WIDE],
  0,
  6,
).pipe(Arbitrary.map((rest) => `r${rest}`));

/** A part of a branch name by git's rules: a letter first, no `..`, no `.lock` or `.` at the end. */
const branchPart: Arbitrary.Arbitrary<string> = alphabetText(
  [...LOWER, ...DIGITS, "-", "_", ".", "!", "+", ...WIDE],
  0,
  8,
).pipe(
  Arbitrary.map((rest) =>
    `b${rest}`
      .replaceAll("..", ".x")
      .replace(/\.$/u, ".x")
      .replace(/\.lock$/u, ".lockx"),
  ),
);

const hexText = alphabetText(HEX, 39, 39);

/** A line of text: letters, spaces and wide characters, no line break. */
const wordText: Arbitrary.Arbitrary<string> = alphabetText(
  [...LOWER, ...UPPER, " ", ...WIDE],
  0,
  16,
);

/** The marker word: it holds the marks, so no repository path, number or state word holds it by chance. */
const markerText = alphabetText(LOWER, 1, 6).pipe(
  Arbitrary.map((word) => `${MARKS[0]}${word}${MARKS[1]}`),
);

interface Scene {
  readonly parts: readonly [string, string];
  readonly number: number;
  readonly branches: readonly [string, string, string];
  readonly hexes: readonly [string, string, string];
  readonly words: readonly [string, string, string];
  readonly marker: string;
  readonly other: string;
  readonly account: number;
  readonly most: number;
}

/** One drawn scene: everything a world is made of. */
export const scene: Arbitrary.Arbitrary<Scene> = Arbitrary.all({
  parts: Arbitrary.all([pathPart, pathPart]),
  number: between(1, 5000),
  branches: Arbitrary.all([branchPart, branchPart, branchPart]),
  hexes: Arbitrary.all([hexText, hexText, hexText]),
  words: Arbitrary.all([wordText, wordText, wordText]),
  marker: markerText,
  other: markerText,
  account: between(1_000_000_001, 1_900_000_000),
  most: between(1, 5),
});

// ---------------------------------------------------------------------------------------------------------
// Change requests
// ---------------------------------------------------------------------------------------------------------

type Tag = "Draft" | "Open" | "Merged" | "Closed";

const TAGS: ReadonlyArray<Tag> = ["Draft", "Open", "Merged", "Closed"];

/** Everything a change request is made of, as plain parts. */
interface Spec {
  readonly tag: Tag;
  readonly repository: RepositoryPath.RepositoryPath;
  readonly number: number;
  readonly source: ChangeRequest.SourceBranch;
  readonly target: BranchName;
  readonly newest: CommitId;
  readonly mergedAs: CommitId;
  readonly title: string;
  readonly description: string;
  readonly author: Author.Author;
}

const build = (spec: Spec): ChangeRequest.ChangeRequest => {
  const fields = {
    id: changeId(spec.repository, spec.number),
    source: spec.source,
    target: spec.target,
    newest: spec.newest,
    title: spec.title,
    description: spec.description,
    author: spec.author,
  };

  switch (spec.tag) {
    case "Draft":
      return new ChangeRequest.Draft(fields);
    case "Open":
      return new ChangeRequest.Open(fields);
    case "Closed":
      return new ChangeRequest.Closed(fields);
    case "Merged":
      return new ChangeRequest.Merged({ ...fields, mergedAs: spec.mergedAs });
  }
};

/** The spec a change request was built from, so a law can change one thing of it. */
const specFrom = (changeRequest: ChangeRequest.ChangeRequest): Spec => ({
  tag: changeRequest._tag,
  repository: changeRequest.id.repository,
  number: changeRequest.id.number,
  source: changeRequest.source,
  target: changeRequest.target,
  newest: changeRequest.newest,
  mergedAs: Predicate.isTagged(changeRequest, "Merged")
    ? changeRequest.mergedAs
    : changeRequest.newest,
  title: changeRequest.title,
  description: changeRequest.description,
  author: changeRequest.author,
});

export const byNumber = (a: ChangeRequest.ChangeRequest, b: ChangeRequest.ChangeRequest): number =>
  a.id.number - b.id.number;

/** Order by number, and by repository text where two hold the same number: a total order over everything a host holds. */
export const byId = (a: ChangeRequest.ChangeRequest, b: ChangeRequest.ChangeRequest): number =>
  a.id.number - b.id.number ||
  (a.id.repository < b.id.repository ? -1 : a.id.repository > b.id.repository ? 1 : 0);

/** The same change request, or none: ids are the same when the repository text and the number are. */
const sameId = (a: ChangeRequest.ChangeRequestId, b: ChangeRequest.ChangeRequestId): boolean =>
  a.repository === b.repository && a.number === b.number;

/** The same source repository: two named ones of the same text, or two that are gone. */
const sameRepository = (
  a: Option.Option<RepositoryPath.RepositoryPath>,
  b: Option.Option<RepositoryPath.RepositoryPath>,
): boolean => (Option.isNone(a) ? Option.isNone(b) : Option.isSome(b) && a.value === b.value);

const isGhost = Author.Author.isAnyOf(["Ghost"]);

/** The same author, by hand and not by `Equal`: both the ghost, or two accounts of one id, whatever their names. */
const sameAuthor = (a: Author.Author, b: Author.Author): boolean =>
  Author.Author.match(a, {
    Account: ({ account }) =>
      Author.Author.match(b, {
        Account: (other) => other.account.id === account.id,
        Ghost: () => false,
      }),
    Ghost: () => isGhost(b),
  });

/**
 * What the filter must give, written here by its rule and not by `Filter.matches`: the state is listed (or no list), the source is the filter's (or
 * none) and the author is the filter's (or none).
 */
export const passes = (
  filter: ChangeRequest.Filter,
  changeRequest: ChangeRequest.ChangeRequest,
): boolean =>
  (filter.states === undefined || filter.states.includes(changeRequest._tag)) &&
  (filter.source === undefined ||
    (sameRepository(filter.source.repository, changeRequest.source.repository) &&
      filter.source.name === changeRequest.source.name)) &&
  (filter.author === undefined || sameAuthor(filter.author, changeRequest.author));

/** The change requests of one repository that pass a filter, ordered by number: the answer every honest adapter gives. */
export const modelList = (
  held: ReadonlyArray<ChangeRequest.ChangeRequest>,
  repository: RepositoryPath.RepositoryPath,
  filter: ChangeRequest.Filter,
): ReadonlyArray<ChangeRequest.ChangeRequest> =>
  held
    .filter((each) => each.id.repository === repository && passes(filter, each))
    .toSorted(byNumber);

/** A change request as plain data, whole: `Equal` on an account looks at its id only, so a law that must see a name too compares this. */
export const plain = (changeRequest: ChangeRequest.ChangeRequest) =>
  Schema.encodeSync(ChangeRequest.ChangeRequest)(changeRequest);

// ---------------------------------------------------------------------------------------------------------
// The world a scene makes
// ---------------------------------------------------------------------------------------------------------

export interface World {
  readonly scene: Scene;
  /** The repository the laws ask about. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** Another repository that holds change requests of its own, one of them with a number also held in `repository`. */
  readonly other: RepositoryPath.RepositoryPath;
  /** A repository the host holds nothing for. */
  readonly empty: RepositoryPath.RepositoryPath;
  /** Everything the host holds, the highest number first, so a host that does not order its list shows. */
  readonly held: ReadonlyArray<ChangeRequest.ChangeRequest>;
  /** The marker word: every title, description and account name of the world holds it, and no span may. */
  readonly marker: string;
  /** The branch three change requests share by name: one is in `repository`, one, a fork's, is in `other`, and one's repository is gone. */
  readonly shared: BranchName;
  /** Ids the host holds nothing for: a held number in a repository that has none (f), and a number the repository does not hold (g). */
  readonly unheld: {
    readonly f: ChangeRequest.ChangeRequestId;
    readonly g: ChangeRequest.ChangeRequestId;
  };
  /** Two accounts with one id and two names, and two with one name and two ids (l). */
  readonly accounts: {
    readonly sameId: readonly [HostAccount.HostAccount, HostAccount.HostAccount];
    readonly sameName: readonly [HostAccount.HostAccount, HostAccount.HostAccount];
  };
  /** A limit far above any list of the world, so only a law about the limit meets it; such a law draws its own, `scene.most`. */
  readonly settings: Settings.Values;
}

/** An account, with the marker word in its name. */
const hostAccount = (id: number, name: string): HostAccount.HostAccount =>
  new HostAccount.HostAccount({ id: accountId(id), name });

const sourceBranch = (
  repository: RepositoryPath.RepositoryPath,
  name: string,
): ChangeRequest.SourceBranch =>
  new ChangeRequest.SourceBranch({ repository: Option.some(repository), name: branch(name) });

/** A source branch whose repository is gone: the host still names the branch. */
const goneSource = (name: string): ChangeRequest.SourceBranch =>
  new ChangeRequest.SourceBranch({ repository: Option.none(), name: branch(name) });

/** Every text an author shows, its account's name and id, or none for the ghost, which holds neither. */
export const accountTexts = (author: Author.Author): ReadonlyArray<string> =>
  Author.Author.match(author, {
    Account: ({ account }) => [...forms(account.name), String(account.id)],
    Ghost: () => [],
  });

/** The branch of (l2), the change request by the ghost: a name of its own, so a filter can name its source. */
const ghostBranch = (drawn: Scene): string => `${drawn.branches[1]}-8`;

/** An author that is an account. */
const by = (account: HostAccount.HostAccount): Author.Account => new Author.Account({ account });

/** The world of a scene. */
export const worldFrom = (drawn: Scene): World => {
  const [first, second] = drawn.parts;

  // Mixed case on purpose: a path is kept exactly as written.
  const repository = path(`Ab${first}/${second}`);
  const other = path(`Ab${first}x/${second}`);
  const empty = path(`Ab${first}/${second}z`);
  const [one, two, three] = drawn.branches;
  const target = branch("main");
  const shared = branch(`${one}/${two}设`);
  const a = hostAccount(drawn.account, `${drawn.marker} ${drawn.words[0]}`);
  const b = hostAccount(drawn.account + 1, `${drawn.other} ${drawn.words[1]}`);

  const base = {
    repository,
    target,
    newest: commit(`a${drawn.hexes[0]}`),
    mergedAs: commit(`b${drawn.hexes[1]}`),
    author: by(a),
  };

  const text = (n: number) => ({
    title: `${drawn.marker} ${drawn.words[n % 3]} 设 \u{1F600}`,
    description:
      n === 4
        ? ""
        : `${drawn.marker} ${drawn.words[(n + 1) % 3]}\n\n${drawn.words[(n + 2) % 3]} \u{1F600}`,
  });

  const n = drawn.number;

  const inRepository: ReadonlyArray<Spec> = [
    { ...base, ...text(0), tag: "Draft", number: n, source: sourceBranch(repository, shared) },
    {
      ...base,
      ...text(1),
      tag: "Open",
      number: n + 1,
      source: sourceBranch(repository, `${two}-1`),
      author: by(b),
    },
    {
      ...base,
      ...text(2),
      tag: "Merged",
      number: n + 2,
      source: sourceBranch(repository, `${three}-2`),
    },
    {
      ...base,
      ...text(3),
      tag: "Closed",
      number: n + 3,
      source: sourceBranch(repository, `${one}-3`),
      author: by(b),
    },
    // A fork's: its source branch is in another repository than its target, and it has the name of another one's.
    { ...base, ...text(4), tag: "Open", number: n + 4, source: sourceBranch(other, shared) },
    {
      ...base,
      ...text(5),
      tag: "Draft",
      number: n + 5,
      source: sourceBranch(repository, `${three}-5`),
    },
    // (e2) and (q2): a source whose repository is gone, with the name the one here and the fork's share.
    { ...base, ...text(6), tag: "Closed", number: n + 6, source: goneSource(shared) },
    // (l2): an author the host no longer has, the ghost.
    {
      ...base,
      ...text(8),
      tag: "Draft",
      number: n + 8,
      source: sourceBranch(repository, ghostBranch(drawn)),
      author: Author.ghost,
    },
  ];

  const inOther: ReadonlyArray<Spec> = [
    {
      ...base,
      ...text(6),
      repository: other,
      tag: "Open",
      number: n,
      source: sourceBranch(other, shared),
      author: by(b),
    },
    {
      ...base,
      ...text(7),
      repository: other,
      tag: "Draft",
      number: n + 7,
      source: sourceBranch(other, `${one}-7`),
    },
  ];

  return {
    scene: drawn,
    repository,
    other,
    empty,
    held: [...inRepository, ...inOther].map(build).toSorted((x, y) => y.id.number - x.id.number),
    marker: drawn.marker,
    shared,
    unheld: { f: changeId(empty, n), g: changeId(repository, n + 99) },
    accounts: {
      sameId: [hostAccount(drawn.account, a.name), hostAccount(drawn.account, `${a.name}x`)],
      sameName: [hostAccount(drawn.account, a.name), hostAccount(drawn.account + 2, a.name)],
    },
    settings: withMost(1000),
  };
};

/** `count` change requests of one repository, numbered from `from`, cycling through the four classes: a list of an exact length. */
export const listing = (
  world: World,
  repository: RepositoryPath.RepositoryPath,
  count: number,
  from: number,
): ReadonlyArray<ChangeRequest.ChangeRequest> =>
  Array.from({ length: count }, (_, index) =>
    build({
      tag: TAGS[index % TAGS.length] ?? "Draft",
      repository,
      number: from + index,
      source: sourceBranch(repository, `${world.scene.branches[0]}-${from + index}`),
      target: branch("main"),
      newest: commit(`a${world.scene.hexes[0]}`),
      mergedAs: commit(`b${world.scene.hexes[1]}`),
      title: `${world.marker} list ${index}`,
      description: "",
      author: by(hostAccount(world.scene.account, `${world.marker} person`)),
    }),
  );

/** A change request that is not the one it was, as a person would change it: it ends up another class, with another title and another newest commit. */
export const revised = (
  changeRequest: ChangeRequest.ChangeRequest,
  world: World,
): ChangeRequest.ChangeRequest => {
  const spec = specFrom(changeRequest);

  return build({
    ...spec,
    tag: spec.tag === "Open" ? "Merged" : "Open",
    title: `${spec.title} edited`,
    newest: commit(`c${world.scene.hexes[2]}`),
    mergedAs: commit(`d${world.scene.hexes[2]}`),
  });
};

/** The filters of C4 for a world: each one cuts the repository's list another way. */
export const filtersFor = (
  world: World,
): ReadonlyArray<readonly [label: string, filter: ChangeRequest.Filter]> => {
  const here = sourceBranch(world.repository, world.shared);
  const fork = sourceBranch(world.other, world.shared);
  const nothing = sourceBranch(world.repository, "zz-no-such-branch");

  return [
    ["no key", new ChangeRequest.Filter({})],
    ["draft and open", new ChangeRequest.Filter({ states: ["Draft", "Open"] })],
    ["merged", new ChangeRequest.Filter({ states: ["Merged"] })],
    ["closed", new ChangeRequest.Filter({ states: ["Closed"] })],
    ["every state", new ChangeRequest.Filter({ states: ["Draft", "Open", "Merged", "Closed"] })],
    ["the source here", new ChangeRequest.Filter({ source: here })],
    ["the fork's source with the same name", new ChangeRequest.Filter({ source: fork })],
    ["a source no one has", new ChangeRequest.Filter({ source: nothing })],
    [
      "the gone source with the same name",
      new ChangeRequest.Filter({ source: goneSource(world.shared) }),
    ],
    ["open from the fork", new ChangeRequest.Filter({ states: ["Open"], source: fork })],
    ["merged from here", new ChangeRequest.Filter({ states: ["Merged"], source: here })],
    // (u): `a`'s id under another name, so only an account compared by id passes `a`'s change requests.
    ["a by another name", new ChangeRequest.Filter({ author: by(world.accounts.sameId[1]) })],
    // (u2)
    ["the ghost", new ChangeRequest.Filter({ author: Author.ghost })],
    // (u3): a state, a source and an author together.
    [
      "draft here by the ghost",
      new ChangeRequest.Filter({
        states: ["Draft"],
        source: sourceBranch(world.repository, ghostBranch(world.scene)),
        author: Author.ghost,
      }),
    ],
  ];
};

// ---------------------------------------------------------------------------------------------------------
// Reach
// ---------------------------------------------------------------------------------------------------------

/** The classes of the plan's Generators section a world reaches, each read off the world, in the plan's order. */
export const reached = (world: World): string => {
  const { held } = world;
  const inRepository = held.filter((each) => each.id.repository === world.repository);
  const inOther = held.filter((each) => each.id.repository === world.other);
  const names = held.map((each) => each.source.name);
  const filters = filtersFor(world).map(([, filter]) => filter);

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    ["a", held.some(Predicate.isTagged("Draft"))],
    ["b", held.some(Predicate.isTagged("Open"))],
    ["c", held.some((each) => Predicate.isTagged(each, "Merged") && each.mergedAs !== each.newest)],
    ["d", held.some(Predicate.isTagged("Closed"))],
    [
      "e",
      held.some((each) =>
        Option.exists(each.source.repository, (path) => path !== each.id.repository),
      ),
    ],
    ["e2", held.some((each) => Option.isNone(each.source.repository))],
    [
      "f",
      inOther.some((each) => inRepository.some((there) => there.id.number === each.id.number)) &&
        !held.some((each) => sameId(each.id, world.unheld.f)),
    ],
    ["g", !held.some((each) => sameId(each.id, world.unheld.g))],
    ["k", !held.some((each) => each.id.repository === world.empty)],
    [
      "l",
      world.accounts.sameId[0].id === world.accounts.sameId[1].id &&
        world.accounts.sameId[0].name !== world.accounts.sameId[1].name &&
        world.accounts.sameName[0].name === world.accounts.sameName[1].name &&
        world.accounts.sameName[0].id !== world.accounts.sameName[1].id,
    ],
    ["l2", held.some((each) => isGhost(each.author))],
    [
      "p",
      held.some((each) => Predicate.isTagged(each, "Draft") || Predicate.isTagged(each, "Open")) &&
        held.some(Predicate.isTagged("Merged")),
    ],
    [
      "q",
      held.some((each) =>
        held.some(
          (that) =>
            that !== each &&
            that.source.name === each.source.name &&
            Option.isSome(that.source.repository) &&
            Option.isSome(each.source.repository) &&
            that.source.repository.value !== each.source.repository.value,
        ),
      ),
    ],
    [
      "q2",
      held.some(
        (each) =>
          Option.isNone(each.source.repository) &&
          held.filter(
            (that) =>
              Option.isSome(that.source.repository) && that.source.name === each.source.name,
          ).length >= 2,
      ),
    ],
    [
      "r",
      held.every((each) => each.title.includes(world.marker)) &&
        held.some((each) => each.title.includes("设") && each.title.includes("\u{1F600}")) &&
        held.some((each) => each.description.includes("\n")) &&
        held.some((each) => each.description === "") &&
        held.every((each) =>
          Author.Author.match(each.author, {
            Account: ({ account }) => account.name.length > 0,
            Ghost: () => true,
          }),
        ),
    ],
    ["s", names.some((name) => name.includes("/") && /\P{ASCII}/u.test(name))],
    [
      "u",
      filters.some(
        (filter) =>
          filter.author !== undefined &&
          Author.Author.match(filter.author, {
            Account: ({ account }) =>
              inRepository.some((each) =>
                Author.Author.match(each.author, {
                  Account: (one) =>
                    one.account.id === account.id && one.account.name !== account.name,
                  Ghost: () => false,
                }),
              ),
            Ghost: () => false,
          }) &&
          inRepository.some((each) => passes(filter, each)),
      ),
    ],
    [
      "u2",
      filters.some(
        (filter) =>
          filter.author !== undefined &&
          isGhost(filter.author) &&
          filter.states === undefined &&
          filter.source === undefined &&
          inRepository.some((each) => passes(filter, each)),
      ),
    ],
    [
      "u3",
      filters.some(
        (filter) =>
          filter.states !== undefined &&
          filter.source !== undefined &&
          filter.author !== undefined &&
          inRepository.some((each) => passes(filter, each)),
      ),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join(" ");
};

/** What `reached` must give for every world. */
export const REACHED = "a b c d e e2 f g k l l2 p q q2 r s u u2 u3";

// ---------------------------------------------------------------------------------------------------------
// Repository paths (t)
// ---------------------------------------------------------------------------------------------------------

/** A good path of three parts, from a drawn word: the base the refusals break one way at a time. */
export const pathAccepted = (p: string): ReadonlyArray<readonly [label: string, text: string]> => [
  ["two parts", `a${p}/b`],
  ["three parts", `group${p}/sub/repo`],
  ["a character past ASCII", `a${p}/设\u{1F600}`],
  ["mixed letter case, kept as written", `Ab${p}/CdEf`],
  ["a dot, a dash and an underscore inside a part", `a${p}.x/b-c_d`],
];

export const pathRefused = (p: string): ReadonlyArray<readonly [label: string, text: string]> => [
  ["the empty text", ""],
  ["one part", `a${p}`],
  ["an empty part", `a${p}//b`],
  ["a leading slash", `/a${p}/b`],
  ["a trailing slash", `a${p}/b/`],
  ["a part .", `a${p}/./b`],
  ["a part ..", `a${p}/../b`],
  ["a first part .", "./b"],
  ["a space", `a${p} /b`],
  ["a space at the start", ` a${p}/b`],
  ["a space at the end", `a${p}/b `],
  ["a tab", `a${p}\t/b`],
  ["a line break", `a${p}\n/b`],
  ["a carriage return", `a${p}\r/b`],
  ["a control character", `a${p}\u0001/b`],
  ["NUL", `a${p}\u0000/b`],
  ["DEL", `a${p}\u007F/b`],
  ["a lone high surrogate", `a${p}\uD800/b`],
  ["a lone low surrogate", `a${p}/b\uDC00`],
  ["a colon", `a${p}:x/b`],
  ["a hash", `a${p}#x/b`],
  ["U+FEFF", `a${p}\uFEFF/b`],
];

/** Every character of a Unicode class, read off the standard's own property: the classes below are in the Basic Multilingual Plane. */
const charactersMatching = (pattern: RegExp): ReadonlyArray<string> =>
  Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((character) =>
    pattern.test(character),
  );

/** The whole of the Unicode category Cc: U+0000 to U+001F and U+007F to U+009F. */
export const CONTROLS = charactersMatching(/^\p{Cc}$/u);

/** The whole of the White_Space property: the space, the tab and the other line breaks, U+0085, U+00A0, U+2028, U+2029, U+3000 and the rest. */
export const WHITE_SPACE = charactersMatching(/^\p{White_Space}$/u);

/**
 * Every character a Permissions reference id refuses, written as Permissions' own law writes it: each code unit a regular expression's `\s` matches
 * under the `u` flag (U+FEFF among them), then `#` and `:`.
 */
export const REFERENCE_REFUSED: ReadonlyArray<string> = [...charactersMatching(/^\s$/u), "#", ":"];

/** A Permissions reference id, as Permissions' rule writes it: not empty, and no `\s` character, `#` or `:`. */
export const REFERENCE_ID = /^[^\s#:]+$/u;

/** The line breaks past ASCII, which Cc or White_Space alone could each miss. */
const LINE_BREAKS = ["\u0085", "\u2028", "\u2029"] as const;

export const WHOLE_CLASSES = [
  "a Unicode Cc character",
  "a White_Space character",
  "a line break past ASCII",
  "a character a Permissions reference id refuses",
] as const;

/** Where in a path a character of a whole class stands. */
export const placement: Arbitrary.Arbitrary<"inside" | "start" | "end"> = pick([
  "inside",
  "start",
  "end",
]);

const PLACED: Readonly<
  Record<"inside" | "start" | "end", (word: string, character: string) => string>
> = {
  inside: (word, character) => `a${word}${character}x/b`,
  start: (word, character) => `${character}a${word}/b`,
  end: (word, character) => `a${word}/b${character}`,
};

const wholeClasses: ReadonlyArray<readonly [label: string, members: ReadonlyArray<string>]> = [
  [WHOLE_CLASSES[0], CONTROLS],
  [WHOLE_CLASSES[1], WHITE_SPACE],
  [WHOLE_CLASSES[2], LINE_BREAKS],
  [WHOLE_CLASSES[3], REFERENCE_REFUSED],
];

/** Every member of every whole class, each put in a path at a drawn place, with the class it belongs to. */
export const pathRefusedWhole = (
  p: string,
  place: "inside" | "start" | "end",
): ReadonlyArray<readonly [label: string, text: string]> =>
  wholeClasses.flatMap(([label, members]) =>
    members.map((character): readonly [string, string] => [
      `${label} U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")} (${place})`,
      PLACED[place](p, character),
    ]),
  );

export const PATH_ACCEPT_CLASSES = pathAccepted("").map(([label]) => label);

export const PATH_REFUSE_CLASSES = pathRefused("").map(([label]) => label);

/** The part of a path text a law draws: letters and digits. */
export const wordPart: Arbitrary.Arbitrary<string> = alphabetText([...LOWER, ...DIGITS], 0, 8);

// ---------------------------------------------------------------------------------------------------------
// Settings (u)
// ---------------------------------------------------------------------------------------------------------

/** Values the setting refuses, each by one fault. */
export const refusedMost = (
  base: number,
): ReadonlyArray<readonly [label: string, value: number | string]> => [
  ["zero", 0],
  ["a negative number", -base],
  ["a fraction", base + 0.5],
  ["a number written as text", String(base)],
  ["not a number", Number.NaN],
  ["infinity", Number.POSITIVE_INFINITY],
];

// ---------------------------------------------------------------------------------------------------------
// Stand-in adapters
// ---------------------------------------------------------------------------------------------------------

/** What a read of a stand-in was handed. */
export interface Handed {
  readonly most: Array<number>;
}

/** An honest adapter over a plain list: every answer is about what was asked. */
export const truthfulReads = (held: ReadonlyArray<ChangeRequest.ChangeRequest>): Read.Reads => ({
  changeRequest: (id) =>
    Effect.succeed(Option.fromNullishOr(held.find((each) => sameId(each.id, id)))),
  hostSettings: () => Effect.die("settings read not set up"),
  reviews: () => Effect.die("review read not set up"),
  checks: () => Effect.die("check read not set up"),
  closingIssues: () => Effect.die("closing read not set up"),
  changeRequests: (repository, filter) => Effect.succeed(modelList(held, repository, filter)),
  issue: () => Effect.die("issue read not set up"),
  issues: () => Effect.die("issue list read not set up"),
  issueComments: () => Effect.die("issue comment read not set up"),
});

/** A stand-in that is honest except where the caller replaces a function: the replacement is the lie. */
export const lying = (
  held: ReadonlyArray<ChangeRequest.ChangeRequest>,
  lie: Partial<Read.Reads>,
): Read.Reads => ({
  ...truthfulReads(held),
  ...lie,
});

/** An adapter that answers a list of the given items whatever it was asked, and keeps what `most` it was handed. */
export const longReads = (
  items: ReadonlyArray<ChangeRequest.ChangeRequest>,
  handed: Handed,
): Read.Reads => ({
  ...truthfulReads([]),
  changeRequests: (_repository, _filter, limit) =>
    Effect.sync(() => {
      handed.most.push(limit);

      return items;
    }),
});

// ---------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------

/** The three failures a host sets on a read, each made new. */
export const hostErrors: ReadonlyArray<
  Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
> = [
  new Errors.HostUnavailable({}),
  new Errors.HostRefused({ reason: "denied" }),
  new Errors.HostUnreadable({}),
];

/** A failure as a law compares it: its tag, and for a refusal by the host the reason it gives too, as `HostRefused kind`. */
export const failureWord = (failure: { readonly _tag: string }): string =>
  Schema.is(Errors.HostRefused)(failure) ? `${failure._tag} ${failure.reason}` : failure._tag;

// ---------------------------------------------------------------------------------------------------------
// Spans
// ---------------------------------------------------------------------------------------------------------

/** An effect run with a tracer that keeps every span it makes. */
export const traced = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<{ readonly answer: A; readonly spans: ReadonlyArray<Tracer.NativeSpan> }, E, R> =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];

    const tracer = Trace.make({
      span: (options) => {
        const span = new Trace.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const answer = yield* effect.pipe(Effect.withTracer(tracer));

    return { answer, spans };
  });

/** Every text a span shows: its name, each attribute's key and value, and each event's name and attributes. */
export const shown = (span: Tracer.NativeSpan): ReadonlyArray<string> => [
  span.name,
  ...[...span.attributes].flatMap(([key, value]) => [key, String(value)]),
  ...span.events.flatMap((event) => [
    event[0],
    ...Object.entries(event[2]).flatMap(([key, value]) => [key, String(value)]),
  ]),
];

/** A text and its form inside JSON, with its escapes: a span exported as JSON shows either. */
export const forms = (text: string): ReadonlyArray<string> =>
  text === "" ? [] : [text, JSON.stringify(text).slice(1, -1)];

export const stateWord = (tag: Tag): string => {
  switch (tag) {
    case "Draft":
      return "wip";
    case "Open":
      return "open";
    case "Merged":
      return "merged";
    case "Closed":
      return "closed";
  }
};
