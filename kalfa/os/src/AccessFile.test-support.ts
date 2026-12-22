// Ticket 4190: drawn access files, their TOML with the line of every row, and a small model of who may do what. The model
// reads the drawn rows alone. It never calls the product's reader, planner or permission model.
import { createHash } from "node:crypto";

import { RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Schema } from "effect";

export const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 30 }) } };
export const repository = RepositoryPath.RepositoryPath.make("acme/shop");
export const lists = ["read", "write", "use"] as const;
export const actions = ["pause", "resume", "stop", "kill"] as const;
type Action = (typeof actions)[number];

/** Who a drawn row names. `ghost` never joined the project. */
const Who = Schema.Literals(["b", "ghost", "helper", "r0", "r1"]);
type Who = typeof Who.Type;
const Rule = Schema.Literals(["allow", "deny"]);
const few = Schema.Array(Who).check(Schema.isMaxLength(3));
const Override = Schema.Struct({
  everyone: Schema.Literals(["allow", "deny", "none"]),
  allow: few,
  deny: few,
});
const Drawn = Schema.Struct({
  under: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
  follows: Schema.Boolean,
  read: few,
  write: few,
  use: few,
  /** Which control the room overrides. */
  on: Schema.Literals(["none", ...actions]),
  rule: Override,
});
const Member = Schema.Literals(["b", "ghost", "helper"]);
const Members = Schema.Array(Member).check(Schema.isMaxLength(2));
export const World = Schema.Struct({
  roles: Schema.Tuple([Members, Members]),
  controls: Schema.Struct({ pause: Rule, resume: Rule, stop: Rule, kill: Rule }),
  rooms: Schema.Array(Drawn).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
});
export const worlds = Arbitrary.schema(World);

export interface Room {
  readonly id: string;
  readonly name: string;
  /** The index of the room above it, or none for `/public`. */
  readonly parent: number | undefined;
  readonly lists?: Readonly<Record<(typeof lists)[number], readonly Who[]>>;
  readonly rules: Partial<Record<Action, typeof Override.Type>>;
}
export interface Plan {
  readonly roles: readonly (readonly (typeof Member.Type)[])[];
  readonly controls: Readonly<Record<Action, typeof Rule.Type>>;
  readonly rooms: readonly Room[];
}
export const planOf = ({ roles, controls, rooms }: typeof World.Type): Plan => ({
  roles,
  controls,
  rooms: rooms.map(({ under, follows, read, write, use, on, rule }, i) => ({
    id: "r-" + i,
    name: "room" + i,
    parent: under % (i + 1) === 0 ? undefined : (under % (i + 1)) - 1,
    ...(follows ? {} : { lists: { read, write, use } }),
    // One name in both lists is a fault of its own.
    rules:
      follows || on === "none"
        ? {}
        : { [on]: { ...rule, deny: rule.deny.filter((who) => !rule.allow.includes(who)) } },
  })),
});
export const pathOf = ({ rooms }: Plan, at: number): string => {
  const { parent, name } = rooms[at]!;
  return (parent === undefined ? "/public" : pathOf({ rooms } as Plan, parent)) + "/" + name;
};

/** One file as rows of text, so that a law can break one of them and say where. */
export interface Row {
  readonly key: string;
  readonly text: string;
}
const subject = (who: Who, helper: string) =>
  who === "helper" ? "agent:" + helper : who.startsWith("r") ? "role:" + who : "human:" + who;
