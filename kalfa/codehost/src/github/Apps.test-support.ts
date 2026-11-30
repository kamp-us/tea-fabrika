// The app over GitHub, as the forge laws build it: the layer under test with the README's recorder over its writer, over the context's
// GitHub for comments and over a fake Git Data API for commits.
import { Layer } from "effect";
import { withMost } from "../CodeHost.test-support.ts";
import { type Recorded, recordingComments } from "../Write.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { type GitData, gitDataHost, recordingCommits } from "./GitData.test-support.ts";

/** The app over GitHub: the layer under test over the context's GitHub, with the README's recorder over its comment writer. */
export const gitHubApp = (seen: Array<Recorded>) => {
  const host = CodeHostGitHub.layer(withMost(1000));

  return Layer.merge(host, recordingComments(seen).pipe(Layer.provide(host)));
};

/** The app over a fake Git Data API: the layer under test over a fake that holds `data`, with the README's recorder over its commit writer. */
export const gitHubCommitApp = (data: GitData, seen: Array<Recorded>) => {
  const host = gitDataHost(data);

  return Layer.merge(host, recordingCommits(seen).pipe(Layer.provide(host)));
};
