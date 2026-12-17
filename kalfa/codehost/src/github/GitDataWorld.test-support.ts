// The GitHub world the host commit laws of `@kalfa/codehost/github` draw: the core's commit world, and the GitHub-only classes (c1)
// to (c9) of the plans, each read off the drawn world by `reachedGitData`, so a class dropped from the generator fails the law that
// names it. The fake it runs on is GitData.test-support.ts.
import type * as Ref from "@kalfa/git/Ref";
import type * as Tree from "@kalfa/git/Tree";
import { Arbitrary, DateTime, Option, Schema } from "effect";

import { between } from "../CodeHost.test-support.ts";
import {
  COMMIT_REACHED,
  type CommitWorld,
  commitWorld,
  commitScene,
  filePath,
  reachedCommits,
  type Seed,
} from "../HostCommit.test-support.ts";
import * as HostCommit from "../HostCommit.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { raw } from "./CodeHostGitHub.test-support.ts";
import { STEP_FAILURE_CLASSES, stepFailures } from "./CommentSteps.test-support.ts";
import {
  Body,
  type GitData,
  json,
  mint,
  putCommit,
  putTree,
  repoOf,
  ROUTES,
  setRef,
  type Step,
  unprocessable,
  withRepo,
} from "./GitData.test-support.ts";

type CommitOutcome = "a commit" | { readonly _tag: string; readonly [key: string]: unknown };

interface Labeled {
  readonly label: string;
  readonly ask: HostCommit.HostCommit;
}

/** (c2): one client failure at one step, the ask that reaches the step, and the step's kind. */
interface AtStep {
  readonly label: string;
  readonly step: Step;
  readonly kind: "read" | "object" | "ref";
  readonly ask: HostCommit.HostCommit;
  readonly failure: ReturnType<typeof stepFailures>[number];
  /** The tag the plan's table gives, and for a refusal its reason. */
  readonly expected: string;
}

/** (c3): a person's move or a refusal right before the ref write, and what the write gives. */
interface Race {
  readonly label: string;
  readonly ask: HostCommit.HostCommit;
  readonly set: (data: GitData) => GitData;
  readonly expected: CommitOutcome;
  /** The ref a person moved, and where it must be after: their move is kept. */
  readonly kept: Option.Option<readonly [ref: string, at: (data: GitData) => string | undefined]>;
}

/** (c4): an answer this side refuses, on one route. */
interface Refused {
  readonly label: string;
  readonly step: Step;
  readonly ask: HostCommit.HostCommit;
  readonly edit: (body: unknown) => unknown;
  readonly expected: "HostUnreadable" | "WriteMayHaveApplied";
}

/** (c9): a new workflow file, and one answer GitHub may refuse it with at one step. */
interface WorkflowRefused {
  readonly label: string;
  readonly ask: HostCommit.HostCommit;
  /** The workflow file the ask adds. */
  readonly path: Tree.Path;
  /** The commit post, or the ask's own ref write. */
  readonly step: "postCommit" | "patch" | "postRef";
  readonly status: 403 | 404 | 422;
  /** GitHub's message. */
  readonly message: string;
}

interface GitDataWorld {
  readonly core: CommitWorld;
  /** The core's seed, with the branches (c6) and (c8) add. */
  readonly seed: Seed;
  /** (c1)(c6): every ask that makes a commit. */
  readonly made: ReadonlyArray<Labeled>;
  readonly steps: ReadonlyArray<AtStep>;
  readonly races: ReadonlyArray<Race>;
  readonly refused: ReadonlyArray<Refused>;
  /** (c5): every file of a folder two deep removed, and the folders that go. */
  readonly emptied: Labeled & { readonly folders: ReadonlyArray<string> };
  /** (c7): a submodule in the parent's root, and the asks on it. */
  readonly submodule: {
    readonly name: Tree.Path;
    readonly sha: string;
    readonly refused: ReadonlyArray<Labeled>;
    readonly passed: Labeled;
  };
  /** (c8): names that share the first part, over pages. */
  readonly paging: {
    readonly decoys: ReadonlyArray<Ref.BranchName>;
    readonly inTheWay: Labeled & { readonly other: Ref.BranchName };
    readonly clear: Labeled;
    /** A ref git holds and no branch name can be, `refs/heads/HEAD`, in the way of a new branch below it. */
    readonly held: Labeled & { readonly ref: string };
  };
  /** (c9): a workflow file on a branch and on a new one, each refused at each likely step with each likely answer. */
  readonly workflows: ReadonlyArray<WorkflowRefused>;
}

