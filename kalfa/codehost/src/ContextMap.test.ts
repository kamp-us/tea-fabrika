// F8: what a write to the context's map reaches on the memory host, and what it cannot. docs/explanation/about-the-context.md
// names both halves; this law pins them. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  HashMap,
  Layer,
  Option,
  Result,
  SubscriptionRef,
} from "effect";

import {
  askOf,
  granted,
  grantScene,
  grantSettings,
  grantWorld,
} from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import { changeScene, changeWorld } from "./ChangeRequest.test-support.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Check from "./Check.ts";
import { polled, scene, SEED, withMost, worldFrom } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { commentScene, commentWorld } from "./Comment.test-support.ts";
import { HostRefused } from "./Errors.ts";
import { commitScene, commitWorld } from "./HostCommit.test-support.ts";
import { ChangeRequests } from "./index.ts";
import { changeHost } from "./MemoryChangeRequests.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { postCheckScene, row } from "./PostCheck.test-support.ts";
import * as Read from "./Read.ts";
import type * as Settings from "./Settings.ts";
import { commentHost, contextKeys, forge, seeded } from "./Write.test-support.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const readSettings = withMost(1000);

/** A host holding these change requests, built through `add`. */
const holding = (held: ReadonlyArray<ChangeRequest.ChangeRequest>): MemoryHost.Host =>
  held.reduce((host, each) => Result.getOrThrow(MemoryHost.add(host, each)), MemoryHost.empty);

/** How many commits a host holds, in every repository. */
const heldCount = (host: MemoryHost.Host): number =>
  [...HashMap.values(host.repositories)].reduce((sum, each) => sum + HashMap.size(each.commits), 0);

/** What a forged value for a key is made of: the memory host's real value, the forger's own cell, and the grant settings. */
interface ForgeParts {
  readonly own: MemoryHost.MemoryHost["Service"];
  readonly mine: SubscriptionRef.SubscriptionRef<MemoryHost.Host>;
  readonly settings: Settings.GrantValues;
}

/** Every service F8's actions use. */
type Needs =
  | CodeHost.CodeHost
  | CodeHost.CommitWriter
  | CodeHost.DeleteBranchWriter
  | CodeHost.CommentWriter
  | CodeHost.OpenWriter
  | CodeHost.CloseWriter
  | CodeHost.CloseNoteWriter
  | CodeHost.PostCheckWriter
  | AccessGrant.AccessGrants;

/** How the case's action runs once the key is swapped: given what the context gave before the write. */
type Runner = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** One key the memory host and its grants give, and how F8 swaps it. */
interface Swapped {
  readonly key: string;
  /** What the lookup of the key gives on the context the program runs on. */
  readonly found: Effect.Effect<Option.Option<unknown>>;
  /** Yielded before the write: how the action runs after it, for this key. */
  readonly taken: Effect.Effect<Runner, never, Needs>;
  /** The forger's value for the key, made only from the root entry point, `effect` and what the forge finds. */
  readonly forged: (parts: ForgeParts) => unknown;
}

/** A key the action uses: after the write, the action runs with the value taken before it under this key, and the context for the rest. */
const used = <I extends Needs, S>(
  service: Context.Service<I, S>,
  forged: (parts: ForgeParts) => unknown,
): Swapped => ({
  key: service.key,
  found: Effect.serviceOption(service),
  taken: service.use((value) =>
    Effect.succeed<Runner>((effect) => Effect.provideService(effect, service, value)),
  ),
  forged,
});

/** Reads that hold nothing, for a forged `CodeHost`. */
const nothingHeld: Read.Reads = {
  changeRequest: () => Effect.succeed(Option.none()),
  changeRequests: () => Effect.succeed([]),
  hostSettings: () => Effect.die("settings read not set up"),
  reviews: () => Effect.die("review read not set up"),
  checks: () => Effect.die("check read not set up"),
  closingIssues: () => Effect.die("closing read not set up"),
  issue: () => Effect.succeed(Option.none()),
  issues: () => Effect.succeed([]),
  issueComments: () => Effect.succeed([]),
};

