// What the laws of the link flow and the `kalfa identity link` command share: what one run draws, the project a run starts from for each class of the plan,
// the stand-in device and membership that fail or count, and the read of what a membership log kept. The `/test` suite (`LinkTest.ts`) reads it, so it
// imports no package of this repository.
//
// Every class is built on the link fixture of `Links.test-support.ts`, with links made on the site under test, so a law reaches each class whatever site an
// adapter names. The three ids of a draw are never one id: the fixture's links use the first two, and the site answers the third, so the account the site
// answers is in no link unless a class puts it in one.
import { Arbitrary, Effect, Option, Ref } from "effect";

import { tokenText } from "./Accounts.test-support.ts";
import { Device } from "./Device.ts";
import { DeviceUnavailable, IdentityUnavailable, type Reason } from "./Errors.ts";
import { type Ctx, N, type Scene, sceneTexture } from "./History.test-support.ts";
import { AccountId, type HumanId, Revision, type Site } from "./Ids.ts";
import { V } from "./Invite.test-support.ts";
import type { Pair } from "./Keys.test-support.ts";
import {
  drawnOf,
  foldL,
  type LFixture,
  link,
  linkFixture,
  linkTexture,
  signedL,
  SITES,
} from "./Links.test-support.ts";
import { Membership } from "./Membership.ts";
import type { MembershipLog } from "./MembershipLog.ts";
import type { Signed } from "./Signed.ts";

/** (a): what one run draws: the scene, the link draw (its three ids and its long site), and two tokens. */
export const linkRunTexture = Arbitrary.all({
  scene: sceneTexture,
  draw: linkTexture,
  token: tokenText,
  other: tokenText,
});

export type LinkRun = typeof linkRunTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The world one run is built in: the link fixture, and the three ids of its draw. `fresh` is the id the site answers, in no link of any class but (d1). */
export interface LinkWorld {
  readonly ctx: Ctx;
  readonly fixture: LFixture;
  readonly taken: number;
  readonly fresh: AccountId;
  readonly long: string;
}

export const linkWorld = (scene: Scene, draw: LinkRun["draw"]): LinkWorld => {
  const fixture = linkFixture(scene, draw.t0);
  const drawn = drawnOf(draw);

  return {
    ctx: fixture.ctx,
    fixture,
    taken: drawn.ids[0],
    fresh: AccountId.make(drawn.ids[2]),
    long: drawn.long,
  };
};

/** A site that is not this one: one the other links of a class are made on. */
const otherSite = (site: Site): string => (site === SITES.slack ? SITES.github : SITES.slack);

/**
 * Where a run starts: the changes the membership log holds, the device's key, its human when it has one, and where the flow must stop before the site is
 * asked, if it must.
 */
export interface Start {
  readonly cls: string;
  readonly note: string;
  readonly signed: ReadonlyArray<Signed>;
  readonly device: Pair;
  readonly human: Option.Option<HumanId>;
  readonly refused: Option.Option<Reason>;
}

const start = (
  world: LinkWorld,
  cls: string,
  note: string,
  device: number,
  refused: Reason | undefined,
  signed: ReadonlyArray<Signed> = world.fixture.signed,
): Start => {
  const pair = world.ctx.world(device);

  return {
    cls,
    note,
    signed,
    device: pair,
    human: Option.map(world.fixture.project.key(pair.key), (key) => key.human),
    refused: Option.fromNullishOr(refused),
  };
};

/** The fixture with more links folded in, as the membership log would hold it. */
const withLinks = (world: LinkWorld, ...moves: ReadonlyArray<ReturnType<typeof link>>) =>
  foldL(world.fixture, moves).signed;

/**
 * (c): the project before the site is asked, in check order, each class passing every earlier check and reaching its own; (c6) and (c7) pass every check.
 */