interface GitDataScene {
  readonly drawn: Parameters<typeof commitWorld>[0];
  readonly seconds: number;
}

/** One drawn GitHub world: the core's commit scene, and a time a rate limit lasts until. */
export const gitDataScene: Arbitrary.Arbitrary<GitDataScene> = Arbitrary.all({
  drawn: commitScene,
  seconds: between(1, 4_000_000),
});

const branchOf = (text: string): Ref.BranchName =>
  Schema.decodeUnknownSync(HostCommit.OnBranch.fields.branch)(text);

/** Holds a submodule entry in the root folder of `id`, so the commit's tree is a new one. */
export const withSubmodule =
  (repository: RepositoryPath, id: string, name: string, sha: string) =>
  (data: GitData): GitData => {
    const repo = repoOf(data, repository);
    const commit = repo.commits.get(id);

    if (commit === undefined) {
      return data;
    }

    const root = repo.trees.get(commit.tree) ?? [];
    const [after, tree] = putTree(data, repository, [
      ...root,
      { path: name, mode: "160000", type: "commit", sha },
    ]);
    const moved = repoOf(after, repository);

    return withRepo(after, repository, {
      ...moved,
      commits: new Map([...moved.commits, [id, { ...commit, tree }]]),
    });
  };

/** A new commit on `parent`, as a person's push makes it, and the ref moved to it. */
const personPushes =
  (repository: RepositoryPath, ref: string, parent: string) =>
  (data: GitData): GitData => {
    const tree = repoOf(data, repository).commits.get(parent)?.tree ?? "";
    const [after, sha] = putCommit(data, repository, {
      tree,
      parents: [parent],
      message: "a person's commit\n",
    });

    return setRef(after, repository, ref, Option.some(sha));
  };

