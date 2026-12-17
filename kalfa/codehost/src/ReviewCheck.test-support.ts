import { Arbitrary, Schema } from "effect";

import { accountId, changeId, listing, scene, worldFrom } from "./CodeHost.test-support.ts";
import { ChangeRequest, Check, CodeHost, HostAccount, Read, Review } from "./index.ts";
import type { ReviewCheckSeed } from "./ReviewCheckTest.test-support.ts";

const Commit = ChangeRequest.Draft.fields.newest;

export const reviewCheckScene = scene.pipe(
  Arbitrary.map((drawn) => {
    const world = worldFrom(drawn);
    const { repository, other, empty, marker } = world;
    const changeRequests = [
      ...listing(world, repository, 3, drawn.number),
      ...listing(world, other, 1, drawn.number),
    ];
    const id = changeId(repository, drawn.number);
    const beside = changeId(repository, drawn.number + 1);
    const across = changeId(other, drawn.number);
    const head = Schema.decodeSync(Commit)(`a${drawn.hexes[0]}`);
    const earlier = Schema.decodeSync(Commit)(`f${drawn.hexes[1]}`);
    const fork = Schema.decodeSync(Commit)(`b${drawn.hexes[2]}`);
    const [original, renamedAccount] = world.accounts.sameId;
    // Different digit counts make numeric order differ from ordering the ids as text.
    const lowerId = accountId(900_000_000 + (drawn.account % 100_000_000));
    const reviewer = new HostAccount.HostAccount({ id: lowerId, name: original.name });
    const renamed = new HostAccount.HostAccount({ id: lowerId, name: renamedAccount.name });
    const sameLogin = new HostAccount.HostAccount({ id: original.id, name: original.name });
    const request = new Review.AskForChanges({ reviewer, commit: earlier });
    const approval = new Review.Approve({ reviewer: sameLogin, commit: head });
    const replaced = new Review.Approve({ reviewer: renamed, commit: head });
    const forkReview = new Review.Approve({ reviewer, commit: fork });
    const equalCommit = new Review.AskForChanges({ reviewer: renamed, commit: head });
    const seed: ReviewCheckSeed = {
      changeRequests,
      commits: [
        { repository, commit: head },
        { repository, commit: earlier },
        { repository: other, commit: head },
        { repository: other, commit: fork },
      ],
    };
    return {
      repository,
      other,
      empty,
      marker,
      most: drawn.most,
      branch: world.shared,
      unheldId: world.unheld.g,
      seed,
      id,
      beside,
      across,
      head,
      earlier,
      fork,
      request,
      approval,
      replaced,
      forkReview,
      equalCommit,
    };
  }),
);

export const check = (name: string, state: Check.CheckState): Check.Check =>
  new Check.Check({ name: Check.CheckName.make(name), state });

export const plainReviews = (rows: ReadonlyArray<Review.Review>) =>
  rows.map((row) => Schema.encodeSync(Review.Review)(row));

export const plainChecks = (rows: ReadonlyArray<Check.Check>) =>
  rows.map((row) => Schema.encodeSync(Check.Check)(row));

export const reviewsOf = (id: ReviewCheckSeed["changeRequests"][number]["id"]) =>
  CodeHost.CodeHost.use((host) => host.get(Read.Read.reviews(id)));

export const checksOf = (
  repository: ReviewCheckSeed["commits"][number]["repository"],
  commit: ReviewCheckSeed["commits"][number]["commit"],
) => CodeHost.CodeHost.use((host) => host.get(Read.Read.checks(repository, commit)));
