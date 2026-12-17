import { HashMap, Option, Result } from "effect";

import type { ChangeRequestSeed } from "./ChangeRequestTest.test-support.ts";
import { openIssue } from "./Issue.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";

export const changeHost = (seed: ChangeRequestSeed): MemoryHost.Host => {
  let host = MemoryHost.grantAs(MemoryHost.empty, { account: seed.author });
  for (const each of seed.changeRequests) host = Result.getOrThrow(MemoryHost.add(host, each));
  for (const issue of seed.issues)
    host = Result.getOrThrow(MemoryHost.file(host, openIssue(issue)));
  for (const { repository, name, commit } of seed.branches) {
    const commits = HashMap.get(host.repositories, repository);
    if (Option.isNone(commits) || !HashMap.has(commits.value.commits, commit)) {
      host = Result.getOrThrow(
        MemoryHost.hold(host, repository, commit, { parents: [], message: "", files: new Map() }),
      );
    }
    host = Result.getOrThrow(MemoryHost.point(host, repository, name, Option.some(commit)));
  }
  return host;
};
