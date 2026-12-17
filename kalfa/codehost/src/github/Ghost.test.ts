// GA1: GitHub says an author was deleted two ways, `user: null` and its own `ghost` stand-in account, and both read as one author, the ghost. A
// login that only looks like `ghost` is an account. It runs in memory on every pull request, on `@kalfa/github/test`'s fake, so the client's real
// decoding runs. H2 holds `user: null` over every class of (A) by (B) by (C); this file holds the `ghost` login and its lookalikes.
import { expect, it } from "@effect/vitest";
import type * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Arbitrary, Effect, Equal, Layer, Option, Result, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import { between, plain, SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as HostAccount from "../HostAccount.ts";
import * as Read from "../Read.ts";
import {
  casesOf,
  onePull,
  type PullJson,
  pullPages,
  worlds,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const everything = new ChangeRequest.Filter({});

const ask = <A>(read: Read.Read<A>) =>
  Effect.result(CodeHost.CodeHost.use((host) => host.get(read)));

/** The layer under test over this `GitHub` service, with a limit far above any list here. */
const over = (github: Layer.Layer<GitHub.GitHub>) =>
  CodeHostGitHub.layer(withMost(1000)).pipe(Layer.provide(github));

/**
 * The ghost's id and a lookalike's are drawn far from GitHub's own ghost id (10137 on github.com, from memory), so a rule that reads the id and not
 * the login is red.
 */
const ghosts = Arbitrary.all({
  world: worlds,
  ghostId: between(1_000_000, 1_900_000_000),
  lookalikeId: between(1_000_000, 1_900_000_000),
  n: between(0, 99_999),
});

type Kind = "K1" | "K2" | "K3";

/** A change request as it was written, with another number and author: the core's own Schema writes it, so every check of the core's words runs. */
const rewritten = (
  changeRequest: ChangeRequest.ChangeRequest,
  number: number,
  author: Author.Author,
): ChangeRequest.ChangeRequest => {
  const encoded = plain(changeRequest);

  return Schema.decodeUnknownSync(ChangeRequest.ChangeRequest)({
    ...encoded,
    id: { ...encoded.id, number },
    author: Schema.encodeSync(Author.Author)(author),
  });
};

/** One pull of (A) by GitHub's three ways of naming an author, and the change request each reads as. */
const variantsOf = (
  pull: PullJson,
  expected: ChangeRequest.ChangeRequest,
  drawn: { readonly ghostId: number; readonly lookalikeId: number; readonly n: number },
  number: number,
): ReadonlyArray<{
  readonly kind: Kind;
  readonly pull: PullJson;
  readonly expected: ChangeRequest.ChangeRequest;
}> => {
  const lookalike = (login: string) => ({
    kind: "K3" as const,
    pull: { ...pull, number, user: { id: drawn.lookalikeId, login } },
    expected: rewritten(
      expected,
      number,
      new Author.Account({
        account: new HostAccount.HostAccount({
          id: Schema.decodeUnknownSync(HostAccount.AccountId)(drawn.lookalikeId),
          name: login,
        }),
      }),
    ),
  });

  return [
    {
      kind: "K1",
      pull: { ...pull, number, user: null },
      expected: rewritten(expected, number, Author.ghost),
    },
    {
      kind: "K2",
      pull: { ...pull, number, user: { id: drawn.ghostId, login: "ghost" } },
      expected: rewritten(expected, number, Author.ghost),
    },
    // (K3): a login that starts with `ghost`, and one that ends with it.
    lookalike(`ghost-${drawn.n}`),
    lookalike(`g${drawn.n}-ghost`),
  ];
};

/** The kinds of author a list of pulls reaches, each read off GitHub's JSON, in the plan's order. */
const reachedKinds = (pulls: ReadonlyArray<PullJson>): string =>
  (
    [
      ["K1", pulls.some((p) => p.user === null)],
      ["K2", pulls.some((p) => p.user?.login === "ghost")],
      [
        "K3",
        pulls.some(
          (p) => p.user !== null && p.user.login !== "ghost" && p.user.login.includes("ghost"),
        ),
      ],
    ] as const
  )
    .flatMap(([id, yes]) => (yes ? [id] : []))
    .join(" ");

// GA1. Plant: read only `user: null` as the ghost (K2: the `ghost` login is read as an account); match GitHub's id 10137 and not the login (K2: the
// drawn id is not 10137); match `login.startsWith("ghost")` or `login.includes("ghost")` (K3: a lookalike is read as the ghost).
it.effect.prop(
  "GA1 the ghost on GitHub: for every class of state, a pull by user null and the same pull by the ghost login give equal change requests, whole and by Equal, both by the ghost, on the one read and in a list, and a login that only starts or ends with ghost is an account of its own id and login",
  { drawn: ghosts },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { world } = drawn;

      // The first case of each class of (A): from the repository itself, body null, by an account.
      const bases = casesOf(world, world.scene.number).filter(
        (each) =>
          each.pull.user !== null &&
          each.pull.body === null &&
          each.pull.head.repo !== null &&
          each.pull.head.repo.id === each.pull.base.repo.id,
      );

      expect(bases.length, "one pull of each of the seven classes of (A)").toBe(7);
      expect(
        new Set(bases.map((each) => each.expected._tag)).size,
        "every class of change request",
      ).toBe(4);

      const ones = bases.map((each) =>
        variantsOf(each.pull, each.expected, drawn, each.pull.number),
      );
      const listed = bases.flatMap((each, index) =>
        variantsOf(each.pull, each.expected, drawn, world.scene.number + 1000 + index * 4).map(
          (variant, at) => ({
            ...variant,
            pull: {
              ...variant.pull,
              number: variant.pull.number + at,
              node_id: `PR_${variant.pull.number + at}`,
            },
            expected: rewritten(
              variant.expected,
              variant.pull.number + at,
              variant.expected.author,
            ),
          }),
        ),
      );

      expect(
        reachedKinds(listed.map((each) => each.pull)),
        "the generator reaches every kind of author",
      ).toBe("K1 K2 K3");

      const answers = yield* Effect.gen(function* () {
        const read = [];

        for (const variants of ones) {
          const each = [];

          for (const variant of variants) {
            const one = yield* ask(Read.Read.changeRequest(variant.expected.id)).pipe(
              Effect.provide(over(GitHubTest.layer([onePull(variant.pull)]))),
            );

            each.push({
              variant,
              found: Result.isSuccess(one) ? Option.getOrUndefined(one.success) : undefined,
            });
          }

          read.push(each);
        }

        const list = yield* ask(Read.Read.changeRequests(world.repository, everything)).pipe(
          Effect.provide(
            over(
              GitHubTest.layer([
                pullPages([
                  listed.slice(0, 10).map((each) => each.pull),
                  listed.slice(10).map((each) => each.pull),
                ]),
              ]),
            ),
          ),
        );

        return { read, list };
      });

      for (const each of answers.read) {
        const [byNull, byLogin, ...lookalikes] = each;

        expect(byNull?.found, "user null is read").toBeDefined();
        expect(byLogin?.found, "the ghost login is read").toBeDefined();

        if (byNull?.found !== undefined && byLogin?.found !== undefined) {
          const label = `${byNull.variant.expected._tag} ${byNull.variant.pull.state}`;

          expect(
            plain(byLogin.found),
            `${label}: the ghost login and user null give one change request, whole`,
          ).toEqual(plain(byNull.found));
          expect(Equal.equals(byLogin.found, byNull.found), `${label}: and by Equal`).toBe(true);
          expect(plain(byNull.found), `${label}: by the ghost, whole`).toEqual(
            plain(byNull.variant.expected),
          );
          expect(
            Equal.equals(byNull.found.author, Author.ghost),
            `${label}: user null is the ghost`,
          ).toBe(true);
          expect(
            Equal.equals(byLogin.found.author, Author.ghost),
            `${label}: the ghost login is the ghost`,
          ).toBe(true);
        }

        for (const lookalike of lookalikes) {
          const login = lookalike.variant.pull.user?.login;

          expect(lookalike.found, `${login}: read`).toBeDefined();
          expect(
            lookalike.found === undefined ? undefined : plain(lookalike.found),
            `${login}: an account of its own id and login, whole`,
          ).toEqual(plain(lookalike.variant.expected));
        }
      }

      expect(Result.isSuccess(answers.list), "the list is read").toBe(true);
      expect(
        Result.isSuccess(answers.list) ? answers.list.success.map(plain) : undefined,
        "the list holds each one, whole, in order of number, both deleted forms by the ghost",
      ).toEqual(listed.map((each) => plain(each.expected)));
    }),
  RUNS,
);