export const rowsOf = (plan: Plan, people: { readonly b: string; readonly helper: string }) => {
  const name = (who: Who) =>
    JSON.stringify(who === "b" ? "human:" + people.b : subject(who, people.helper));
  const all = (whos: readonly Who[]) => "[" + whos.map(name).join(", ") + "]";
  const rows: Row[] = [
    { key: "access", text: "[access]" },
    { key: "repository", text: `repository = "${repository}"` },
    { key: "relationships", text: "relationships = []" },
    { key: "controls", text: "[access.controls]" },
    ...actions.map((action) => ({
      key: "controls." + action,
      text: `${action} = "${plan.controls[action]}"`,
    })),
  ];
  for (const [i, members] of plan.roles.entries())
    rows.push(
      { key: "role" + i, text: "[[access.roles]]" },
      { key: `role${i}.id`, text: `id = "r${i}"` },
      { key: `role${i}.members`, text: "members = " + all(members) },
    );
  for (const [i, room] of plan.rooms.entries()) {
    const key = (part: string) => `room${i}.${part}`;
    rows.push(
      { key: "room" + i, text: "[[access.rooms]]" },
      { key: key("id"), text: `id = "${room.id}"` },
      { key: key("path"), text: `path = "${pathOf(plan, i)}"` },
    );
    if (!room.lists) rows.push({ key: key("follows"), text: "follows = true" });
    else
      for (const list of lists)
        rows.push({ key: key(list), text: `${list} = ${all(room.lists[list])}` });
    for (const action of actions) {
      const rule = room.rules[action];
      if (!rule) continue;
      const everyone = rule.everyone === "none" ? "" : `everyone = "${rule.everyone}", `;
      const text = `${action} = { ${everyone}allow = ${all(rule.allow)}, deny = ${all(rule.deny)} }`;
      rows.push({ key: key(action), text });
    }
  }
  return rows;
};
export const textOf = (rows: readonly Row[]) => rows.map(({ text }) => text).join("\n") + "\n";
export const lineOf = (rows: readonly Row[], key: string) =>
  rows.findIndex((row) => row.key === key) + 1;
/** Replaces one row, or takes it out. */
export const edit = (rows: readonly Row[], key: string, text?: string): readonly Row[] => {
  if (!rows.some((row) => row.key === key)) throw new Error("no row " + key);
  return rows.flatMap((row) =>
    row.key !== key ? [row] : text === undefined ? [] : [{ key, text }],
  );
};

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const commitOf = (n: number) => CommitId.make(n.toString(16).padStart(40, "0"));
export const approve = (text: string, n = 1) => ({
  text,
  revision: commitOf(n),
  digest: sha256(text),
});

/** Whether a drawn row names this person or agent, by itself or through a role. */
const named = ({ roles }: Plan, whos: readonly Who[], who: "b" | "helper") =>
  whos.includes(who) ||
  roles.some((members, i) => whos.includes(i === 0 ? "r0" : "r1") && members.includes(who));
/** The nearest room with lists of its own, or none when that is `/public`. */
const governing = (plan: Plan, at: number): Room | undefined => {
  const room = plan.rooms[at]!;
  if (room.lists) return room;
  return room.parent === undefined ? undefined : governing(plan, room.parent);
};
/** `a` is the project's own person, `b` a member, and `helper` is b's agent. */
export type Caller = "a" | "b" | "helper";
export const may = (plan: Plan, who: Caller, at: number, list: (typeof lists)[number]): boolean => {
  const room = governing(plan, at);
  if (!room || who === "a") return true;
  const whos = room.lists![list];
  return named(plan, whos, "b") && (who === "b" || named(plan, whos, "helper"));
};
/** Discord's order: the project, everyone, the roles together with an allow winning, then the one named. */
const ruled = (plan: Plan, who: Caller, at: number, action: Action): boolean => {
  const project = plan.controls[action] === "allow";
  const rule = governing(plan, at)?.rules[action];
  if (!rule) return project;
  let allowed = rule.everyone === "none" ? project : rule.everyone === "allow";
  if (who === "a") return allowed;
  if (rule.allow.includes(who)) return true;
  if (rule.deny.includes(who)) return false;
  const through = (whos: readonly Who[]) =>
    plan.roles.some((members, i) => whos.includes(i === 0 ? "r0" : "r1") && members.includes(who));
  if (through(rule.deny)) allowed = false;
  return allowed || through(rule.allow);
};
/** Nobody controls a job in a room that they may not read. */
export const mayControl = (plan: Plan, who: Caller, at: number, action: Action): boolean =>
  may(plan, who, at, "read") &&
  may(plan, who, at, "use") &&
  ruled(plan, who, at, action) &&
  (who !== "helper" || (may(plan, "b", at, "use") && ruled(plan, "b", at, action)));
