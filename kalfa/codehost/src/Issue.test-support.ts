// The values and generators the issue laws share: a scene drawn from the core's own scene, the world of issues it makes (classes (a)
// to (f) and (h) of the plan's Generators section), the filters, the model of what a read must give, written here by its rule and not
// by `Filter.matches` or `Since.admits`, and the edits a person makes. `IssueTest.test-support.ts` and this
// package's own laws both read them, so a host adapter passes the same laws as `/memory` does.
//
// Times are whole seconds from a small window, so issues of one second are common. A generator's reach is part of its law:
// `reachedIssues` names the classes, each read off the drawn world itself, so a class dropped from the generator fails loudly.
import { Arbitrary, DateTime, Option, Schema } from "effect";

import { between, scene, worldFrom } from "./CodeHost.test-support.ts";
import * as HostAccount from "./HostAccount.ts";
import * as Issue from "./Issue.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

/** A whole second, as a time. */
export const second = (seconds: number): DateTime.Utc => DateTime.makeUnsafe(seconds * 1000);

/** A time's whole seconds. */
export const secondsOf = (at: DateTime.Utc): number =>
  Math.floor(DateTime.toEpochMillis(at) / 1000);

const issueNumber = (value: number): Issue.IssueNumber =>
  Schema.decodeUnknownSync(Issue.IssueNumber)(value);

export const issueIdOf = (repository: RepositoryPath, number: number): Issue.IssueId =>
  new Issue.IssueId({ repository, number: issueNumber(number) });

const label = (text: string): Issue.Label => Schema.decodeUnknownSync(Issue.Label)(text);

const milestone = (number: number, title: string): Issue.Milestone =>
  new Issue.Milestone({ number: Schema.decodeUnknownSync(Issue.MilestoneNumber)(number), title });

/** What an issue is: open, or closed with one of the three reasons. */
type Kind = "Open" | Issue.ClosedAs;

const KINDS: ReadonlyArray<Kind> = ["Open", "Completed", "NotPlanned", "Duplicate"];

/** Everything an issue is made of, as plain parts. */
interface Spec {
  readonly id: Issue.IssueId;
  readonly kind: Kind;
  readonly title: string;
  readonly labels: ReadonlyArray<Issue.Label>;
  readonly milestone: Option.Option<Issue.Milestone>;
  readonly assignees: ReadonlyArray<HostAccount.HostAccount>;
  readonly at: number;
}

export const issueOf = (spec: Spec): Issue.Issue => {
  const fields = {
    id: spec.id,
    title: spec.title,
    labels: spec.labels,
    milestone: spec.milestone,
    assignees: spec.assignees,
    createdAt: second(spec.at - 1000),
    updatedAt: second(spec.at),
  };

  return spec.kind === "Open"
    ? new Issue.Open(fields)
    : new Issue.Closed({ ...fields, closedAs: spec.kind, closedAt: second(spec.at) });
};

const kindOf = (issue: Issue.Issue): Kind => (issue._tag === "Open" ? "Open" : issue.closedAs);

const specOf = (issue: Issue.Issue): Spec => ({
  ...issue,
  kind: kindOf(issue),
  at: secondsOf(issue.updatedAt),
});

/** A plain open issue of this id, for a seed that needs only an issue to be there, as the comment laws do. */
export const openIssue = (id: Issue.IssueId): Issue.Issue =>
  new Issue.Open({
    id,
    title: "an issue",
    labels: [],
    milestone: Option.none(),
    assignees: [],
    createdAt: second(1_700_000_000),
    updatedAt: second(1_700_000_000),
  });

/** The issue as a person edits it at a later second: another title, the other state, the same id. */
export const edited = (issue: Issue.Issue, at: number): Issue.Issue => {
  const spec = specOf(issue);

  return issueOf({
    ...spec,
    title: `${spec.title} edited`,
    kind: spec.kind === "Open" ? "Duplicate" : "Open",
    at,
  });
};

/** An issue as plain data, whole: `Equal` on an account looks at its id only, so a law that must see a name too compares this. */
export const plainIssue = (issue: Issue.Issue) => Schema.encodeSync(Issue.Issue)(issue);

/** Issues as plain data, by number, so two sets compare whole with `toEqual`. */
export const plainSet = (issues: Iterable<Issue.Issue>) =>
  [...issues].toSorted((a, b) => a.id.number - b.id.number).map(plainIssue);

// ---------------------------------------------------------------------------------------------------------
// The model: what a read must give, by its rule
// ---------------------------------------------------------------------------------------------------------

/** Whether a read from `since` gives the issue, by the rule: a later second, or the same second and a number not given. */
export const admitted = (since: Issue.Since, issue: Issue.Issue): boolean => {
  const at = DateTime.toEpochMillis(since.at);
  const updated = DateTime.toEpochMillis(issue.updatedAt);

  return updated > at || (updated === at && !since.given.includes(issue.id.number));
};