// (k) The fixed list of read, write and control keys, together with the post check writer tested below.
const existingKeys: ReadonlyArray<Swapped> = [
  used(CodeHost.CodeHost, () => CodeHost.make(nothingHeld, readSettings, polled)),
  used(CodeHost.DeleteBranchWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.CommitWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.CommentWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.OpenWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.CloseWriter, () => ({ write: () => Effect.die("forged") })),
  used(CodeHost.CloseNoteWriter, () => ({ write: () => Effect.die("forged") })),
  // The action never names `MemoryHost`, so it runs through the context as it is: a service that looks the host up at call time meets the
  // forged value. That value is a real `Controls` over the forger's own cell, made through the constructor the value reaches.
  {
    key: MemoryHost.MemoryHost.key,
    found: Effect.serviceOption(MemoryHost.MemoryHost),
    taken: Effect.succeed<Runner>((effect) => effect),
    forged: ({ own, mine }) =>
      Reflect.construct(own.constructor, [{ cell: mine, most: readSettings.most }]),
  },
  used(AccessGrant.AccessGrants, ({ settings }) =>
    AccessGrant.make(
      {
        give: () => Effect.fail(new HostRefused({ reason: "denied" })),
        gives: AccessGrant.exactly,
      },
      settings,
    ),
  ),
];

/**
 * A forger that holds only `effect`: it writes `value` under `key` in the map of the context it runs on. A map that is not a `Map` is left
 * alone, and (r) then fails, which is the point.
 */
const swap = (key: string, value: unknown): Effect.Effect<void> =>
  Effect.map(Effect.context<never>(), (context) => {
    const map = context.mapUnsafe;

    if (map instanceof Map) {
      map.set(key, value);
    }
  });

/** What an action gave: its value on success, else its exit, so a failure shows in the law's message. */
const valueOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isSuccess(exit) ? exit.value : exit;

/** One host case of F8: its host, its action on the host, and what the action must do to the real host. */
interface HostCase {
  readonly label: string;
  readonly host: MemoryHost.Host;
  readonly action: Effect.Effect<unknown, unknown, Needs>;
  readonly landed: (
    label: string,
    start: MemoryHost.Host,
    end: MemoryHost.Host,
    got: Exit.Exit<unknown, unknown>,
  ) => void;
}

