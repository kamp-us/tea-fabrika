import { EntryId, Position, Revision, type Entry } from "@kalfa/ledger";

export const board = "synthetic-feed-board";
export const repository = "synthetic-owner/synthetic-repo";
export const link = `https://github.com/${repository}/issues/42#issuecomment-77`;
export const shared = "fabrikalfa/records";
export const variable = "fabrikalfa/repository-variables/CI_CONFIG";
export const other = "secrets/uses/synthetic";
export const privateMark = "synthetic-private-marker";
export const fields = { asker: "synthetic", ask: "b".repeat(32), at: "2026-11-30T00:00:00.000Z" };
export const decision = {
  ...fields,
  _tag: "Decided",
  for: { subject: `asker:${privateMark}`, permission: "read", object: `repository:${repository}` },
  result: "refused",
};
export const comment = {
  ...fields,
  _tag: "CommentWritten",
  for: { repository, number: 42 },
  result: { _tag: "Posted", link },
};
export const target = { ...fields, repository: "kamp-us/tea-fabrika", name: "CI_CONFIG" };
export const finished = { ...target, _tag: "VariableWriteFinished", result: "written" };

export const entry = (position: number, stream: string, body: Entry["body"]): Entry => ({
  id: EntryId.make(`synthetic-${position}`),
  stream,
  position: Position.make(position),
  revision: Revision.make(position),
  arrivedAt: 0,
  type: "synthetic",
  body,
  metadata: { mark: privateMark },
});

export const trace = [
  entry(1, shared, { ...decision, at: "2026-11-29T00:00:00.000Z" }),
  entry(2, variable, finished),
  entry(3, shared, comment),
  entry(4, other, { unexpected: privateMark }),
];

export const traceFeed = {
  rows: [
    { action: "issue comment", outcome: "posted", link },
    { action: "repository variable write", outcome: "written" },
    { action: "permission check", outcome: "refused" },
  ],
};

export const legacyHeaders = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-11-25",
};

export const rpc = (method: string, params: object = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
export const readCall = rpc("tools/call", { name: "read_feed", arguments: {} });
