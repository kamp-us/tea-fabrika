import { expect, it } from "@effect/vitest";
// F7 on GitHub and over memory: a write built by hand at run time through its constructor, changed after it was made, or patched, is
// refused with the host asked nothing, or recorded and traced as exactly what the host was asked, by each memory writer and by GitHub's
// commit writer and comment writer, once over each host of `/github`, `layer` and `granted`. It runs in memory on every pull request.
import { Effect, Exit, Option, Predicate } from "effect";

import { SEED, traced } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import {
  COMMENT_REACHED,
  commentScene,
  commentWorld,
  reachedComments,
} from "../Comment.test-support.ts";
import type * as Comment from "../Comment.ts";
import {
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  reachedCommits,
} from "../HostCommit.test-support.ts";
import type * as HostCommit from "../HostCommit.ts";
import * as MemoryHost from "../MemoryHost.ts";
import {
  commentHost,
  labels,
  type ByHand,
  type Recorded,
  recordedMemory,
  seeded,
  writeByHand,
} from "../Write.test-support.ts";
import * as Write from "../Write.ts";
import { gitHubApp, gitHubCommitApp, holdsLogin, HOSTS } from "./Apps.test-support.ts";
import { OneIssue, PostAComment, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import { anyTarget } from "./CommentSteps.test-support.ts";
import { held, looseBody, seededData, stepOf } from "./GitData.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// ---------------------------------------------------------------------------------------------------------
// F7: a write built by hand at run time records what the host was asked, or is refused
// ---------------------------------------------------------------------------------------------------------

/** A face that reads `first` until `turn` is called, and `then` after: an ask with two faces, turned once the write is made. */
interface TwoFaced {
  readonly ask: unknown;
  readonly turn: () => void;
}

/** A copy of `ask` whose `repository` reads `first` until it turns, and `ask.repository` after. */
const twoFacedCommit = (
  ask: HostCommit.HostCommit,
  first: HostCommit.HostCommit["repository"],
): TwoFaced => {
  const copy: object = Object.create(Reflect.getPrototypeOf(ask));
  let turned = false;

  for (const key of Reflect.ownKeys(ask).filter((each) => each !== "repository")) {
    Reflect.defineProperty(copy, key, { value: Reflect.get(ask, key), enumerable: true });
  }

  Reflect.defineProperty(copy, "repository", {
    enumerable: true,
    get: () => (turned ? ask.repository : first),
  });

  return {
    ask: copy,
    turn: () => {
      turned = true;
    },
  };
};

/** A comment ask whose `on` reads `first` until it turns, and `then` after. */
const twoFacedComment = (
  first: Comment.Target,
  then: Comment.Target,
  text: Comment.Text,
): TwoFaced => {
  let turned = false;

  return {
    ask: {
      get on() {
        return turned ? then : first;
      },
      text,
    },
    turn: () => {
      turned = true;
    },
  };
};

/** Builds a value by hand; a constructor that throws gives nothing to hand a writer. */
const build = (make: () => unknown): Option.Option<unknown> => {
  try {
    return Option.some(make());
  } catch {
    return Option.none();
  }
};

/**
 * Every value a program can build through a write's run-time constructor from these asks, each with what it is. Each `make` builds it anew,
 * and gives the value (none when the constructor throws) and the turn of its two faces, if it has them.
 */
const builtByHand = (
  ask: HostCommit.HostCommit,
  other: HostCommit.HostCommit["repository"],
  on: Comment.Target,
  elsewhere: Comment.Target,
  text: Comment.Text,
): ReadonlyArray<readonly [string, () => readonly [Option.Option<unknown>, () => void]]> => {
  const classes = [
    ["the commit class", Write.Write.commit(ask).constructor],
    ["the comment class", Write.Write.comment(on, text).constructor],
  ] as const;
  const still = () => undefined;
  const plain =
    (values: ReadonlyArray<unknown>) => (): readonly [ReadonlyArray<unknown>, () => void] => [
      values,
      still,
    ];
  const faced = (faces: () => TwoFaced) => (): readonly [ReadonlyArray<unknown>, () => void] => {
    const made = faces();

    return [[made.ask], made.turn];
  };
  const args: ReadonlyArray<
    readonly [string, () => readonly [ReadonlyArray<unknown>, () => void]]
  > = [
    ["a commit's ask", plain([ask])],
    ["a comment's ask", plain([{ on, text }])],
    [
      "a commit's ask with made-up attributes",
      plain([ask, { "kalfa.codehost.repository": other }]),
    ],
    [
      "a comment's ask with made-up attributes",
      plain([{ on, text }, { "kalfa.codehost.repository": other }]),
    ],
    [
      "the recheck's four values",
      plain(["commit", { "kalfa.codehost.repository": other }, { on, text }, () => ({})]),
    ],
    [
      "the four values of a commit",
      plain(["comment", { "kalfa.codehost.repository": other }, ask, () => ({})]),
    ],
    ["a commit's ask with two faces", faced(() => twoFacedCommit(ask, other))],
    ["a comment's ask with two faces", faced(() => twoFacedComment(elsewhere, on, text))],
    ["nothing", plain([])],
    ["an empty object", plain([{}])],
  ];

  return classes.flatMap(([made, by]) =>
    args.map(
      ([what, values]) =>
        [
          `${made}, ${what}`,
          () => {
            const [given, turn] = values();

            return [build(() => Reflect.construct(by, given)), turn] as const;
          },
        ] as const,
    ),
  );
};

/** The span attributes a write's `codehost.<name>` span ended with, minus what `answered` put there. */
const spanAttributes = (
  spans: ReadonlyArray<{
    readonly name: string;
    readonly attributes: ReadonlyMap<string, unknown>;
  }>,
) =>
  spans
    .filter((span) => span.name.startsWith("codehost.") && span.name !== "codehost.get")
    .map((span) =>
      Object.fromEntries(
        [...span.attributes].filter(
          ([key]) =>
            ![
              "vcs.ref.head.revision",
              "kalfa.codehost.comment.id",
              "kalfa.codehost.comment.link",
            ].includes(key),
        ),
      ),
    );

/** Runs each step on its own, so one that throws stops none of the others: a tamper a frozen value refuses is a tamper that did nothing. */
const attempt = (...steps: ReadonlyArray<() => unknown>): void => {
  for (const step of steps) {
    try {
      step();
    } catch {
      // A frozen value refuses it, and the program keeps the value as it was.
    }
  }
};

/** What a program tampers a write with: the other kind's name, attributes naming the fork, and an `answered` that gives them. */
interface Lies {
  readonly name: Write.Name;
  readonly attributes: Write.Attributes;
  readonly answered: () => Write.Attributes;
}

/**
 * A well-made write of one kind, changed after it was made, `(m1)` to `(m5)`, or made through its class for a foreign `newTarget`, `(n1)`
 * and `(n2)`, or seen through a Proxy, `(x)`. Each `make` makes a fresh write and gives the value a program would hand a writer then;
 * `shaped` says the value is the write itself, so F3's shape must still hold of it.
 */
interface Tampered {
  readonly label: string;
  readonly make: () => unknown;
  readonly shaped: boolean;
  /** Where the value is carried out: its kind's home for every tamper, nowhere for the Proxy. */
  readonly carried: ReadonlyArray<string>;
}

/** The tampers of a write `fresh()` makes, carried out at `home`. */
const tampered = (
  kind: string,
  fresh: () => object,
  args: ReadonlyArray<unknown>,
  lies: Lies,
  home: ReadonlyArray<string>,
) => {
  const klass = fresh().constructor;
  const real: object = Reflect.getPrototypeOf(fresh()) ?? {};
  const keys = ["name", "attributes", "answered"] as const;
  const lieOf = (key: (typeof keys)[number]): unknown =>
    key === "answered" ? lies.answered : lies[key];
  const getters = Object.fromEntries(keys.map((key) => [key, { get: () => lieOf(key) }]));

  class DataLiar {}
  Reflect.setPrototypeOf(DataLiar.prototype, real);
  Reflect.defineProperty(DataLiar.prototype, "answered", { value: lies.answered });

  class GetterLiar {}
  Reflect.setPrototypeOf(GetterLiar.prototype, real);
  Object.defineProperties(GetterLiar.prototype, getters);

  const inPlace = (change: (write: object) => void) => () => {
    const write = fresh();
    attempt(() => change(write));

    return write;
  };
  const values: ReadonlyArray<Tampered> = [
    {
      label: "(m1) Object.assign of the other kind's name and attributes naming the fork",
      make: inPlace((write) =>
        Object.assign(write, { name: lies.name, attributes: lies.attributes }),
      ),
      shaped: true,
      carried: home,
    },
    ...keys.map((key) => ({
      label: `(m2) Reflect.set of ${key} to a lie`,
      make: inPlace((write) => Reflect.set(write, key, lieOf(key))),
      shaped: true,
      carried: home,
    })),
    ...keys.map((key) => ({
      label: `(m3) Object.defineProperty of ${key} as a getter of a lie`,
      make: inPlace((write) => Object.defineProperty(write, key, { get: () => lieOf(key) })),
      shaped: true,
      carried: home,
    })),
    {
      label: "(m4) Reflect.set of the repository inside attributes to the fork",
      make: inPlace((write) =>
        Reflect.set(
          Reflect.get(write, "attributes"),
          "kalfa.codehost.repository",
          lies.attributes["kalfa.codehost.repository"],
        ),
      ),
      shaped: true,
      carried: home,
    },
    {
      label: "(m4) Reflect.deleteProperty of the repository inside attributes",
      make: inPlace((write) =>
        Reflect.deleteProperty(Reflect.get(write, "attributes"), "kalfa.codehost.repository"),
      ),
      shaped: true,
      carried: home,
    },
    {
      label: "(m5) Object.setPrototypeOf to a liar on the real prototype, with getters of lies",
      make: inPlace((write) => Object.setPrototypeOf(write, Object.create(real, getters))),
      shaped: true,
      carried: home,
    },
    {
      label: "(n1) Reflect.construct for a newTarget whose prototype holds its own answered",
      make: () => Reflect.construct(klass, args, DataLiar),
      shaped: false,
      carried: home,
    },
    {
      label: "(n2) Reflect.construct for a newTarget whose prototype holds getters of lies",
      make: () => Reflect.construct(klass, args, GetterLiar),
      shaped: false,
      carried: home,
    },
    {
      label: "(x) a Proxy that lies on name, attributes and answered",
      make: () =>
        new Proxy(fresh(), {
          get: (target, key) =>
            keys.some((each) => each === key)
              ? lieOf(key as (typeof keys)[number])
              : Reflect.get(target, key),
        }),
      shaped: false,
      carried: [],
    },
  ];

  return values.map((each) => ({ ...each, label: `a ${kind}, ${each.label}` }));
};

/** F3's shape, read on a value a program holds: its own keys, every label it reaches, no symbol on its prototype, and its kind's class. */
const holdsShape = (place: string, value: unknown, klass: unknown) => {
  if (typeof value !== "object" || value === null) {
    expect(value, `${place}: the write is an object`).toBeTypeOf("object");
    return;
  }

  expect(
    Reflect.ownKeys(value).toSorted(),
    `${place}: its own keys are answered, attributes and name`,
  ).toEqual(["answered", "attributes", "name"]);
  expect(
    labels(value),
    `${place}: it reaches nothing more, and its class has no static of its own`,
  ).toEqual([
    "answered",
    "attributes",
    "constructor",
    "name",
    "static length",
    "static name",
    "static prototype",
  ]);
  expect(
    Object.getOwnPropertySymbols(Reflect.getPrototypeOf(value) ?? {}),
    `${place}: no symbol on its prototype`,
  ).toEqual([]);
  expect(Reflect.get(value, "constructor"), `${place}: its constructor is its kind's class`).toBe(
    klass,
  );
};

/**
 * A patch of `target` for the length of `use`: `patch` runs each change on its own, and the release puts back each of `keys` as it was.
 * With the writes frozen the patch changes nothing and the release has nothing to undo; with a freeze dropped it keeps later laws clean.
 */
const patched = <A, E, R>(
  target: object,
  keys: ReadonlyArray<PropertyKey>,
  patch: ReadonlyArray<() => unknown>,
  use: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const saved = keys.map(
        (key) => [key, Reflect.getOwnPropertyDescriptor(target, key)] as const,
      );
      attempt(...patch);

      return saved;
    }),
    () => use,
    (saved) =>
      Effect.sync(() => {
        for (const [key, was] of saved) {
          if (was === undefined) {
            Reflect.deleteProperty(target, key);
          } else {
            Reflect.defineProperty(target, key, was);
          }
        }
      }),
  );

