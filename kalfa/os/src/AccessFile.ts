/** The reviewed rows that name a project's rooms, who may use them, its controls and its programs' rights. */
import { RepositoryPath } from "@kalfa/codehost";
import { Setting, SettingGroup } from "@kalfa/config";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { CommitId } from "@kalfa/git/CommitId";
import { HumanId } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Redacted, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { BranchSettings, type Row } from "./BranchSettings.ts";

const Sha256 = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, { message: "The SHA-256 is 64 lowercase hex digits." }),
);
/** The installer read this commit and vouches for the bytes with this SHA-256. */
export const Approval = Schema.Struct({ revision: CommitId, digest: Sha256 });
export type Approval = typeof Approval.Type;
/** The approvals a project applied, oldest first. */
export const stream = "os/access";
export const Approved = Schema.Struct({
  ...Approval.fields,
  repository: RepositoryPath.RepositoryPath,
});

export class AccessRefused extends Schema.TaggedError<AccessRefused>()("AccessRefused", {
  reason: Schema.Literals(["approval", "file", "members", "owner", "rules", "unavailable"]),
  message: Schema.String,
  cause: Schema.optional(Hidden.Cause),
}) {}
export const refuse = (reason: AccessRefused["reason"], message: string, cause?: unknown) =>
  new AccessRefused({ reason, message, cause: Redacted.make(cause) });

const Word = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u, {
    message: "A role's id is up to 64 letters, digits, hyphens and underscores.",
  }),
);
const Members = Schema.Array(
  Schema.String.check(
    Schema.isPattern(/^(?:human:[A-Za-z0-9_-]{1,64}|agent:[A-Za-z0-9_.:-]{1,255})$/u, {
      message: "A role's member is human:<id> or agent:<id>.",
    }),
  ),
);
const People = Schema.Array(
  Schema.String.check(
    Schema.isPattern(/^(?:(?:human|role):[A-Za-z0-9_-]{1,64}|agent:[A-Za-z0-9_.:-]{1,255})$/u, {
      message: "Each name is human:<id>, agent:<id> or role:<id>.",
    }),
  ),
);
const Rule = Schema.Literals(["allow", "deny"]);
const Override = Schema.Struct({
  everyone: Schema.optionalKey(Rule),
  allow: Schema.optionalKey(People),
  deny: Schema.optionalKey(People),
});
export const actions = ["pause", "resume", "stop", "kill"] as const;
export const lists = ["read", "write", "use"] as const;
const Room = Schema.Struct({
  id: RoomId,
  path: Schema.String.check(
    Schema.isPattern(/^\/public(?:\/(?!\.{1,2}(?:\/|$))[^\s/\\"']+)+$/u, {
      message: "A room's path is under /public.",
    }),
  ),
  follows: Schema.optionalKey(Schema.Literal(true)),
  read: Schema.optionalKey(People),
  write: Schema.optionalKey(People),
  use: Schema.optionalKey(People),
  pause: Schema.optionalKey(Override),
  resume: Schema.optionalKey(Override),
  stop: Schema.optionalKey(Override),
  kill: Schema.optionalKey(Override),
});
const Relationship = Schema.Struct({
  subject: Schema.String,
  relation: Schema.String,
  object: Schema.String,
});
const pattern = {
  message: "This row is not a program's right to push branches of the file's repository.",
};
const Rows = Schema.Struct({
  repository: RepositoryPath.RepositoryPath,
  roles: Schema.Array(Schema.Struct({ id: Word, members: Members })),
  controls: Schema.Struct({ pause: Rule, resume: Rule, stop: Rule, kill: Rule }),
  rooms: Schema.Array(Room),
  relationships: Schema.Array(Relationship),
}).check(
  Schema.makeFilter(({ relationships, repository }) => {
    const is = Schema.is(BranchSettings.relationship(repository));
    const at = relationships.findIndex((row) => !is(row));
    return at < 0 ? undefined : { path: ["relationships", at], issue: pattern.message };
  }, pattern),
);
export type Access = Omit<typeof Rows.Type, "relationships"> & {
  readonly relationships: readonly Row[];
};
/** A fault at one row. The file's reader finds its line. */
export interface Fault {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

const setting = (rows: typeof Rows) =>
  Setting.make("access", rows).pipe(
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription("The project's rooms, who may use them, and its programs' rights."),
  );
export const accessSetting = setting(Rows);

export const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
/** What a row can be wrong about beside the others in its own file. */
function faultOf({ rooms, roles }: typeof Rows.Type): Fault | undefined {
  const known = new Set(roles.map(({ id }) => "role:" + id));
  if (known.size !== roles.length) {
    const at = roles.findIndex(({ id }, i) => roles.findIndex((r) => r.id === id) !== i);
    return { path: ["roles", at], message: "Two roles share this id." };
  }
  const paths = new Set(["/public", ...rooms.map(({ path }) => path)]);
  for (const [at, room] of rooms.entries()) {
    const fault = (message: string, ...key: string[]) => ({ path: ["rooms", at, ...key], message });
    if (rooms.findIndex(({ id }) => id === room.id) !== at)
      return fault("Two rooms share this id.", "id");
    if (rooms.findIndex(({ path }) => path === room.path) !== at)
      return fault("Two rooms share this path.", "path");
    if (!paths.has(parentOf(room.path)))
      return fault("The room above this one is not in the file.", "path");
    const own = lists.filter((list) => room[list]);
    if (room.follows ? own.length > 0 : own.length < lists.length)
      return fault("A room gives read, write and use, or says follows = true.");
    for (const action of actions) {
      if (!room[action]) continue;
      if (room.follows)
        return fault("A room that follows its parent takes its parent's controls.", action);
      const { allow = [], deny = [] } = room[action];
      if ([...allow, ...deny].some((who) => who.startsWith("role:") && !known.has(who)))
        return fault("This role is not in the file.", action);
    }
    for (const list of own)
      if (room[list]!.some((who) => who.startsWith("role:") && !known.has(who)))
        return fault("This role is not in the file.", list);
  }
  return undefined;
}

/** The bytes of one settings file, read once. Every group of its rows reads this text. */
export interface Copy {
  readonly text: string;
  readonly digest: string;
}
export interface ApprovedFile extends Copy {
  readonly revision: CommitId;
}

/** The file, or nothing when there is none. No link, and no file that others may write. */
export const readCopy = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const unread = (cause: unknown) => refuse("file", "The settings file could not be read.", cause);
  const info = yield* fs
    .lstat(path)
    .pipe(
      Effect.catchTag("PlatformError", (cause) =>
        cause.reason._tag === "NotFound" ? Effect.undefined : Effect.fail(unread(cause)),
      ),
    );
  if (!info) return undefined;
  if (info.type !== "File" || (info.mode & 0o022) !== 0)
    return yield* refuse("file", "The settings file is a link, or others may write it.");
  const bytes = yield* fs.readFile(path).pipe(Effect.mapError(unread));
  const text = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    catch: unread,
  });
  return { text, digest: yield* (yield* Digest.Digest).digestHex(Digest.sha256, bytes) };
});
/** Each process that reads the file calls this first, with the same approval. */
export const approvedFile = Effect.fn("os.access.approved")(function* (
  path: string,
  { revision, digest }: Approval,
) {
  const copy = yield* readCopy(path);
  if (copy?.digest !== digest)
    return yield* refuse(
      "approval",
      `The settings file is not the one approved at commit ${revision}.`,
    );
  return { ...copy, revision } satisfies ApprovedFile;
});

