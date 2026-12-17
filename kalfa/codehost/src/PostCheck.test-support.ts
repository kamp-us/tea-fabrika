import { CommitId } from "@kalfa/git/CommitId";
import { Arbitrary } from "effect";

import * as Check from "./Check.ts";
import { scene, worldFrom } from "./CodeHost.test-support.ts";

export const states = [
  "Pending",
  "Passed",
  "Failed",
  "None",
] as const satisfies ReadonlyArray<Check.CheckState>;

export const postCheckScene = scene.pipe(
  Arbitrary.map((drawn) => {
    const { repository, other } = worldFrom(drawn);
    const head = CommitId.make(`a${drawn.hexes[0]}`);
    const earlier = CommitId.make(`b${drawn.hexes[1]}`);
    const elsewhere = CommitId.make(`c${drawn.hexes[2]}`);
    const absent = CommitId.make(`d${drawn.hexes[2]}`);
    const name = Check.CheckName.make(`ci/${drawn.marker}`);
    return {
      repository,
      other,
      head,
      earlier,
      elsewhere,
      absent,
      name,
      marker: drawn.marker,
      seed: [
        { repository, commit: head },
        { repository, commit: earlier },
        { repository: other, commit: head },
        { repository: other, commit: elsewhere },
      ],
    };
  }),
);

export const row = (name: Check.CheckName, state: Check.CheckState): Check.CheckPost => ({
  name,
  state,
});
