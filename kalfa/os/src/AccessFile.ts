/** The reviewed rows that name a project's rooms, who may use them, its controls and its programs' rights. */
import { RepositoryPath } from "@kalfa/codehost";
import { Setting, SettingGroup } from "@kalfa/config";
import { CommitId } from "@kalfa/git/CommitId";
import { RoomId } from "@kalfa/kernel";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { Digest } from "effect/crypto";

import { BranchSettings, type Row } from "./BranchSettings.ts";
import { ProjectRefused } from "./Project.ts";
import { lines } from "./ProjectLines.ts";

const Sha256 = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, { message: "The SHA-256 is 64 lowercase hex digits." }),
);
/** The installer read this commit and vouches for the bytes with this SHA-256. */
export const Approval = Schema.Struct({ revision: CommitId, digest: Sha256 });
export type Approval = typeof Approval.Type;
/** An approval as a project saves it, with what it applied. */
export const Approved = Schema.Struct({
  ...Approval.fields,
  repository: RepositoryPath.RepositoryPath,
});
/** The text of an access file, with the approval that an installer gave for it. */
export interface ApprovedFile extends Approval {
  readonly text: string;
}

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
const right =
  "This row is not a program's right to push branches or to queue changes of the file's repository.";
const Rows = Schema.Struct({
  repository: RepositoryPath.RepositoryPath,
  roles: Schema.Array(Schema.Struct({ id: Word, members: Members })),
  controls: Schema.Struct({ pause: Rule, resume: Rule, stop: Rule, kill: Rule }),
  rooms: Schema.Array(Room),
  relationships: Schema.Array(Relationship),
});
export type Access = Omit<typeof Rows.Type, "relationships"> & {
  readonly relationships: readonly Row[];
};
/** A fault at one row. The file's reader finds its line. */
export interface Fault {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
/** What a row can be wrong about beside the others in its own file. */
function faultOf({ rooms, roles, relationships, repository }: typeof Rows.Type): Fault | undefined {
  const known = new Set(roles.map(({ id }) => "role:" + id));
  const twin = roles.findIndex(({ id }, at) => roles.findIndex((role) => role.id === id) !== at);
  if (twin >= 0) return { path: ["roles", twin, "id"], message: "Two roles share this id." };
  const paths = new Set(["/public", ...rooms.map(({ path }) => path)]);
  for (const [at, room] of rooms.entries()) {
    const fault = (message: string, ...key: string[]) => ({
      path: ["rooms", at, ...key],
      message: room.path + ": " + message,
    });
    if (rooms.findIndex(({ id }) => id === room.id) !== at)
      return fault("Two rooms share this id.", "id");
    if (rooms.findIndex(({ path }) => path === room.path) !== at)
      return fault("Two rooms share this path.", "path");
    if (!paths.has(parentOf(room.path)))
      return fault("The room above this one is not in the file.", "path");
    const own = lists.filter((list) => room[list]);
    if (room.follows ? own.length > 0 : own.length < lists.length)
      return fault("A room gives read, write and use, or says follows = true.");
    for (const list of own)
      if (room[list]!.some((who) => who.startsWith("role:") && !known.has(who)))
        return fault("This role is not in the file.", list);
    for (const action of actions) {
      if (!room[action]) continue;
      if (room.follows)
        return fault("A room that follows its parent takes its parent's controls.", action);
      const { allow = [], deny = [] } = room[action];
      if ([...allow, ...deny].some((who) => who.startsWith("role:") && !known.has(who)))
        return fault("This role is not in the file.", action);
      if (allow.some((who) => deny.includes(who)))
        return fault("One name is both allowed and denied.", action);
    }
  }
  const is = Schema.is(BranchSettings.relationship(repository));
  const at = relationships.findIndex((row) => !is(row));
  return at < 0 ? undefined : { path: ["relationships", at], message: right };
}

/** The rows of this text alone: no other file, flag or variable is read. */
const rowsWith = (text: string, rows: typeof Rows) => {
  const group = SettingGroup.make(
    "kalfa",
    Setting.make("access", rows).pipe(
      Setting.files(["repo"]),
      Setting.fileOnly,
      Setting.withDescription("The project's rooms, who may use them, and its programs' rights."),
    ),
  );
  return group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "0.0.0", repo: "/" }).pipe(
        Layer.provide([
          FileSystem.layerNoop({
            readFileString: (path) => Effect.succeed(path.startsWith("/.kalfa/") ? text : ""),
          }),
          Path.layer,
          ConfigProvider.layer(ConfigProvider.fromUnknown({})),
        ]),
      ),
    ),
  );
};
/** Fails at the fault's own line, as the reader fails on a bad value. */
export const refuseRow = (text: string, { path, message }: Fault) =>
  rowsWith(text, Rows.check(Schema.makeFilter(() => ({ path, issue: message }), { message }))).pipe(
    Effect.andThen(Effect.die(new Error("the fault was not found"))),
  );
/** The rows of an approved file. Other bytes, or a row that is wrong within the file, give none. */
export const readAccess = Effect.fn("os.access.read")(
  function* ({ text, digest: approved }: ApprovedFile) {
    const digest = yield* Digest.Digest;
    const found = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text));
    if (found !== approved) return yield* new ProjectRefused({ reason: lines.otherFile(found) });
    const { access } = yield* rowsWith(text, Rows);
    const fault = faultOf(access);
    if (fault) return yield* refuseRow(text, fault);
    const is = Schema.is(BranchSettings.relationship(access.repository));
    return { ...access, relationships: access.relationships.filter(is) } satisfies Access;
  },
  Effect.provide(Digest.layerWebCrypto),
);