/** Whether a filter passes an issue, by its rule: a state listed, every label by exact text, the milestone by number, `updatedSince`. */
export const passes = (filter: Issue.Filter, issue: Issue.Issue): boolean =>
  (filter.states === undefined || filter.states.includes(issue._tag)) &&
  (filter.labels === undefined ||
    filter.labels.every((each) => issue.labels.some((held) => held === each))) &&
  (filter.milestone === undefined ||
    Option.match(issue.milestone, {
      onNone: () => false,
      onSome: (each) => each.number === filter.milestone,
    })) &&
  (filter.updatedSince === undefined || admitted(filter.updatedSince, issue));

/** The held issues of one repository a filter passes: the answer a whole read gives, by number. */
export const modelIssues = (
  held: ReadonlyArray<Issue.Issue>,
  repository: RepositoryPath,
  filter: Issue.Filter,
): ReadonlyArray<Issue.Issue> =>
  held
    .filter((each) => each.id.repository === repository && passes(filter, each))
    .toSorted((a, b) => a.id.number - b.id.number);

/** The same filter, reading from `since`. */
export const fromSince = (filter: Issue.Filter, since: Issue.Since): Issue.Filter =>
  new Issue.Filter({
    ...(filter.states === undefined ? {} : { states: filter.states }),
    ...(filter.labels === undefined ? {} : { labels: filter.labels }),
    ...(filter.milestone === undefined ? {} : { milestone: filter.milestone }),
    updatedSince: since,
  });

/** Issues in update order, and by number in one second: one order a host may give. */
export const byUpdate = (a: Issue.Issue, b: Issue.Issue): number =>
  DateTime.toEpochMillis(a.updatedAt) - DateTime.toEpochMillis(b.updatedAt) ||
  a.id.number - b.id.number;

// ---------------------------------------------------------------------------------------------------------
// The scene and the world it makes
// ---------------------------------------------------------------------------------------------------------

/** One drawn issue past the fixed ones: its second in the window (never 3, which GitHub's fake keeps for pull requests), and its parts. */
const extra = Arbitrary.all({
  offset: between(0, 7).pipe(Arbitrary.map((each) => (each >= 3 ? each + 1 : each))),
  kind: between(0, 3),
  labels: between(0, 4),
  milestone: between(0, 2),
  assignees: between(0, 2),
});

/** Everything an issue world is made of, as plain drawn values. */
const issueScene = Arbitrary.all({
  base: scene,
  start: between(1_600_000_000, 1_900_000_000),
  first: between(1, 4000),
  most: between(1, 4),
  milestone: between(1, 50),
  order: Arbitrary.array(between(0, 999), { minLength: 24, maxLength: 24 }),
  extras: Arbitrary.array(extra, { minLength: 0, maxLength: 6 }),
});

type IssueScene = typeof issueScene extends Arbitrary.Arbitrary<infer A> ? A : never;

export interface IssueWorld {
  /** The repository the laws read. */
  readonly repository: RepositoryPath;
  /** Another repository that holds issues of the same numbers (b). */
  readonly other: RepositoryPath;
  /** A repository that holds nothing. */
  readonly empty: RepositoryPath;
  /** Every issue held, in both repositories. */
  readonly held: ReadonlyArray<Issue.Issue>;
  /** The page size this world is read with. */
  readonly most: number;
  /** The first second an issue is at. */
  readonly start: number;
  /** The word every title, label, milestone title and account name holds, and no span may. */
  readonly marker: string;
  readonly labels: {
    readonly bug: Issue.Label;
    readonly twin: Issue.Label;
    readonly two: Issue.Label;
    readonly comma: Issue.Label;
    readonly more: Issue.Label;
  };
  /** Two milestones with one title and two numbers (e). */
  readonly milestones: readonly [Issue.Milestone, Issue.Milestone];
  /** The filters the laws read with, none with `updatedSince` (d, e, f). */
  readonly filters: ReadonlyArray<readonly [label: string, filter: Issue.Filter]>;
  /** A number held in `repository` and not in `other`. */
  readonly onlyHere: Issue.IssueNumber;
  /** A number held in neither repository. */
  readonly unheld: Issue.IssueNumber;
}