export const startsBefore = (world: LinkWorld, site: Site): ReadonlyArray<Start> => [
  start(world, "(c1)", "no project yet", N.D, "NotCreated", []),
  start(world, "(c2)", "a key the project never had", N.Z, "UnknownKey"),
  start(world, "(c3)", "a human key that was in, then revoked", N.P, "KeyOut"),
  start(world, "(c4)", "a key of kind window", N.W, "NotHuman"),
  start(world, "(c4)", "a key of kind command", N.C, "NotHuman"),
  start(
    world,
    "(c5)",
    "a human key whose human links an account on this site",
    N.L,
    "SiteLinked",
    withLinks(world, link(N.D, site, world.taken)),
  ),
  start(
    world,
    "(c6)",
    "a human key whose human links an account on another site only",
    N.D,
    undefined,
    withLinks(world, link(N.D, otherSite(site), world.taken)),
  ),
  start(world, "(c7)", "a human key with no link", N.D, undefined),
  start(world, "(c7)", "the other human's key, with no link", V.L2, undefined),
];

/** (c6) and (c7): the classes that pass every check before the site. */
export const startsPassing = (world: LinkWorld, site: Site): ReadonlyArray<Start> =>
  startsBefore(world, site).filter((each) => Option.isNone(each.refused));

/** (c7): a human key with no link, on the fixture as it is. */
export const startClear = (world: LinkWorld): Start =>
  start(world, "(c7)", "a human key with no link", N.D, undefined);

/** (d1): the account the site answers is linked already, by the other human. */
export const startTaken = (world: LinkWorld, site: Site): Start =>
  start(
    world,
    "(d1)",
    "the account the site answers is the other human's",
    N.D,
    undefined,
    withLinks(world, link(V.L2, site, world.fresh)),
  );

/** (d2): the change that takes the device's key out while the person is on the site: L revokes D. */
export const revokeOfDevice = (world: LinkWorld): Signed =>
  signedL(world.ctx, { _: "revoke", signer: N.L, target: N.D });

/** A device over a key, that counts each call to sign, and fails with `fail` when one is given, signing nothing. */
export const countingDevice = (
  pair: Pair,
  fail?: DeviceUnavailable,
): Effect.Effect<{ readonly device: Device["Service"]; readonly signs: Ref.Ref<number> }> =>
  Effect.map(Ref.make(0), (signs) => ({
    signs,
    device: Device.of({
      key: pair.key,
      sign: (bytes) =>
        Effect.andThen(
          Ref.update(signs, (count) => count + 1),
          fail === undefined ? pair.sign(bytes) : Effect.fail(fail),
        ),
    }),
  }));

/** (d3): every way the device cannot sign: it holds no key of kind human (`missing`), or its key store did not sign (`failed`). */
export const deviceFailures: ReadonlyArray<DeviceUnavailable> =
  DeviceUnavailable.fields.reason.literals.map((reason) => new DeviceUnavailable({ reason }));

/** (d4) and (d5): a membership log that could not answer. */
const unavailable = (): IdentityUnavailable => IdentityUnavailable.badRow("a stand-in log");

/** How a stand-in membership breaks: its submit fails (d4), or its view does (d5). */
export type Broken = "submit" | "view";

/** A membership over another that fails as `broken` says. */
export const brokenMembership = (
  membership: Membership["Service"],
  broken: Broken | undefined,
): Membership["Service"] => {
  switch (broken) {
    case undefined:
      return membership;
    case "submit":
      return Membership.of({ ...membership, submit: () => Effect.fail(unavailable()) });
    case "view":
      return Membership.of({ ...membership, view: Effect.fail(unavailable()) });
  }
};

/** Every change a membership log kept, oldest first, as the text it keeps and the body that was signed. */
export const keptTexts = (log: MembershipLog["Service"]) =>
  Effect.map(Effect.orDie(log.read(Revision.make(0))), (kept) =>
    kept.map((each) => ({ body: each.signed.body, key: each.signed.key })),
  );