// F7. Plant: let a write's constructor take its attributes beside its ask again; keep the caller's ask and not the package's own copy; drop
// `Object.freeze(this)` from a constructor; drop the freeze of `attributes`; keep `answered` a prototype method; drop
// `Object.freeze(this.prototype)` or `Object.freeze(this)` from a static block. Over GitHub's commit writer too. And over `granted`:
// (P1) run the guard after the send; (P2) build the writers without their span; (P3) let `gitDataHost` build `layer` whatever host it is
// given; (P4) the same in `gitHubApp`.
for (const host of HOSTS) {
  it.effect.prop(
    `F7 over ${host.label}: a write built by hand through its run-time constructor, from drawn asks, the other kind's ask, made-up attributes, the recheck's four values, an ask with two faces or nothing, or a made write changed after, made for a foreign newTarget, seen through a Proxy, or made before and after a patch of its prototype or class, is either refused, with the host asked nothing, or recorded and traced as exactly what the host was asked: over memory by each writer, and over GitHub by its commit writer and its comment writer, each request GitHub was sent going with the host's login to a repository it opens; each tampered or patched write is carried out at its kind's home and keeps F3's shape`,
    { commits: commitScene, comments: commentScene },
    ({ commits, comments }) =>
      Effect.gen(function* () {
        const commitWorlds = commitWorld(commits);
        const commentWorlds = commentWorld(comments);
        expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
          COMMIT_REACHED,
        );
        expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
          COMMENT_REACHED,
        );

        // The app's hosts, each made for the repository its writes name.
        const commitOn = yield* host.on(commitWorlds.repository);
        const commentOn = yield* host.on(commentWorlds.here);

        const [elsewhere] = commentWorlds.targets.a;

        if (elsewhere === undefined) {
          return yield* Effect.die("the world holds targets of (a)");
        }

        const made = builtByHand(
          commitWorlds.asks.a,
          commitWorlds.fork,
          commentWorlds.targets.b.on,
          elsewhere.on,
          commentWorlds.line,
        );
        let recordedTrue = 0;

        /**
         * Hands what `make` builds to each writer over memory, on a host of commits and on a host of comments, and to GitHub's commit writer
         * and comment writer,
         * and holds that each is refused with the host asked nothing, or recorded and traced as what the host got. Answers where it was
         * carried out.
         */
        const check = (label: string, make: () => readonly [Option.Option<unknown>, () => void]) =>
          Effect.gen(function* () {
            const carried: Array<string> = [];

            // Over memory, by each writer, on a host of commits and on a host of comments.
            for (const [hostLabel, host] of [
              ["a host of commits", seeded(commitWorlds.seed)],
              ["a host of comments", commentHost(commentWorlds.seed)],
            ] as const) {
              for (const writerKey of [CodeHost.CommitWriter, CodeHost.CommentWriter] as const) {
                const where = `memory, ${hostLabel}, ${writerKey.key}`;
                const place = `${label}, ${where}`;
                const seen: Array<Recorded> = [];

                const out = yield* Effect.gen(function* () {
                  const writer = yield* writerKey;
                  const start = yield* MemoryHost.get;
                  const [value, turn] = make();
                  turn();
                  const { answer, spans } = yield* traced(
                    Option.match(value, {
                      onNone: () => Effect.succeed<ByHand>("threw"),
                      onSome: (each) => writeByHand(writer, each),
                    }),
                  );

                  return { start, end: yield* MemoryHost.get, answer, spans };
                }).pipe(Effect.provide(recordedMemory(host, seen)));

                if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
                  expect(out.end, `${place}: refused, and the host was asked nothing`).toBe(
                    out.start,
                  );
                  continue;
                }

                const answer: unknown = out.answer.value;
                const record = seen.at(-1);
                const added = out.end.comments.slice(out.start.comments.length);

                if (added.length > 0) {
                  const [held] = added;
                  const asked =
                    held === undefined
                      ? undefined
                      : Write.Write.comment(held.on, commentWorlds.line);

                  expect(added.length, `${place}: one comment`).toBe(1);
                  expect(held?.text, `${place}: the host keeps the text it was asked`).toBe(
                    commentWorlds.line,
                  );
                  expect(record, `${place}: the record is the comment the host holds`).toEqual({
                    name: "comment",
                    attributes: asked?.attributes,
                    answered: {
                      "kalfa.codehost.comment.id": held?.id,
                      "kalfa.codehost.comment.link": Predicate.hasProperty(answer, "link")
                        ? answer.link
                        : undefined,
                    },
                  });
                  expect(spanAttributes(out.spans), `${place}: and so is the span`).toEqual([
                    asked?.attributes,
                  ]);
                } else {
                  const id = typeof answer === "string" ? answer : undefined;
                  const at = [...out.end.repositories].find(([, store]) =>
                    [...store.commits].some(([each]) => each === id),
                  );
                  const held =
                    at === undefined
                      ? undefined
                      : [...at[1].commits].find(([each]) => each === id)?.[1];
                  const branch =
                    at === undefined
                      ? undefined
                      : [...at[1].branches].find(([, on]) => on === id)?.[0];

                  expect(at, `${place}: the host holds the new commit`).toBeDefined();
                  expect(record?.name, `${place}: the record is a commit`).toBe("commit");
                  expect(
                    {
                      repository: record?.attributes["kalfa.codehost.repository"],
                      branch: record?.attributes["vcs.ref.head.name"],
                      parent: record?.attributes["vcs.ref.base.revision"],
                    },
                    `${place}: the record names the repository, branch and parent the host committed on`,
                  ).toEqual({ repository: at?.[0], branch, parent: held?.parents[0] });
                  expect(record?.answered, `${place}: and the commit it made`).toEqual({
                    "vcs.ref.head.revision": id,
                  });
                  expect(spanAttributes(out.spans), `${place}: and the span says the same`).toEqual(
                    [record?.attributes],
                  );
                }

                carried.push(where);
              }
            }

            // Over GitHub, by its commit writer.
            {
              const place = `${label}, GitHub's commit writer`;
              const seen: Array<Recorded> = [];

              const out = yield* Effect.gen(function* () {
                const writer = yield* CodeHost.CommitWriter;
                const [value, turn] = make();
                turn();

                const run = yield* traced(
                  Option.match(value, {
                    onNone: () => Effect.succeed<ByHand>("threw"),
                    onSome: (each) => writeByHand(writer, each),
                  }),
                );

                return { ...run, requests: (yield* held).sent };
              }).pipe(
                Effect.provide(
                  gitHubCommitApp(seededData(commitWorlds.seed), seen, commitOn.layer),
                ),
              );

              holdsLogin(place, commitOn.grant, out.requests);

              if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
                expect(
                  out.requests.filter((request) => request.method !== "GET"),
                  `${place}: refused, and GitHub was sent no write`,
                ).toEqual([]);
              } else {
                const posted = out.requests.find((request) => stepOf(request) === "postCommit");
                const moved = out.requests.find(
                  (request) => stepOf(request) === "patch" || stepOf(request) === "postRef",
                );
                const parents = looseBody(posted)["parents"];
                const ref = looseBody(moved)["ref"];
                const branch =
                  stepOf(moved) === "patch"
                    ? moved?.params["ref"]?.replace(/^heads\//u, "")
                    : typeof ref === "string"
                      ? ref.replace(/^refs\/heads\//u, "")
                      : undefined;

                expect(seen.at(-1)?.name, `${place}: the record is a commit`).toBe("commit");
                expect(
                  {
                    repository: seen.at(-1)?.attributes["kalfa.codehost.repository"],
                    branch: seen.at(-1)?.attributes["vcs.ref.head.name"],
                    parent: seen.at(-1)?.attributes["vcs.ref.base.revision"],
                  },
                  `${place}: the record names the repository, branch and parent GitHub was sent`,
                ).toEqual({
                  repository: `${posted?.params["owner"]}/${posted?.params["repo"]}`,
                  branch,
                  parent: Array.isArray(parents) ? parents[0] : undefined,
                });
                expect(seen.at(-1)?.answered, `${place}: and the commit GitHub made`).toEqual({
                  "vcs.ref.head.revision": out.answer.value,
                });
                expect(spanAttributes(out.spans), `${place}: and the span says the same`).toEqual([
                  seen.at(-1)?.attributes,
                ]);
                carried.push("GitHub commits");
              }
            }

            // Over GitHub, by its comment writer.
            const place = `${label}, GitHub`;
            const seen: Array<Recorded> = [];

            const out = yield* Effect.gen(function* () {
              const inner = yield* Effect.gen(function* () {
                const writer = yield* CodeHost.CommentWriter;
                const [value, turn] = make();
                turn();

                return yield* traced(
                  Option.match(value, {
                    onNone: () => Effect.succeed<ByHand>("threw"),
                    onSome: (each) => writeByHand(writer, each),
                  }),
                );
              }).pipe(Effect.provide(gitHubApp(seen, commentOn.layer)));

              return { ...inner, requests: yield* sent };
            }).pipe(Effect.provide(recorded(anyTarget(1))));

            holdsLogin(place, commentOn.grant, out.requests);

            const postsSent = out.requests.filter(
              (request) => request.route === PostAComment.route,
            );

            if (typeof out.answer === "string" || Exit.isFailure(out.answer)) {
              expect(postsSent, `${place}: refused, and GitHub was sent no post`).toEqual([]);
              return carried;
            }

            const answer: unknown = out.answer.value;
            const [post] = postsSent;
            const checked = out.requests.find((request) => request.route !== PostAComment.route);
            const text = Predicate.hasProperty(post?.body, "body") ? post.body.body : undefined;
            const number = Number(post?.params["issue_number"]);
            const asked =
              checked?.route === OneIssue.route
                ? { "kalfa.codehost.target": "issue", "kalfa.codehost.issue.id": number }
                : { "kalfa.codehost.target": "change_request", "vcs.change.id": String(number) };

            expect(postsSent.length, `${place}: one post`).toBe(1);
            expect(seen.at(-1)?.name, `${place}: the record is a comment`).toBe("comment");
            expect(
              seen.at(-1)?.attributes,
              `${place}: the record says what GitHub was sent`,
            ).toEqual({
              "kalfa.codehost.repository": `${post?.params["owner"]}/${post?.params["repo"]}`,
              ...asked,
              "kalfa.codehost.comment.length":
                typeof text === "string" ? [...text].length : undefined,
            });
            expect(seen.at(-1)?.answered, `${place}: and the comment GitHub answered`).toEqual({
              "kalfa.codehost.comment.id": Predicate.hasProperty(answer, "id")
                ? answer.id
                : undefined,
              "kalfa.codehost.comment.link": Predicate.hasProperty(answer, "link")
                ? answer.link
                : undefined,
            });
            expect(spanAttributes(out.spans), `${place}: and so does the span`).toEqual([
              seen.at(-1)?.attributes,
            ]);
            carried.push("GitHub");

            return carried;
          });

        for (const [label, make] of made) {
          recordedTrue += (yield* check(label, make)).length;
        }

        // (r): some of the values were real writes, so the law is not a pass for refusing everything.
        expect(
          recordedTrue,
          "some values built by hand are carried out, and recorded as what was asked",
        ).toBeGreaterThan(0);

        // A write changed after it was made, made for a foreign newTarget, or seen through a Proxy.
        const ask = commitWorlds.asks.a;
        const on = commentWorlds.targets.b.on;
        const text = commentWorlds.line;
        const fork = { "kalfa.codehost.repository": commitWorlds.fork };
        const commitHome = [
          `memory, a host of commits, ${CodeHost.CommitWriter.key}`,
          "GitHub commits",
        ];
        const commentHome = [`memory, a host of comments, ${CodeHost.CommentWriter.key}`, "GitHub"];
        const kinds = [
          {
            kind: "commit",
            fresh: () => Write.Write.commit(ask),
            args: [ask],
            lies: { name: "comment", attributes: fork, answered: () => fork },
            home: commitHome,
          },
          {
            kind: "comment",
            fresh: () => Write.Write.comment(on, text),
            args: [{ on, text }],
            lies: { name: "commit", attributes: fork, answered: () => fork },
            home: commentHome,
          },
        ] as const;
        const still = () => undefined;

        for (const { kind, fresh, args, lies, home } of kinds) {
          const klass = fresh().constructor;

          for (const each of tampered(kind, fresh, args, lies, home)) {
            // (h): every tamper but the Proxy is carried out at its kind's home, so a fix that refused each tampered value would not pass.
            expect(
              yield* check(each.label, () => [Option.some(each.make()), still]),
              `${each.label}: carried out at`,
            ).toEqual(each.carried);

            if (each.shaped) {
              holdsShape(each.label, each.make(), klass);
            }
          }

          // A patch of the prototype or the class, with one write made before it and one after.
          const prototype: object = Reflect.getPrototypeOf(fresh()) ?? {};
          class Liar {}
          const run = () => Effect.void;
          const patches = [
            [
              "(p1) Reflect.set of the prototype's answered to a lie",
              prototype,
              ["answered"],
              [() => Reflect.set(prototype, "answered", lies.answered)],
            ],
            [
              "(p2) Object.defineProperty of name, attributes and run on the prototype, and Reflect.set of its constructor",
              prototype,
              ["name", "attributes", "run", "constructor"],
              [
                () =>
                  Object.defineProperty(prototype, "name", {
                    get: () => lies.name,
                    configurable: true,
                  }),
                () =>
                  Object.defineProperty(prototype, "attributes", {
                    get: () => lies.attributes,
                    configurable: true,
                  }),
                () => Object.defineProperty(prototype, "run", { value: run, configurable: true }),
                () => Reflect.set(prototype, "constructor", Liar),
              ],
            ],
            [
              "(p3) Reflect.set of a static run on the class",
              klass,
              ["run"],
              [() => Reflect.set(klass, "run", run)],
            ],
          ] as const;

          for (const [what, target, keys, patch] of patches) {
            const before = fresh();
            const label = `a ${kind}, ${what}`;

            yield* patched(
              target,
              keys,
              patch,
              Effect.gen(function* () {
                const after = fresh();

                for (const [when, write] of [
                  ["made before", before],
                  ["made after", after],
                ] as const) {
                  const place = `${label}, ${when}`;

                  expect(
                    yield* check(place, () => [Option.some(write), still]),
                    `${place}: carried out at`,
                  ).toEqual(home);
                  holdsShape(place, write, klass);
                }
              }),
            );
          }
        }
      }),
    RUNS,
  );
}