/** The world of a scene. Its seconds, from `start`: a run of `most + 1` (c, at the start), one alone, a run of `most + 2` (c, in the middle), then the four classes (a) and the drawn ones. */
const issueWorld = (drawn: IssueScene): IssueWorld => {
  const base = worldFrom(drawn.base);
  const { repository, other, empty, marker } = base;
  const { start, most } = drawn;
  const labels = {
    bug: label(`${marker}bug`),
    twin: label(`${marker}BUG`),
    two: label(`${marker}two`),
    comma: label(`${marker},c`),
    more: label(`${marker}more`),
  };
  const milestones = [
    milestone(drawn.milestone, `${marker} goal`),
    milestone(drawn.milestone + 1, `${marker} goal`),
  ] as const;
  const one = new HostAccount.HostAccount({
    id: HostAccount.AccountId.make(drawn.base.account),
    name: `${marker} one`,
  });
  const two = new HostAccount.HostAccount({
    id: HostAccount.AccountId.make(drawn.base.account + 1),
    name: `${marker} two`,
  });
  const labelSets = [
    [labels.bug, labels.two, labels.more],
    [labels.bug],
    [labels.twin, labels.two],
    [labels.comma, labels.bug, labels.two],
    [],
  ];
  const milestoneSets = [Option.some(milestones[0]), Option.some(milestones[1]), Option.none()];
  const assigneeSets = [[], [one], [one, two]];

  const seconds = [
    ...Array.from({ length: most + 1 }, () => start),
    start + 2,
    ...Array.from({ length: most + 2 }, () => start + 4),
    start + 6,
    start + 6,
    start + 7,
    start + 8,
  ];
  const fixed = seconds.map((at, index) => ({
    at,
    kind: index,
    labels: index,
    milestone: index,
    assignees: index,
  }));
  const drawnOnes = drawn.extras.map((each) => ({ ...each, at: start + each.offset }));
  const parts = [...fixed, ...drawnOnes];
  const order = drawn.order
    .map((value, index) => [value, index] as const)
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const numberAt = (index: number) => drawn.first + (order[index]?.[1] ?? index);

  const here = parts.map((part, index) =>
    issueOf({
      id: issueIdOf(repository, numberAt(index)),
      kind: KINDS[part.kind % KINDS.length] ?? "Open",
      title: `${marker} ${drawn.base.words[index % 3]} ${index} 设`,
      labels: labelSets[part.labels % labelSets.length] ?? [],
      milestone: milestoneSets[part.milestone % milestoneSets.length] ?? Option.none(),
      assignees: assigneeSets[part.assignees % assigneeSets.length] ?? [],
      at: part.at,
    }),
  );
  // (b) The first three numbers again in the other repository, another class and another second.
  const there = here.slice(0, 3).map((each, index) =>
    issueOf({
      ...specOf(each),
      id: issueIdOf(other, each.id.number),
      kind: KINDS[(index + 1) % 4] ?? "Open",
      at: start + 10 + index,
    }),
  );

  const filters: ReadonlyArray<readonly [string, Issue.Filter]> = [
    ["no key", new Issue.Filter({})],
    ["open", new Issue.Filter({ states: ["Open"] })],
    ["closed", new Issue.Filter({ states: ["Closed"] })],
    ["both states", new Issue.Filter({ states: ["Closed", "Open"] })],
    ["every label", new Issue.Filter({ labels: [labels.bug, labels.two] })],
    ["one label", new Issue.Filter({ labels: [labels.bug] })],
    ["a label in the other case", new Issue.Filter({ labels: [labels.twin] })],
    ["a label holding a comma", new Issue.Filter({ labels: [labels.comma, labels.bug] })],
    ["a milestone", new Issue.Filter({ milestone: milestones[0].number })],
    ["its namesake", new Issue.Filter({ milestone: milestones[1].number })],
    [
      "open, a label and a milestone",
      new Issue.Filter({ states: ["Open"], labels: [labels.bug], milestone: milestones[0].number }),
    ],
  ];

  return {
    repository,
    other,
    empty,
    held: [...here, ...there],
    most,
    start,
    marker,
    labels,
    milestones,
    filters,
    onlyHere: here[3]?.id.number ?? issueNumber(drawn.first),
    unheld: issueNumber(drawn.first + 50),
  };
};

export const issueWorlds: Arbitrary.Arbitrary<IssueWorld> = issueScene.pipe(
  Arbitrary.map(issueWorld),
);

/** The issues of the world's own repository. */
export const hereOf = (world: IssueWorld): ReadonlyArray<Issue.Issue> =>
  world.held.filter((each) => each.id.repository === world.repository);

/** The last second any issue is at. */
export const latest = (held: ReadonlyArray<Issue.Issue>): number =>
  Math.max(...held.map((each) => secondsOf(each.updatedAt)));

/**
 * The start points (h) and the exact rests (i) of a world's own repository: before every issue, exactly at a tie second, after every
 * issue, and a `Since` that leaves exactly `most`, and `most + 1`, of the whole read.
 */