/** Any group of the file's rows, from the approved bytes alone: no other file, flag or variable. */
export const settingsFrom = <
  App extends string,
  const R extends ReadonlyArray<typeof accessSetting | Setting.Any>,
>(
  { text }: Copy,
  group: SettingGroup.SettingGroup<App, R>,
) =>
  SettingGroup.layer(group, { version: "0.0.0", repo: "/" }).pipe(
    Layer.provide([
      FileSystem.layerNoop({ readFileString: () => Effect.succeed(text) }),
      Path.layer,
      ConfigProvider.layer(ConfigProvider.fromUnknown({})),
    ]),
  );
const rowsWith = (copy: Copy, rows: typeof Rows) => {
  const group = SettingGroup.make("kalfa", setting(rows));
  return group.pipe(Effect.provide(settingsFrom(copy, group)));
};
/** Fails at the fault's own line, as the reader fails on a bad value. */
export const refuseRow = (copy: Copy, { path, message }: Fault) =>
  rowsWith(copy, Rows.check(Schema.makeFilter(() => ({ path, issue: message }), { message }))).pipe(
    Effect.andThen(Effect.die(new Error("the fault was not found"))),
  );
export const readAccess = Effect.fnUntraced(function* (copy: Copy) {
  const { access } = yield* rowsWith(copy, Rows);
  const fault = faultOf(access);
  if (fault) return yield* refuseRow(copy, fault);
  const is = Schema.is(BranchSettings.relationship(access.repository));
  return { ...access, relationships: access.relationships.filter(is) } satisfies Access;
});
