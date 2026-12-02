import { BranchName } from "@kalfa/git/Ref";
import { Arbitrary, Redacted, Schema } from "effect";
import { path, wordPart } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";

const flag = Arbitrary.schema(Schema.Boolean);

export const hostSettingsDraw = Arbitrary.all({
  word: wordPart,
  mergeCommit: flag,
  squash: flag,
  rebase: flag,
  deleteSourceBranch: flag,
  autoMerge: flag,
});

type Drawn<A> = A extends Arbitrary.Arbitrary<infer Value> ? Value : never;

/** The law's own six fields, independent of the product schema. */
export const hostSettingsWorld = ({
  word,
  mergeCommit,
  squash,
  rebase,
  deleteSourceBranch,
  autoMerge,
}: Drawn<typeof hostSettingsDraw>) => {
  const repository = path(`Group${word}/Project`);
  const twin = path(`Group${word}/project`);
  const neighbor = path(`Other${word}/Project`);
  const missing = path(`Missing${word}/Project`);
  const branchMarker = `settings-branch-${word}é`;
  const causeMarker = `synthetic read cause ${word}`;
  const current = {
    mergeCommit,
    squash,
    rebase,
    defaultBranch: BranchName.make(`Release/${branchMarker}`),
    deleteSourceBranch,
    autoMerge,
  };
  const changed = {
    mergeCommit: !mergeCommit,
    squash: !squash,
    rebase: !rebase,
    defaultBranch: BranchName.make(`release/${branchMarker}`),
    deleteSourceBranch: !deleteSourceBranch,
    autoMerge: !autoMerge,
  };
  const uniform = (flag: boolean) => ({
    mergeCommit: flag,
    squash: flag,
    rebase: flag,
    defaultBranch: current.defaultBranch,
    deleteSourceBranch: flag,
    autoMerge: flag,
  });
  const failures: readonly [Errors.HostUnavailable, Errors.HostRefused, Errors.HostUnreadable] = [
    new Errors.HostUnavailable({}),
    new Errors.HostRefused({ reason: "denied" }),
    new Errors.HostUnreadable({ cause: Redacted.make(causeMarker) }),
  ];

  return { repository, twin, neighbor, missing, current, changed, uniform, failures, branchMarker, causeMarker };
};

export const hostSettingsPutWorld = (drawn: Drawn<typeof hostSettingsDraw>) => {
  const { repository, twin, neighbor, current, changed, branchMarker } = hostSettingsWorld(drawn);
  return {
    seed: {
      repository,
      twin,
      neighbor,
      missing: path(`Group${drawn.word}/pRoject`),
      current,
      twinSettings: changed,
      neighborSettings: { ...current, defaultBranch: BranchName.make(`Elsewhere/${branchMarker}`) },
    },
    changed,
    branchMarker,
    causeMarker: `synthetic put cause ${drawn.word}`,
  };
};

export type HostSettingsPutSeed = ReturnType<typeof hostSettingsPutWorld>["seed"];