// F8. Why it pins a reach as well as limits: docs/explanation/about-the-context.md says a program can write the context's map
// and the lookups after it give what it wrote; a red (r) says Effect changed and docs/explanation/about-the-context.md needs a new look. The limits are this package's:
// every service is bound to its host at build. Plant: (p1) let the commit writer step the cell it finds through `MemoryHost` at call time;
// (p2) the same for the comment writer; (p3) let `answering` read through `get`; (p4) let `grants` yield `MemoryHost` inside `give`; (p5)
// keep one cell per starting host across builds; (p6) let `layer` add an unlisted service; (p7) run `swap` under a `provideService` of a
// key of the forger's own, so it writes a copy.
it.effect.prop(
  "F8 a write to the context's map, made in a forked child under each key the memory host and its grants give, lands for the rest of that provide, the parent included, yet every other key gives what it gave, the case's action lands on the real host and never on the forger's cell, a second build of the same layer starts on the host as drawn with no forged value, and the code outside the provide holds none of the keys, on an empty host, a host of change requests, of commits, of comments, one with a commit for checks and one installed for grants",
  {
    drawn: scene,
    commits: commitScene,
    comments: commentScene,
    grants: grantScene,
    requests: changeScene,
    checks: postCheckScene,
  },
  ({ drawn, commits, comments, grants, requests, checks }) =>
    Effect.gen(function* () {
      expect(CodeHost.PostCheckWriter).toBeTypeOf("function");
      const keys = [
        ...existingKeys,
        used(CodeHost.PostCheckWriter, () => ({ write: () => Effect.die("forged") })),
      ];
      const changes = worldFrom(drawn);
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      const grantWorlds = grantWorld(grants);
      const requestWorld = changeWorld(requests);
      const settings = grantSettings(grantWorlds, false);
      const [first] = changes.held;

      if (first === undefined) {
        return yield* Effect.die("the world holds change requests");
      }

      const posted = row(checks.name, "None");
      const checkHost = Result.getOrThrow(
        MemoryHost.hold(MemoryHost.empty, checks.repository, checks.head, {
          files: new Map(),
          message: "seed",
          parents: [],
        }),
      );
      const cases: ReadonlyArray<HostCase> = [
        {
          label: "(h1) an empty host",
          host: MemoryHost.empty,
          action: Effect.void,
          landed: (label, start, end) =>
            expect(end, `${label}: a read leaves the host as it was`).toBe(start),
        },
        {
          label: "(h2) a host of change requests",
          host: holding(changes.held),
          // Both reads, the one and the list, so a read that finds the host at call time is seen whichever it is.
          action: CodeHost.CodeHost.use((codeHost) =>
            Effect.all({
              one: Effect.map(
                codeHost.get(Read.Read.changeRequest(first.id)),
                Option.getOrUndefined,
              ),
              listed: codeHost.get(
                Read.Read.changeRequests(first.id.repository, new ChangeRequest.Filter({})),
              ),
            }),
          ),
          landed: (label, start, end, got) => {
            const read = valueOf(got);
            expect(
              typeof read === "object" && read !== null && "one" in read ? read.one : read,
              `${label}: CodeHost reads the change request the real host holds`,
            ).toBe(first);
            expect(
              typeof read === "object" &&
                read !== null &&
                "listed" in read &&
                Array.isArray(read.listed)
                ? read.listed.includes(first)
                : read,
              `${label}: and lists it in its repository`,
            ).toBe(true);
            expect(end, `${label}: and leaves the host as it was`).toBe(start);
          },
        },
        {
          label: "(h3) a host of commits",
          host: seeded(commitWorlds.seed),
          action: CodeHost.CommitWriter.use((writer) =>
            writer.write(Write.Write.commit(commitWorlds.asks.a)),
          ),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "made" : got, `${label}: the commit (a) is made`).toBe(
              "made",
            );
            expect(heldCount(end), `${label}: on the real host`).toBe(heldCount(start) + 1);
          },
        },
        {
          label: "a host with a branch to delete",
          host: seeded(commitWorlds.seed),
          action: CodeHost.DeleteBranchWriter.use((writer) =>
            writer.write(
              Write.Write.deleteBranch(
                commitWorlds.repository,
                commitWorlds.branches.x,
                commitWorlds.c1,
              ),
            ),
          ),
          landed: (label, start, end, got) => {
            expect(valueOf(got), label).toBeUndefined();
            const { repository, branches } = commitWorlds;
            const before = HashMap.getUnsafe(start.repositories, repository).branches;
            const after = HashMap.getUnsafe(end.repositories, repository).branches;
            expect(HashMap.has(before, branches.x), label).toBe(true);
            expect(after, label).toEqual(HashMap.remove(before, branches.x));
          },
        },
        {
          label: "(h4) a host of comments",
          host: commentHost(commentWorlds.seed),
          action: CodeHost.CommentWriter.use((writer) =>
            writer.write(Write.Write.comment(commentWorlds.targets.b.on, commentWorlds.line)),
          ),
          landed: (label, start, end, got) => {
            expect(
              Exit.isSuccess(got) ? "posted" : got,
              `${label}: the comment on (b) is posted`,
            ).toBe("posted");
            expect(end.comments.length, `${label}: on the real host`).toBe(
              start.comments.length + 1,
            );
          },
        },
        {
          label: "(h6) a host with both branches for opening",
          host: changeHost({
            branches: requestWorld.branches,
            changeRequests: [],
            issues: [],
            author: requestWorld.author.account,
          }),
          action: ChangeRequests.open(requestWorld.repository, requestWorld.asks[0]),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "opened" : got, `${label}: the draft is opened`).toBe(
              "opened",
            );
            expect(HashMap.size(end.changeRequests), `${label}: on the real host`).toBe(
              HashMap.size(start.changeRequests) + 1,
            );
          },
        },
        {
          label: "(h7) a host with a draft to close",
          host: holding([requestWorld.draft]),
          action: ChangeRequests.close(requestWorld.draft.id, requestWorld.note),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "closed" : got, `${label}: the draft is closed`).toBe(
              "closed",
            );
            expect(HashMap.get(end.changeRequests, requestWorld.draft.id)).toMatchObject({
              value: { _tag: "Closed" },
            });
            expect(end.comments.length, `${label}: the real host kept the note`).toBe(
              start.comments.length + 1,
            );
          },
        },
        {
          label: "(h8) a host with a commit for posting a check",
          host: checkHost,
          action: Check.postCheck(checks.repository, checks.head, posted),
          landed: (label, _start, end, got) => {
            expect(valueOf(got), `${label}: the check is posted`).toEqual(new Check.Check(posted));
            const store = Option.getOrThrow(HashMap.get(end.repositories, checks.repository));
            const rows = Option.getOrThrow(HashMap.get(store.checks, checks.head));
            expect([...rows.values()], `${label}: the real host kept the check`).toEqual([
              new Check.Check(posted),
            ]);
          },
        },
        {
          label: "(h5) a host installed for grants",
          host: MemoryHost.install(MemoryHost.empty, grantWorlds.repository),
          action: Effect.flatMap(
            granted(askOf(grantWorlds, grantWorlds.asks.b)),
            Effect.fromResult,
          ),
          landed: (label, start, end, got) => {
            expect(Exit.isSuccess(got) ? "given" : got, `${label}: the grant (b) is given`).toBe(
              "given",
            );
            expect(end.access.handed.length, `${label}: and the real host keeps its secret`).toBe(
              start.access.handed.length + 1,
            );
          },
        },
      ];

      const outside = yield* contextKeys;

      for (const { label, host, action, landed } of cases) {
        const layer = Layer.provideMerge(
          MemoryHost.grants(settings),
          MemoryHost.layer(host, readSettings),
        );

        for (const [at, swappedKey] of keys.entries()) {
          const where = `${label}, ${swappedKey.key}`;

          const seen = yield* Effect.gen(function* () {
            const added = (yield* forge(outside)).added.map(([key]) => key);
            const own = yield* MemoryHost.MemoryHost;
            const real = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
              Effect.provideService(effect, MemoryHost.MemoryHost, own);
            const start = yield* real(MemoryHost.get);
            // The forger's own cell: an empty host one made past the drawn one, so a read, a write or a grant that lands there is seen.
            const mine = yield* SubscriptionRef.make<MemoryHost.Host>({
              ...MemoryHost.empty,
              made: host.made + 1,
            });
            const mineStart = yield* SubscriptionRef.get(mine);
            const forged = swappedKey.forged({ own, mine, settings });
            const was = yield* Effect.forEach(keys, (each) => each.found);
            const held = yield* swappedKey.taken;

            yield* Fiber.join(yield* Effect.forkChild(swap(swappedKey.key, forged)));

            const now = yield* Effect.forEach(keys, (each) => each.found);
            const read = yield* MemoryHost.get;
            const got = yield* Effect.exit(held(action));

            return {
              added,
              start,
              mineStart,
              forged,
              was,
              now,
              read,
              got,
              end: yield* real(MemoryHost.get),
              mineEnd: yield* SubscriptionRef.get(mine),
            };
          }).pipe(Effect.provide(layer));

          // (r2) The layer gives exactly the keys this law swaps, so a future key cannot be left out of F8.
          expect(
            seen.added.toSorted(),
            `${where}: the layer gives exactly the keys F8 swaps`,
          ).toEqual(keys.map((each) => each.key).toSorted());

          // (r) first: the write truly lands, so what follows is not a pass for a write that reached nothing.
          expect(
            Option.getOrUndefined(seen.now[at] ?? Option.none()),
            `${where}: the write to the context's map did not land: docs/explanation/about-the-context.md may be stale, read effect's Context.ts`,
          ).toBe(seen.forged);

          if (swappedKey.key === MemoryHost.MemoryHost.key) {
            expect(
              seen.read.made,
              `${where}: get through the context now reads the forger's cell`,
            ).toBe(host.made + 1);
          }

          // (o) Every other key gives the very value it gave before the write.
          for (const [other, each] of keys.entries()) {
            if (other !== at) {
              expect(
                Option.getOrUndefined(seen.now[other] ?? Option.none()),
                `${where}: ${each.key} gives what it gave`,
              ).toBe(Option.getOrUndefined(seen.was[other] ?? Option.none()));
            }
          }

          // (a) The action lands on the real host, read through the value taken before the write, and never on the forger's cell.
          expect(seen.start, `${where}: the real host starts as drawn`).toBe(host);
          landed(where, seen.start, seen.end, seen.got);
          expect(seen.mineEnd, `${where}: the forger's cell is as it was made`).toBe(
            seen.mineStart,
          );

          // (s) Another build of the same layer value starts on the host as drawn, and no key gives the forged value.
          const again = yield* Effect.gen(function* () {
            return {
              host: yield* MemoryHost.get,
              found: yield* Effect.forEach(keys, (each) => each.found),
            };
          }).pipe(Effect.provide(layer));

          expect(again.host, `${where}: another build starts on the host as drawn`).toBe(host);
          expect(
            again.found.map(Option.getOrUndefined).filter((value) => value === seen.forged),
            `${where}: another build gives no forged value`,
          ).toEqual([]);

          // (x) The code outside the provide holds none of the keys.
          expect(
            [...(yield* contextKeys)].filter((key) => keys.some((each) => each.key === key)),
            `${where}: the context outside the provide holds none of the keys`,
          ).toEqual([]);
        }
      }
    }),
  RUNS,
);
