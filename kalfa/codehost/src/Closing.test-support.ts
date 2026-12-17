// The values and generators the closing-issues laws share: a world of change requests (the core's `scene`), the issues they close, the edits a
// person makes between two reads, and the order a host may answer in. `ClosingTest.test-support.ts`, `Read.test.ts` and each runner read
// them, so the memory host and GitHub meet the same classes.
//
// The plan's classes, each made by every world, so no run can miss one:
// (a) change requests of all four states in the asked repository, and in a second one holding the same numbers; the filters of `filtersFor`.
// (b) a change request that closes none, one that closes one, one that closes several; one issue closed by two change requests; one issue
//     named twice in a seed list.
// (c) an issue of the second repository with the same number as one of the asked repository, both closed by one change request.
// (d) `most` from 1 to 4, with exactly `most` and `most + 1` of each count (`limitWorld`).
// (e) edits between two reads: a list replaced, one emptied, one grown.
// (k) every seed list is out of order, so a host that keeps host order shows.
// Issue numbers have seven digits: no path, change number or count of a world holds seven digits in a row, so a span law can look for them.
import { Arbitrary, Schema } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import {
  between,
  changeId,
  listing,
  passes,
  path,
  scene,
  type World,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as Issue from "./Issue.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

type Links = ReadonlyArray<readonly [ChangeRequest.ChangeRequestId, ReadonlyArray<Issue.IssueId>]>;

export const issueId = (repository: RepositoryPath, number: number): Issue.IssueId =>
  new Issue.IssueId({ repository, number: Schema.decodeUnknownSync(Issue.IssueNumber)(number) });

/** The order every answer's issues come in: the repository path as exact text, then the number. Written here by its rule. */
const byPathThenNumber = (a: Issue.IssueId, b: Issue.IssueId): number =>
  a.repository === b.repository ? a.number - b.number : a.repository < b.repository ? -1 : 1;

/** One issue as plain text, for a law to compare: no two issues give the same text. */
export const issueText = (id: Issue.IssueId): string => JSON.stringify([id.repository, id.number]);

/** What one list must read as: sorted, each issue once. */
export const expectedList = (issues: ReadonlyArray<Issue.IssueId>): ReadonlyArray<string> => [
  ...new Set(issues.toSorted(byPathThenNumber).map(issueText)),
];

/** A closing world drawn: the core's scene, a base issue number, and which pool issues each of the other change requests closes. */
export const closingScene = Arbitrary.all({
  drawn: scene,
  base: between(1_000_000, 9_999_000),
  picks: Arbitrary.array(Arbitrary.array(between(0, 5), { maxLength: 4 }), {
    minLength: 10,
    maxLength: 10,
  }),
});

type ClosingDraw = typeof closingScene extends Arbitrary.Arbitrary<infer A> ? A : never;

export interface ClosingWorld {
  readonly world: World;
  readonly repository: RepositoryPath;
  /** Every issue the host holds, each once. */
  readonly issues: ReadonlyArray<Issue.IssueId>;
  /** What each change request closes, out of order, one issue named twice; a change request left out closes none. */
  readonly closes: Links;
  /** (e): one list replaced, one emptied, one grown, and a change request that closed none now closing some. */
  readonly edits: Links;
  /** The pool issues by name, for a law that looks at one class. */
  readonly named: {
    readonly here: Issue.IssueId;
    readonly hereToo: Issue.IssueId;
    /** (c): the second repository's issue with `here`'s number. */
    readonly there: Issue.IssueId;
    readonly third: Issue.IssueId;
    /** A path that sorts after the asked one only by exact text: `ab` is after `Ab`. */
    readonly lower: Issue.IssueId;
  };
  /** The change requests by role. */
  readonly roles: {
    readonly none: ChangeRequest.ChangeRequestId;
    readonly one: ChangeRequest.ChangeRequestId;
    readonly several: ChangeRequest.ChangeRequestId;
    readonly inOther: ChangeRequest.ChangeRequestId;
  };
}

/** The world of a closing draw. */
export const closingWorld = ({ drawn, base, picks }: ClosingDraw): ClosingWorld => {
  const world = worldFrom(drawn);
  const { repository, other } = world;
  const [first, second] = drawn.parts;
  const third = path(`Ab${first}/${second}y`);
  const lowered = path(`ab${first}q/${second}`);
  const here = issueId(repository, base);
  const hereToo = issueId(repository, base + 1);
  const there = issueId(other, base);
  const thirdIssue = issueId(third, base + 2);
  const lower = issueId(lowered, base + 3);
  const otherToo = issueId(other, base + 4);
  const pool = [here, hereToo, there, thirdIssue, lower, otherToo];
  const n = drawn.number;
  const roles = {
    none: changeId(repository, n),
    one: changeId(repository, n + 1),
    several: changeId(repository, n + 2),
    inOther: changeId(other, n),
  };
  const fixed: Links = [
    [roles.one, [here]],
    // (b) `here` twice and closed by `one` too; (c) `there` has `here`'s number; (k) out of order.
    [roles.several, [lower, there, here, thirdIssue, here]],
    [roles.inOther, [hereToo, otherToo]],
  ];
  const rest = world.held
    .map((each) => each.id)
    .filter(
      (id) =>
        ![roles.none, roles.one, roles.several, roles.inOther].some((role) => sameChange(role, id)),
    );
  const drawnLinks: Links = rest.map((id, index) => [
    id,
    (picks[index] ?? []).map((at) => pool[at] ?? here).toReversed(),
  ]);

  return {
    world,
    repository,
    issues: pool,
    closes: [...fixed, ...drawnLinks],
    edits: [
      [roles.several, [hereToo, thirdIssue]],
      [roles.one, []],
      [roles.none, [otherToo, here]],
    ],
    named: { here, hereToo, there, third: thirdIssue, lower },
    roles,
  };
};

export const sameChange = (
  a: ChangeRequest.ChangeRequestId,
  b: ChangeRequest.ChangeRequestId,
): boolean => a.repository === b.repository && a.number === b.number;

/** What a read of `repository` with `filter` must give, from the held change requests and the links, written by the rule. */
export const expectedAnswer = (
  held: ReadonlyArray<ChangeRequest.ChangeRequest>,
  links: Links,
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
): ReadonlyArray<readonly [number, ReadonlyArray<string>]> =>
  held
    .filter((each) => each.id.repository === repository && passes(filter, each))
    .toSorted((a, b) => a.id.number - b.id.number)
    .map((each) => [
      each.id.number,
      expectedList(links.findLast(([id]) => sameChange(id, each.id))?.[1] ?? []),
    ]);

/** Links after edits: an edit replaces the whole list of its change request. */
export const edited = (links: Links, edits: Links): Links => [
  ...links.filter(([id]) => !edits.some(([edit]) => sameChange(edit, id))),
  ...edits,
];

/** (d): `most` from 1 to 4, and a scene. */
export const limitScene = Arbitrary.all({
  drawn: scene,
  most: between(1, 4),
  base: between(1_000_000, 9_999_000),
});

type LimitDraw = typeof limitScene extends Arbitrary.Arbitrary<infer A> ? A : never;

/** (d): change requests of one repository, `most` and `most + 1` of them, and `most + 1` issues for one change request to close. */
export const limitWorld = ({ drawn, most, base }: LimitDraw) => {
  const world = worldFrom(drawn);
  const changeRequests = listing(world, world.repository, most + 1, drawn.number);
  const issues = Array.from({ length: most + 1 }, (_, index) =>
    issueId(world.repository, base + index),
  );

  return { world, most, changeRequests, issues };
};

/** Everything, for a read that lets every change request through. */
export const everything = new ChangeRequest.Filter({});
