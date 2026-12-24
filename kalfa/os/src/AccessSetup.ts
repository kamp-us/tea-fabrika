/** Makes a project's rooms and rights what its approved file says, in one transaction before anything starts. */
import { type AgentId, HumanId, type Project, type ProjectId, type Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import type { Access as Action, Directory } from "@kalfa/kernel";
import { EntryId, type Ledger, type NewEntry, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Clock, Effect, Equal, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { type ControlRules, current } from "./Access.ts";
import {
  type Access,
  actions,
  type Approval,
  Approved,
  type ApprovedFile,
  type Fault,
  lists,
  parentOf,
  readAccess,
  refuseRow,
} from "./AccessFile.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { OpenFailed } from "./OpenFailed.ts";
import { ProjectRefused } from "./Project.ts";
import { lines } from "./ProjectLines.ts";
import {
  accessStream,
  changes,
  layout,
  rows,
  strict,
  take,
  TreeChange,
  stream as treeStream,
  unavailable,
} from "./TreeLedger.ts";
import { identityOf } from "./Writers.ts";

type Added = typeof TreeChange.cases.added.Type;
type State = ReturnType<typeof layout>;
type List = (typeof lists)[number];
/** Who may do one thing in a room: everyone in the project, or these names. */
type People = "everyone" | readonly string[];
/** One room as it was saved. */
interface RoomAccess extends Readonly<Record<List, People>> {
  readonly path: string;
}
/** An agent that a list names without its person, so it can do nothing there. */
interface Idle {
  readonly path: string;
  readonly list: List;
  readonly agent: string;
  readonly person: string;
}

/** What one approved file gave a project. Only `applyAccess` makes one, and only a project host reads its rights. */
class Applied {
  /** Only this class has it, so no object of the same shape passes for one. */
  protected readonly made = true;
  readonly project: ProjectId;
  readonly revision: Approval["revision"];
  readonly digest: Approval["digest"];
  readonly repository: Access["repository"];
  readonly relationships: Access["relationships"];
  readonly policy: ControlAuthority["policy"];
  /** The rooms that were made or changed, as they are saved now. */
  readonly changed: readonly RoomAccess[];
  /** The people and agents in the file that have not joined. */
  readonly waiting: readonly string[];
  readonly idle: readonly Idle[];
  /** The programs whose name still holds an older version. */
  readonly outdated: readonly string[];
  /** How many rooms of people's own the setup left alone. */
  readonly others: number;
  constructor(
    project: ProjectId,
    { revision, digest }: Approval,
    { repository, relationships, rooms, controls }: Access,
    saved: Pick<Applied, "changed" | "waiting" | "idle" | "outdated" | "others">,
  ) {
    this.project = project;
    this.revision = revision;
    this.digest = digest;
    this.repository = repository;
    this.relationships = structuredClone(relationships);
    this.changed = saved.changed;
    this.waiting = saved.waiting;
    this.idle = saved.idle;
    this.outdated = saved.outdated;
    this.others = saved.others;
    const overrides = new Map(rooms.map((room) => [room.id, room]));
    const rules = (room: string, action: (typeof actions)[number]): ControlRules => {
      const { everyone, allow = [], deny = [] } = overrides.get(room)?.[action] ?? {};
      const named = (roles: boolean) =>
        new Map(
          [
            ...deny.map((who) => [who, "deny"] as const),
            ...allow.map((who) => [who, "allow"] as const),
          ]
            .filter(([who]) => who.startsWith("role:") === roles)
            .map(([who, rule]) => [subjectOf(who), rule]),
        );
      return {
        project: controls[action],
        ...(everyone ? { everyone } : {}),
        roles: named(true),
        individuals: named(false),
      };
    };
    this.policy = rules;
    Object.freeze(this);
  }
}
export type { Applied };
export const isApplied = (value: unknown) => value instanceof Applied;

/** Saved grants hold an agent's id as a reference takes it. */
const subjectOf = (who: string) =>
  who.startsWith("agent:") ? "agent:" + encodeURIComponent(who.slice(6)) : who;
const nameOf = (subject: string) =>
  subject.startsWith("agent:") ? "agent:" + decodeURIComponent(subject.slice(6)) : subject;

const relations = {
  read: { human: "reader", agent: "agentReader", role: "readRole" },
  write: { human: "writer", agent: "agentWriter", role: "writeRole" },
  use: { human: "user", agent: "agentUser", role: "useRole" },
} as const satisfies Record<Action, object>;
const relationOf = (list: List, who: string) =>
  who.startsWith("agent:")
    ? relations[list].agent
    : who.startsWith("role:")
      ? relations[list].role
      : relations[list].human;
const memberOf = (who: string) => (who.startsWith("agent:") ? "agentMember" : "member");
type Facts = ReadonlyMap<string, ReadonlySet<string>>;
/** The rows of one object that the file wants, by relation. */
const factsOf = (pairs: Iterable<readonly [string, string]>): Facts => {
  const facts = new Map<string, Set<string>>();
  for (const [relation, subject] of pairs)
    facts.set(relation, (facts.get(relation) ?? new Set()).add(subject));
  return facts;
};

/** The path of a room, by the names its folders have now. */
export const pathOf = (view: Directory, id: string): string =>
  view
    .route(id)
    .slice(1)
    .map((room, i, route) => {
      const parent = view.rooms.get(i === 0 ? "root" : route[i - 1]!);
      const found = [...(parent?.entries.values() ?? [])].find(
        (entry) => entry.kind === "room" && entry.id === room,
      );
      return "/" + (found?.name ?? room);
    })
    .join("");
const topOf = (view: Directory, id: string) => view.route(id)[1];
const saved = (state: State, object: string, relation: string) => [
  ...(state.grants.index.get(object)?.get(relation) ?? []),
];

/** Who may do what in each room under `/public`, by the saved rows, with each role's members in its place. */
function told(state: State, me: string) {
  const { view } = state;
  const rooms = new Map<string, RoomAccess>();
  const people = (id: string, list: List): People => {
    let room = id;
    while (view.rooms.get(room)?.detail.access === "inherited")
      room = view.rooms.get(room)!.parent!;
    if (room === "public") return "everyone";
    const { human, agent, role } = relations[list];
    const names = new Set(
      [human, agent].flatMap((relation) => saved(state, "room:" + room, relation)),
    );
    for (const linked of saved(state, "room:" + room, role))
      for (const relation of ["member", "agentMember"])
        for (const who of saved(state, linked, relation)) names.add(who);
    const others = [...names].filter((who) => who !== me).map(nameOf);
    const [agents, humans] = [true, false].map((is) =>
      others.filter((who) => who.startsWith("agent:") === is).toSorted(),
    );
    return [...(names.has(me) ? [me] : []), ...humans!, ...agents!];
  };
  for (const id of view.rooms.keys()) {
    if (id === "public" || topOf(view, id) !== "public") continue;
    rooms.set(id, {
      path: pathOf(view, id),
      read: people(id, "read"),
      write: people(id, "write"),
      use: people(id, "use"),
    });
  }
  return rooms;
}

const stop = (reason: string) => Result.fail(new ProjectRefused({ reason }));
const refuseAt = (message: string, ...path: Fault["path"]) =>
  Result.fail({ path, message } satisfies Fault);

/** Saves only what differs. A fault anywhere gives an answer that keeps none of it. */
function plan(
  state: State,
  access: Access,
  me: string,
  installed: readonly Added[],
  faulty: readonly string[],
  save: (stream: string, entry: NewEntry) => void,
) {
  const { view } = state;
  return Result.gen(function* () {
    const change = (body: typeof TreeChange.Type) =>
      Result.map(view.apply(body), () => save(treeStream, { type: "changed", body }));
    const fact = (
      type: Permissions.Change["type"],
      object: string,
      relation: string,
      subject: string,
    ) => save(Permissions.STREAM, { type, body: { object, relation, subject } });
    /** `owner` comes first for a role and last for a room, as the tree's rules want it. */
    const settle = (object: string, wanted: Facts, known: readonly string[]) => {
      for (const relation of known) {
        const have = new Set(saved(state, object, relation));
        const want = wanted.get(relation) ?? new Set();
        for (const subject of want)
          if (!have.has(subject)) fact("Write", object, relation, subject);
        for (const subject of have)
          if (!want.has(subject)) fact("Delete", object, relation, subject);
      }
    };
    const ownerOf = (object: string) => saved(state, object, "owner")[0];

    const subjectOfProgram = (path: string) => "program:" + path.replace(/^\/packs\//u, "");
    const programs = new Set(faulty.map(subjectOfProgram));
    const outdated: string[] = [];
    for (const added of installed) {
      const { parent, entry } = added;
      const path = pathOf(view, parent) + "/" + entry.name;
      if (entry.kind === "program") programs.add(subjectOfProgram(path));
      const old = view.rooms.get(parent)?.entries.get(entry.name);
      if (old?.kind === entry.kind && old.id === entry.id) continue;
      if (old?.kind === "program" && entry.kind === "program") outdated.push(path);
      else if (old || Result.isFailure(change(added))) return yield* stop(lines.noPlace(path));
    }
    for (const [at, { subject }] of access.relationships.entries())
      if (!programs.has(subject))
        return yield* refuseAt("This kalfa holds no such program.", "relationships", at, "subject");

    const roles = new Map(access.roles.map((role, at) => ["role:" + role.id, { ...role, at }]));
    const named = new Map(access.rooms.map((room) => ["room:" + room.id, room]));
    for (const id of view.rooms.keys())
      if (id !== "public" && topOf(view, id) === "public" && !named.has("room:" + id))
        return yield* stop(lines.leftOut(pathOf(view, id)));
    for (const [object, facts] of state.grants.index) {
      if (named.has(object) || roles.has(object) || ![...facts.values()].some((who) => who.size))
        continue;
      const room = object.startsWith("room:") ? object.slice(5) : undefined;
      const top = room === undefined ? undefined : topOf(view, room);
      if (top === "users" || top === "private") continue;
      // A role that the file no longer names keeps its owner and nothing else.
      if (object.startsWith("role:") && ownerOf(object) === me) settle(object, new Map(), members);
      else return yield* stop(lines.notNamed(room === undefined ? object : pathOf(view, room)));
    }
    for (const [object, { members: who, at }] of roles) {
      const owner = ownerOf(object);
      if (owner === undefined) fact("First", object, "owner", me);
      else if (owner !== me)
        return yield* refuseAt("This role belongs to another person.", "roles", at);
      settle(object, factsOf(who.map((name) => [memberOf(name), subjectOf(name)])), members);
    }

    const ids = new Map([
      ["/public", "public"],
      ...access.rooms.map((r) => [r.path, r.id] as const),
    ]);
    const all = access.rooms
      .map((room, at) => ({
        ...room,
        at,
        name: room.path.slice(parentOf(room.path).length + 1),
        parent: ids.get(parentOf(room.path))!,
      }))
      .toSorted((a, b) => a.path.split("/").length - b.path.split("/").length);
    const renames: (typeof all)[number][] = [];
    for (const room of all) {
      const { id, at, name, parent, follows, path } = room;
      const node = view.rooms.get(id);
      if (!node) continue;
      if (id === "public" || topOf(view, id) !== "public")
        return yield* refuseAt(`${path}: This id is taken. Choose another.`, "rooms", at, "id");
      const old = pathOf(view, id);
      const owner = ownerOf("room:" + id);
      if (owner !== undefined && owner !== me)
        return yield* refuseAt(`${old} belongs to another person.`, "rooms", at);
      if (node.parent !== parent)
        return yield* refuseAt(
          `${old} cannot move under another room. Only the last name of its path may change.`,
          "rooms",
          at,
          "path",
        );
      if (follows && node.detail.access === "own")
        return yield* refuseAt(
          `${old} has its own lists. It cannot follow its parent again.`,
          "rooms",
          at,
          "follows",
        );
      if (view.rooms.get(parent)?.entries.get(name)?.id !== id) renames.push(room);
    }
    const taken = ({ path, at }: (typeof all)[number]) =>
      refuseAt(`${path}: Another entry has this name.`, "rooms", at, "path");
    while (renames.length) {
      const free = renames.findIndex(
        ({ parent, name }) => !view.rooms.get(parent)?.entries.has(name),
      );
      const room = renames.splice(Math.max(free, 0), 1)[0]!;
      const { parent, id, name } = room;
      const { entries } = view.rooms.get(parent)!;
      if (free < 0) {
        // Rooms that trade names: one steps aside until its new name is free.
        if (!renames.some((other) => other.id === entries.get(name)?.id)) return yield* taken(room);
        let aside = "~" + name;
        while (entries.has(aside)) aside = "~" + aside;
        renames.push(room);
        change({ _tag: "renamed", parent, room: id, name: aside });
      } else if (Result.isFailure(change({ _tag: "renamed", parent, room: id, name })))
        return yield* taken(room);
    }
    for (const room of all) {
      const { id, name, parent, follows } = room;
      const mode = follows ? ("inherited" as const) : ("own" as const);
      const node = view.rooms.get(id);
      if (!node) {
        const entry = { kind: "room", id, name } as const;
        if (Result.isFailure(change({ _tag: "added", parent, entry, access: mode })))
          return yield* taken(room);
      } else if (node.detail.access !== mode) change({ _tag: "restricted", room: id });
      if (follows) continue;
      const object = "room:" + id;
      settle(
        object,
        factsOf(
          lists.flatMap((list) =>
            [me, ...room[list]!].map((who) => [relationOf(list, who), subjectOf(who)] as const),
          ),
        ),
        lists.flatMap((list) => Object.values(relations[list])),
      );
      if (ownerOf(object) === undefined) fact("First", object, "owner", me);
    }
    return outdated;
  });
}
const members = ["member", "agentMember"];

type Reads = Pick<Transaction, "read" | "head">;
/** The approval that a project's saved rooms and rights come from. */
export const approvedIn = (tx: Reads) =>
  Result.flatMap(rows(tx, accessStream), (all) => {
    const last = all.at(-1);
    return last === undefined
      ? Result.succeed(undefined)
      : Result.mapError(Schema.decodeUnknownResult(Approved, strict)(last.body), unavailable);
  });
export const fold = (tx: Reads, project: ProjectId) =>
  Result.gen(function* () {
    const state = layout();
    for (const row of yield* changes(tx)) yield* state.advance(row, project);
    return state;
  });
const membersOf = (tx: Reads) =>
  Result.gen(function* () {
    let project: Project | undefined;
    for (const row of yield* rows(tx, Identity.STREAM)) project = yield* take(project, row);
    return project;
  });

/** Agents that a list names without the person they act for. Nobody can know that before both have joined. */
function idleIn(state: State, project: Project, me: string) {
  const owners = new Map(
    project.humans.flatMap(({ id }) =>
      project.agentsFor(id).map((agent) => [agent.id, "human:" + id] as const),
    ),
  );
  const found: Idle[] = [];
  for (const { path, ...room } of told(state, me).values())
    for (const list of lists) {
      const who = room[list];
      if (who === "everyone") continue;
      for (const agent of who) {
        const person = owners.get(agent.slice(6) as AgentId);
        if (agent.startsWith("agent:") && person && !who.includes(person))
          found.push({ path, list, agent, person });
      }
    }
  return found;
}

const isRename = Schema.is(TreeChange.cases.renamed);
/** Writes the tree and its rights in the name of the project's own command key. */
export const saver = Effect.fnUntraced(function* (project: ProjectId, sender: Sender) {
  const fill = yield* identityOf([sender]);
  const sentAt = yield* Clock.currentTimeMillis;
  return (tx: Transaction) => (stream: string, entry: NewEntry) => {
    // An open prompt shows the path of a room under /users/ and learns of no rename. It has to follow one first (4728).
    if (stream === treeStream && isRename(entry.body)) {
      const { view } = Result.getOrThrow(fold(tx, project));
      if (topOf(view, entry.body.parent) === "users")
        throw new Error("A room under /users/ cannot be renamed.");
    }
    const metadata = { tree: { project, sentAt } };
    const identity = Option.getOrThrow(fill({ ...entry, metadata }));
    const id = EntryId.make(SecureRandom.uuidV4Unsafe());
    Result.getOrThrow(tx.append(stream, id, { ...entry, metadata: { ...metadata, identity } }));
  };
});

interface Given {
  readonly file: ApprovedFile;
  readonly project: ProjectId;
  /** The project's own command key. Everything is saved in its name. */
  readonly sender: Sender;
  /** The rooms and programs that this build's packs bring. */
  readonly installed: readonly Added[];
  /** The packs' scripts that a person has to correct, by path. The file may name them, and the project saves none of them. */
  readonly faulty?: readonly string[];
}
/**
 * Reads the approved file and the saved project, and saves what differs in one transaction, together with the approval.
 * A bad row is refused at its line, and then nothing is saved. The same file again saves nothing.
 */
export const applyAccess = Effect.fn("os.access.apply")(function* (
  ledger: Ledger["Service"],
  { file, project, sender, installed, faulty = [] }: Given,
) {
  const access = yield* readAccess(file);
  const { revision, digest, text } = file;
  const { repository } = access;
  const me = "human:" + sender.actsFor;
  const save = yield* saver(project, sender);
  const answer = yield* ledger
    .transaction((tx) =>
      Result.gen(function* () {
        const now = yield* membersOf(tx);
        if (now?.id !== project || !current(now, sender)) return yield* stop(lines.noKey);
        const last = yield* approvedIn(tx);
        if (last && last.repository !== repository)
          return yield* stop(lines.otherRepository(last.repository, repository));
        const state = yield* fold(tx, project);
        const before = told(state, me);
        const pending: Parameters<ReturnType<typeof save>>[] = [];
        // Nothing is saved before the whole file was judged.
        const outdated = yield* plan(state, access, me, installed, faulty, (...row) =>
          pending.push(row),
        );
        for (const row of pending) save(tx)(...row);
        if (last?.revision !== revision || last.digest !== digest)
          save(tx)(accessStream, { type: "approved", body: { revision, digest, repository } });
        const after = yield* fold(tx, project);
        const names = [
          ...access.roles.flatMap((role) => role.members),
          ...access.rooms.flatMap((room) => lists.flatMap((list) => room[list] ?? [])),
          ...access.rooms.flatMap((room) =>
            actions.flatMap((action) => [
              ...(room[action]?.allow ?? []),
              ...(room[action]?.deny ?? []),
            ]),
          ),
        ];
        const agents = new Set(
          now.humans.flatMap(({ id }) => now.agentsFor(id).map((agent) => "agent:" + agent.id)),
        );
        const joined = (who: string) =>
          who.startsWith("role:") ||
          agents.has(who) ||
          (who.startsWith("human:") && Option.isSome(now.human(HumanId.make(who.slice(6)))));
        return new Applied(project, file, access, {
          changed: [...told(after, me)].flatMap(([id, room]) =>
            Equal.equals(before.get(id), room) ? [] : [room],
          ),
          waiting: [...new Set(names)].filter((who) => !joined(who)),
          idle: idleIn(after, now, me),
          outdated,
          others: [...after.view.rooms.keys()].filter(
            (id) =>
              /^(?:users|private)$/u.test(topOf(after.view, id) ?? "") &&
              id !== topOf(after.view, id),
          ).length,
        });
      }),
    )
    .pipe(
      Effect.catchTag("AdmissionRefused", () => new ProjectRefused({ reason: lines.noKey })),
      Effect.catchIf(
        (error) => !Schema.is(ProjectRefused)(error),
        (cause) => new OpenFailed({ reason: "storage", cause: unavailable(cause).cause }),
      ),
    );
  if (Result.isSuccess(answer)) return answer.success;
  const { failure } = answer;
  if ("path" in failure) return yield* refuseRow(text, failure);
  if (failure._tag === "ProjectRefused") return yield* failure;
  return yield* new OpenFailed({ reason: "history", cause: failure.cause });
});