export const startsOf = (
  world: IssueWorld,
): ReadonlyArray<readonly [label: string, since: Issue.Since]> => {
  const sorted = hereOf(world).toSorted(byUpdate);
  const leaving = (count: number): Issue.Since => {
    const first = sorted[sorted.length - count];
    if (first === undefined) return Issue.Since.from(second(world.start - 1));
    const before = sorted
      .slice(0, sorted.length - count)
      .filter((each) => DateTime.Equivalence(each.updatedAt, first.updatedAt));

    return new Issue.Since({
      at: first.updatedAt,
      given: before.map((each) => each.id.number).toSorted((a, b) => a - b),
    });
  };

  return [
    ["before every issue", Issue.Since.from(second(world.start - 1))],
    ["at a tie second", Issue.Since.from(second(world.start + 4))],
    ["after every issue", Issue.Since.from(second(latest(world.held) + 1))],
    ["exactly most left", leaving(world.most)],
    ["most and one left", leaving(world.most + 1)],
  ];
};

// ---------------------------------------------------------------------------------------------------------
// Reach
// ---------------------------------------------------------------------------------------------------------

/** How many issues of the repository each second holds. */
const perSecond = (issues: ReadonlyArray<Issue.Issue>): ReadonlyMap<number, number> => {
  const counts = new Map<number, number>();
  for (const each of issues)
    counts.set(secondsOf(each.updatedAt), (counts.get(secondsOf(each.updatedAt)) ?? 0) + 1);
  return counts;
};

/** The classes of the plan's Generators section a world reaches, (a) to (f), (h) and (i), each read off the world, in order. */
export const reachedIssues = (world: IssueWorld): string => {
  const here = hereOf(world);
  const there = world.held.filter((each) => each.id.repository === world.other);
  const counts = perSecond(here);
  const earliest = Math.min(...counts.keys());
  const filters = world.filters.map(([, filter]) => filter);
  const every = filters.find(
    (filter) => filter.labels?.length === 2 && !filter.labels.includes(world.labels.comma),
  );
  const has = (issue: Issue.Issue, each: Issue.Label) => issue.labels.includes(each);
  const starts = startsOf(world);
  const rest = (since: Issue.Since) => here.filter((each) => admitted(since, each)).length;

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    [
      "a",
      KINDS.every((kind) => here.some((each) => kindOf(each) === kind)) &&
        [Option.isSome, Option.isNone].every((test) => here.some((each) => test(each.milestone))) &&
        here.some((each) => each.labels.length > 0) &&
        here.some((each) => each.labels.length === 0) &&
        here.some((each) => each.assignees.length > 0) &&
        here.some((each) => each.assignees.length === 0),
    ],
    [
      "b",
      there.some((each) => here.some((that) => that.id.number === each.id.number)) &&
        !there.some((each) => each.id.number === world.onlyHere) &&
        !world.held.some((each) => each.id.number === world.unheld),
    ],
    [
      "c",
      (counts.get(earliest) ?? 0) > world.most &&
        [...counts].some(([at, count]) => at !== earliest && count > world.most),
    ],
    [
      "d",
      every !== undefined &&
        here.some(
          (each) => every.labels?.every((one) => has(each, one)) === true && each.labels.length > 2,
        ) &&
        here.some((each) => has(each, world.labels.bug) && !has(each, world.labels.two)) &&
        here.some((each) => has(each, world.labels.twin) && !has(each, world.labels.bug)) &&
        world.labels.twin.toLowerCase() === world.labels.bug.toLowerCase() &&
        here.some((each) => has(each, world.labels.comma)),
    ],
    [
      "e",
      world.milestones[0].title === world.milestones[1].title &&
        world.milestones[0].number !== world.milestones[1].number &&
        world.milestones.every((one) =>
          here.some((each) => Option.exists(each.milestone, (that) => that.number === one.number)),
        ) &&
        here.some((each) => Option.isNone(each.milestone)),
    ],
    [
      "f",
      [["Open"], ["Closed"], ["Closed", "Open"]].every((states) =>
        filters.some(
          (filter) =>
            filter.states !== undefined && filter.states.toSorted().join() === states.join(),
        ),
      ) &&
        here.some((each) => each._tag === "Open") &&
        here.some((each) => each._tag === "Closed"),
    ],
    [
      "h",
      starts.some(([, since]) => rest(since) === here.length) &&
        starts.some(
          ([, since]) => (counts.get(secondsOf(since.at)) ?? 0) > 1 && rest(since) < here.length,
        ) &&
        starts.some(([, since]) => rest(since) === 0),
    ],
    [
      "i",
      starts.some(([, since]) => rest(since) === world.most) &&
        starts.some(([, since]) => rest(since) === world.most + 1),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join(" ");
};

/** What `reachedIssues` must give for every world. */
export const ISSUE_REACHED = "a b c d e f h i";