/** The world of a drawn scene. */
export const gitDataWorld = ({ drawn, seconds }: GitDataScene): GitDataWorld => {
  const core = commitWorld(drawn);
  const { repository, c1, branches, paths, contents, mark, scene } = core;
  const wide = scene.wide;
  const p = scene.branch;
  const ask = (
    on: HostCommit.HostCommit["on"],
    changes: ReadonlyArray<readonly [Tree.Path, Uint8Array | "absent"]>,
  ) =>
    new HostCommit.HostCommit({ repository, on, changes: new Map(changes), message: core.message });
  const on = (branch: Ref.BranchName) => new HostCommit.OnBranch({ branch, parent: c1 });
  const make = (branch: Ref.BranchName) => new HostCommit.NewBranch({ branch, parent: c1 });
  const replaced: ReadonlyArray<readonly [Tree.Path, Uint8Array]> = [[paths.doc, contents.main]];

  // (c6): names that need encoding in `{ref}`.
  const encoded = branchOf(`enc/${p}/a!b+${wide}`);
  const madeEncoded = branchOf(`mk/${p}+!/${wide}`);
  // (c8): three names that share `try` and sort before `try/`, so the branch in the way is on the second page of two.
  const decoys = ["try!x", "try+x", "try-x"].map(branchOf);

  const [first, ...rest] = core.seed.repositories;
  const seed: Seed = {
    repositories: [
      ...(first === undefined
        ? []
        : [
            {
              ...first,
              branches: [
                ...first.branches,
                [encoded, c1] as const,
                ...decoys.map((each) => [each, c1] as const),
              ],
            },
          ]),
      ...rest,
    ],
  };

  const made: ReadonlyArray<Labeled> = [
    ...core.commits,
    { label: "(k) a new branch", ask: core.asks.newFresh },
    { label: "(c6) a branch with /, !, + and a wide character", ask: ask(on(encoded), replaced) },
    {
      label: "(c6) a new branch with /, !, + and a wide character",
      ask: ask(make(madeEncoded), replaced),
    },
  ];

  const onX = core.asks.a;
  const newOne = core.asks.newFresh;
  const until = DateTime.makeUnsafe(seconds * 1000);
  const stepKinds: ReadonlyArray<readonly [Step, AtStep["kind"], HostCommit.HostCommit]> = [
    ["commit", "read", onX],
    ["tree", "read", onX],
    ["ref", "read", onX],
    ["matching", "read", newOne],
    ["blob", "object", onX],
    ["postTree", "object", onX],
    ["postCommit", "object", onX],
    ["patch", "ref", onX],
    ["postRef", "ref", newOne],
  ];
  const steps = stepKinds.flatMap(([step, kind, asked]) =>
    stepFailures(scene.word, until).map((failure): AtStep => {
      const notFound = failure.label === "(e3) ClientError 404";
      // A read refuses as the comment's check does. An object post refuses as a write does, since GitHub answers a workflow file a token
      // may not change with a 404 too, and fails otherwise as a read does: nothing anyone can reach changed.
      const before =
        kind === "object" && failure.check.startsWith("HostRefused") ? failure.post : failure.check;
      const expected =
        notFound && step === "commit"
          ? "NoSuchCommit"
          : notFound && step === "ref"
            ? "RefMoved"
            : kind === "ref"
              ? failure.post
              : before;

      return {
        label: `(c2) ${failure.label} at ${step}`,
        step,
        kind,
        ask: asked,
        failure,
        expected,
      };
    }),
  );

  const xRef = `refs/heads/${branches.x}`;
  const freshRef = `refs/heads/${newOne.on.branch}`;
  const belowFresh = `${freshRef}/below`;
  const races: ReadonlyArray<Race> = [
    {
      label: "(c3) a person pushes a child of the parent right before the PATCH",
      ask: onX,
      set: (data) => ({ ...data, before: Option.some(personPushes(repository, xRef, c1)) }),
      expected: { _tag: "RefMoved", ref: xRef },
      kept: Option.some([xRef, (data) => repoOf(data, repository).refs.get(xRef)] as const),
    },
    {
      label: "(c3) a person makes the asked new branch right before the POST",
      ask: newOne,
      set: (data) => ({ ...data, before: Option.some(personPushes(repository, freshRef, c1)) }),
      expected: { _tag: "RefMoved", ref: freshRef },
      kept: Option.some([freshRef, (data) => repoOf(data, repository).refs.get(freshRef)] as const),
    },
    {
      label: "(c3) a person makes a branch in the new branch's way right before the POST",
      ask: newOne,
      set: (data) => ({ ...data, before: Option.some(personPushes(repository, belowFresh, c1)) }),
      expected: { _tag: "RefInTheWay", ref: freshRef, other: belowFresh },
      kept: Option.some([
        belowFresh,
        (data) => repoOf(data, repository).refs.get(belowFresh),
      ] as const),
    },
    {
      label:
        "(c3) a person pushes a child of the parent right before the PATCH, and the read after GitHub's 422 fails",
      ask: onX,
      set: (data) => ({
        ...data,
        before: Option.some((now: GitData) => ({
          ...personPushes(repository, xRef, c1)(now),
          refusals: new Map([[ROUTES.ref, json(ROUTES.ref, 503, {})]]),
        })),
      }),
      expected: { _tag: "HostUnavailable" },
      kept: Option.some([xRef, (data) => repoOf(data, repository).refs.get(xRef)] as const),
    },
    {
      label:
        "(c3) a person makes the asked new branch right before the POST, and the read after GitHub's 422 fails",
      ask: newOne,
      set: (data) => ({
        ...data,
        before: Option.some((now: GitData) => ({
          ...personPushes(repository, freshRef, c1)(now),
          refusals: new Map([[ROUTES.matching, json(ROUTES.matching, 503, {})]]),
        })),
      }),
      expected: { _tag: "HostUnavailable" },
      kept: Option.some([freshRef, (data) => repoOf(data, repository).refs.get(freshRef)] as const),
    },
    {
      label:
        "(c3) a person pushes a child of the parent right before the PATCH, and the read after GitHub's 422 cannot be read",
      ask: onX,
      set: (data) => ({
        ...data,
        before: Option.some((now: GitData) => ({
          ...personPushes(repository, xRef, c1)(now),
          refusals: new Map([[ROUTES.ref, raw(ROUTES.ref, 200, "{ not json")]]),
        })),
      }),
      expected: { _tag: "HostUnreadable" },
      kept: Option.some([xRef, (data) => repoOf(data, repository).refs.get(xRef)] as const),
    },
    {
      label:
        "(c3) a person makes the asked new branch right before the POST, and the read after GitHub's 422 cannot be read",
      ask: newOne,
      set: (data) => ({
        ...data,
        before: Option.some((now: GitData) => ({
          ...personPushes(repository, freshRef, c1)(now),
          refusals: new Map([[ROUTES.matching, raw(ROUTES.matching, 200, "{ not json")]]),
        })),
      }),
      expected: { _tag: "HostUnreadable" },
      kept: Option.some([freshRef, (data) => repoOf(data, repository).refs.get(freshRef)] as const),
    },
    {
      label: "(c3) nothing moves, and the PATCH answers 422 for a rule of GitHub's",
      ask: onX,
      set: (data) => ({
        ...data,
        refusals: new Map([
          [ROUTES.patch, unprocessable(ROUTES.patch, "Repository rule violations found")],
        ]),
      }),
      expected: { _tag: "HostRefused", reason: "denied" },
      kept: Option.none(),
    },
    {
      label: "(c3) nothing is in the way, and the POST answers 422 for a rule of GitHub's",
      ask: newOne,
      set: (data) => ({
        ...data,
        refusals: new Map([
          [ROUTES.postRef, unprocessable(ROUTES.postRef, "Repository rule violations found")],
        ]),
      }),
      expected: { _tag: "HostRefused", reason: "denied" },
      kept: Option.none(),
    },
  ];

  const record = (body: unknown): Readonly<Record<string, unknown>> =>
    Option.getOrElse(Schema.decodeUnknownOption(Body)(body), () => ({}));
  const firstEntry = (body: unknown, f: (entry: Readonly<Record<string, unknown>>) => object) => {
    const all = record(body);
    const tree: ReadonlyArray<unknown> = Array.isArray(all["tree"]) ? all["tree"] : [];
    const [head, ...others] = tree;

    return { ...all, tree: [{ ...record(head), ...f(record(head)) }, ...others] };
  };
  const otherCommit = mint("f", 1);
  const refused: ReadonlyArray<Refused> = [
    {
      label: "(c4) a folder entry of mode 100664",
      step: "tree",
      ask: onX,
      edit: (body) => firstEntry(body, () => ({ mode: "100664" })),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a folder GitHub cut (truncated)",
      step: "tree",
      ask: onX,
      edit: (body) => ({ ...record(body), truncated: true }),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a folder entry whose name holds a /",
      step: "tree",
      ask: onX,
      edit: (body) => firstEntry(body, (entry) => ({ path: `${String(entry["path"])}/x` })),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a sha256 id for the parent's tree",
      step: "commit",
      ask: onX,
      edit: (body) => ({ ...record(body), tree: { sha: "e".repeat(64) } }),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a parent answer of another commit",
      step: "commit",
      ask: onX,
      edit: (body) => ({ ...record(body), sha: otherCommit }),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a branch read answered with another branch's name",
      step: "ref",
      ask: onX,
      edit: (body) => ({ ...record(body), ref: `${xRef}-other` }),
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a matching-refs page that holds a ref outside the asked first part",
      step: "matching",
      ask: newOne,
      edit: (body) => [
        ...(Array.isArray(body) ? body : []),
        { ref: "refs/heads/zz-outside", object: { sha: c1, type: "commit" } },
      ],
      expected: "HostUnreadable",
    },
    {
      label:
        "(c4) a matching-refs page that holds a ref in the new branch's way whose name git refuses",
      step: "matching",
      ask: newOne,
      edit: (body) => [
        ...(Array.isArray(body) ? body : []),
        { ref: `${freshRef}/x.lock`, object: { sha: c1, type: "commit" } },
      ],
      expected: "HostUnreadable",
    },
    {
      label:
        "(c4) (k) a matching-refs page that holds a name git refuses that is not in the new branch's way",
      step: "matching",
      ask: newOne,
      edit: (body) => [
        ...(Array.isArray(body) ? body : []),
        { ref: `${freshRef}x.lock`, object: { sha: c1, type: "commit" } },
      ],
      expected: "HostUnreadable",
    },
    {
      label: "(c4) a PATCH answer at another commit",
      step: "patch",
      ask: onX,
      edit: (body) => ({ ...record(body), object: { sha: otherCommit, type: "commit" } }),
      expected: "WriteMayHaveApplied",
    },
    {
      label: "(c4) a POST refs answer at another commit",
      step: "postRef",
      ask: newOne,
      edit: (body) => ({ ...record(body), object: { sha: otherCommit, type: "commit" } }),
      expected: "WriteMayHaveApplied",
    },
  ];

  // (c9): which request GitHub refuses for a workflow file, and with what, is written nowhere read; these are the likely ones.
  const workflow = filePath(`.github/workflows/${scene.word}.yaml`);
  const added: ReadonlyArray<readonly [Tree.Path, Uint8Array]> = [[workflow, contents.main]];
  const answers: ReadonlyArray<readonly [WorkflowRefused["status"], string]> = [
    [403, "Resource not accessible by integration"],
    [404, "Not Found"],
    [
      422,
      `refusing to allow a GitHub App to create or update workflow \`${workflow}\` without \`workflows\` permission`,
    ],
  ];
  const workflowAsks: ReadonlyArray<readonly [HostCommit.HostCommit, "patch" | "postRef"]> = [
    [ask(on(branches.x), added), "patch"],
    [ask(make(newOne.on.branch), added), "postRef"],
  ];
  const workflows = workflowAsks.flatMap(([asked, refStep]) =>
    (["postCommit", refStep] as const).flatMap((step) =>
      answers.map(([status, message]): WorkflowRefused => ({
        label: `(c9) a workflow file by ${asked.on._tag}, refused ${status} at ${step}`,
        ask: asked,
        path: workflow,
        step,
        status,
        message,
      })),
    ),
  );

  const dirFiles = [...core.files1.keys()].filter((each) => each.startsWith(`${paths.folder}/`));
  const sub = filePath(`sub${mark}`);
  const atX = on(branches.x);
  const aboveX = branches.aboveX;

  return {
    core,
    seed,
    made,
    steps,
    races,
    refused,
    emptied: {
      label: "(c5) every file of a folder two deep removed",
      ask: ask(
        atX,
        dirFiles.map((each) => [each, "absent"] as const),
      ),
      folders: [paths.folder, `${paths.folder}/sub`],
    },
    submodule: {
      name: sub,
      sha: mint("f", 2),
      refused: [
        { label: "(c7) a submodule replaced", ask: ask(atX, [[sub, contents.main]]) },
        { label: "(c7) a submodule removed", ask: ask(atX, [[sub, "absent"]]) },
        {
          label: "(c7) a path through a submodule",
          ask: ask(atX, [[filePath(`${sub}/x`), contents.main]]),
        },
      ],
      passed: { label: "(c7) a file replaced beside a submodule", ask: ask(atX, replaced) },
    },
    paging: {
      decoys,
      inTheWay: {
        label:
          "(c8) a new branch whose first part other names start with, and the one in its way on page two",
        ask: ask(make(aboveX), replaced),
        other: branches.x,
      },
      clear: {
        label: "(c8) a new branch only other names start with",
        ask: ask(make(branchOf("try!")), replaced),
      },
      held: {
        label:
          "(c8) a new branch HEAD/<name> below the ref refs/heads/HEAD, which no branch name can be",
        ask: ask(make(branchOf(`HEAD/${p}`)), replaced),
        ref: "refs/heads/HEAD",
      },
    },
    workflows,
  };
};

