import { finalFixture, type GrantKind, type Move, type Scene } from "./History.test-support.ts";

/** The fixture's own project and keys, and a few shorthands every class law uses. */
export const world = (scene: Scene) => {
  const fixture = finalFixture(scene);
  const { ctx } = fixture;
  const pair = ctx.world;

  return { fixture, ctx, pair, project: fixture.project };
};

export const grant = (signer: number, target: number, kind: GrantKind = "window"): Move => ({
  _: "grant",
  signer,
  target,
  kind,
});

export const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });
