import { Arbitrary, Option, Schema } from "effect";

import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { accountId, between, changeId, path, wordPart } from "./CodeHost.test-support.ts";
import { commentText, issueId } from "./Comment.test-support.ts";
import { HostAccount } from "./HostAccount.ts";

interface ChangeScene {
  readonly word: string;
  readonly number: number;
  readonly account: number;
}

export const changeScene: Arbitrary.Arbitrary<ChangeScene> = Arbitrary.all({
  word: wordPart,
  number: between(2, 100),
  account: between(1, 500),
});

const branch = Schema.decodeSync(ChangeRequest.Draft.fields.target);
const commit = (number: number) =>
  Schema.decodeSync(ChangeRequest.Draft.fields.newest)(number.toString(16).padStart(40, "0"));

export const changeWorld = ({ word, number, account }: ChangeScene) => {
  const repository = path(`team${word}/project`);
  const other = path(`fork${word}/project`);
  const base = branch(`main-${word}`);
  const alt = branch(`alt-${word}`);
  const name = branch(`Work-${word}`);
  const prefix = branch(`${name}/fix`);
  const caseVariant = branch(name.toLowerCase());
  const local = { repository, name };
  const fork = { repository: other, name };
  const marker = `«private-${word}»`;
  const author = new Author.Account({
    account: new HostAccount({ id: accountId(account), name: `${marker} author` }),
  });
  const newest = commit(number);
  const baseCommit = commit(number + 1);
  const mergedAs = commit(number + 2);
  const forkCommit = commit(number + 3);
  const branches = [
    { repository, name, commit: newest },
    { repository, name: caseVariant, commit: baseCommit },
    { repository, name: base, commit: baseCommit },
    { repository, name: alt, commit: baseCommit },
    { repository: other, name, commit: forkCommit },
    { repository: other, name: base, commit: baseCommit },
  ];
  const title = `${marker} title`;
  const description = `${marker} 文 😀\n`;
  const note = commentText(`  ${marker} **note**\n\n文 😀  `);
  const asks = [
    new ChangeRequest.OpenAsk({ source: local, target: base, title, description: "", draft: true }),
    new ChangeRequest.OpenAsk({ source: fork, target: base, title, description, draft: false }),
  ] as const;
  const fields = (offset: number) => ({
    id: changeId(repository, number + offset),
    source: new ChangeRequest.SourceBranch({ repository: Option.some(repository), name }),
    target: base,
    newest,
    title,
    description,
    author,
  });
  const draft = new ChangeRequest.Draft(fields(1));
  const open = new ChangeRequest.Open({ ...fields(2), target: alt });
  const closed = new ChangeRequest.Closed(fields(-1));
  const merged = new ChangeRequest.Merged({ ...fields(0), mergedAs });
  const remote = new ChangeRequest.Open({ ...open, id: changeId(other, open.id.number) });
  const near = [
    new ChangeRequest.Open({
      ...fields(3),
      source: new ChangeRequest.SourceBranch({ ...draft.source, name: prefix }),
    }),
    new ChangeRequest.Open({
      ...fields(4),
      source: new ChangeRequest.SourceBranch({ ...draft.source, name: caseVariant }),
    }),
    new ChangeRequest.Open({
      ...fields(5),
      source: new ChangeRequest.SourceBranch({ repository: Option.some(other), name }),
    }),
    new ChangeRequest.Open({
      ...fields(6),
      source: new ChangeRequest.SourceBranch({ repository: Option.none(), name }),
    }),
  ];
  const missing = changeId(repository, number + 20);
  const issue = issueId(repository, missing.number);
  const remoteMissing = new ChangeRequest.Open({ ...remote, id: changeId(other, missing.number) });
  const listed = [open, ...near, closed, merged, draft, remote];

  return {
    repository,
    other,
    author,
    branches,
    newest,
    baseCommit,
    forkCommit,
    mergedAs,
    marker,
    note,
    asks,
    draft,
    open,
    closed,
    merged,
    remote,
    remoteMissing,
    near,
    missing,
    issue,
    listed,
  };
};

export type ChangeWorld = ReturnType<typeof changeWorld>;