/** The classes (c1) to (c9) a GitHub world reaches, each read off the world, in the plan's order. */
export const reachedGitData = (world: GitDataWorld): string => {
  const encodedNames = world.made.map((each) => each.ask.on.branch);
  const firstPart = (name: string) => name.split("/")[0] ?? name;
  const matching = [...(world.seed.repositories[0]?.branches ?? [])]
    .map(([name]) => name)
    .filter((name) => name.startsWith(firstPart(world.paging.inTheWay.ask.on.branch)))
    .toSorted();

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    [
      "c1",
      reachedCommits(world.core) === COMMIT_REACHED &&
        world.made.length > world.core.commits.length,
    ],
    [
      "c2",
      new Set(world.steps.map((each) => each.step)).size === Object.keys(ROUTES).length &&
        world.steps.length === Object.keys(ROUTES).length * STEP_FAILURE_CLASSES,
    ],
    [
      "c3",
      ["RefMoved", "RefInTheWay", "HostRefused", "HostUnavailable", "HostUnreadable"].every((tag) =>
        world.races.some((each) => each.expected !== "a commit" && each.expected._tag === tag),
      ),
    ],
    [
      "c4",
      new Set(world.refused.map((each) => each.step)).size === 6 && world.refused.length === 11,
    ],
    [
      "c5",
      world.emptied.folders.length === 2 &&
        [...world.core.files1.keys()]
          .filter((each) => world.emptied.folders.some((folder) => each.startsWith(`${folder}/`)))
          .every((each) => world.emptied.ask.changes.get(each) === "absent"),
    ],
    [
      "c6",
      ["/", "!", "+"].every((each) => encodedNames.some((name) => name.includes(each))) &&
        encodedNames.some((name) => /\P{ASCII}/u.test(name)),
    ],
    [
      "c7",
      world.submodule.refused.length === 3 &&
        !world.submodule.passed.ask.changes.has(world.submodule.name),
    ],
    [
      "c8",
      matching.length > 2 &&
        matching.indexOf(world.paging.inTheWay.other) >= 2 &&
        world.paging.decoys.every(
          (each) => !each.startsWith(`${world.paging.inTheWay.ask.on.branch}/`),
        ) &&
        world.paging.held.ask.on.branch.startsWith(
          `${world.paging.held.ref.slice("refs/heads/".length)}/`,
        ),
    ],
    [
      "c9",
      world.workflows.length === 12 &&
        new Set(world.workflows.map((each) => `${each.ask.on._tag} ${each.step} ${each.status}`))
          .size === 12 &&
        world.workflows.every(
          (each) =>
            each.path.startsWith(".github/workflows/") &&
            each.ask.changes.has(each.path) &&
            each.step !== (each.ask.on._tag === "OnBranch" ? "postRef" : "patch"),
        ),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join("");
};

export const GIT_DATA_REACHED = "c1c2c3c4c5c6c7c8c9";
