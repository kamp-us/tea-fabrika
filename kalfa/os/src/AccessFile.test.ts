// Ticket 4190, F1 and the reading half of F5: a file is read whole or refused at the row that is wrong. The expected
// lines come from the drawn text, never from the reader.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import {
  approve,
  commitOf,
  depth,
  edit,
  lineOf,
  planOf,
  repository,
  type Row,
  rowsOf,
  textOf,
  worlds,
} from "./AccessFile.test-support.ts";
import { readAccess } from "./AccessFile.ts";

const people = { b: "b", helper: "helper" };
const read = (text: string) => Effect.result(readAccess(approve(text)));

/** Each class of bad row: the changed rows, the row that must be named, and a word the message needs. */
function faultsOf(rows: readonly Row[]) {
  const listed = rows.find(({ key }) => key.endsWith(".use"))?.key.slice(0, -4);
  const after = (key: string, ...more: Row[]) =>
    rows.flatMap((row) => (row.key === key ? [row, ...more] : [row]));
  const more = (...texts: [string, string][]) => [
    ...rows,
    ...texts.map(([key, text]) => ({ key, text })),
  ];
  const room = (id: string, path: string): [string, string][] => [
    ["x", "[[access.rooms]]"],
    ["x.id", `id = "${id}"`],
    ["x.path", `path = "${path}"`],
  ];
  const right = (subject: string, relation: string, object: string): [string, string][] => [
    ["y", "[[access.relationships]]"],
    ["y.subject", `subject = "${subject}"`],
    ["y.relation", `relation = "${relation}"`],
    ["y.object", `object = "${object}"`],
  ];
  const push = (...texts: [string, string][]) =>
    more(...texts).filter(({ key }) => key !== "relationships");
  const own = (list: string, value: string) => edit(rows, `${listed}.${list}`, value);
  const both = (rule: string): [string, string][] => [
    ...room("x", "/public/x"),
    ["x.read", "read = []"],
    ["x.write", "write = []"],
    ["x.use", "use = []"],
    ["x.kill", "kill = " + rule],
  ];
  const cases: Record<string, readonly [readonly Row[], string, RegExp]> = {
    "two rooms with one id": [
      more(...room("r-0", "/public/x"), ["x.f", "follows = true"]),
      "x.id",
      /share this id/u,
    ],
    "two rooms with one path": [
      more(...room("x", "/public/room0"), ["x.f", "follows = true"]),
      "x.path",
      /share this path/u,
    ],
    "two roles with one id": [
      more(["z", "[[access.roles]]"], ["z.id", 'id = "r0"'], ["z.m", "members = []"]),
      "z.id",
      /share this id/u,
    ],
    "a room above that is not there": [
      more(...room("x", "/public/none/x"), ["x.f", "follows = true"]),
      "x.path",
      /above/u,
    ],
    "a path outside /public": [
      more(...room("x", "/users/b/x"), ["x.f", "follows = true"]),
      "x.path",
      /under \/public/u,
    ],
    "a path that climbs": [
      more(...room("x", "/public/../bin"), ["x.f", "follows = true"]),
      "x.path",
      /under \/public/u,
    ],
    "no list and no follows": [more(...room("x", "/public/x")), "x", /follows = true/u],
    "a room without an id": [
      more(...room("x", "/public/x"), ["x.f", "follows = true"]).filter(
        ({ key }) => key !== "x.id",
      ),
      "x",
      /needs an id/u,
    ],
    "a room without a path": [
      more(...room("x", ""), ["x.f", "follows = true"]).filter(({ key }) => key !== "x.path"),
      "x",
      /room \d+: .*needs a path/u,
    ],
    "an id with a space": [
      more(...room("a b", "/public/x"), ["x.f", "follows = true"]),
      "x.id",
      /no space, slash, backslash or quote/u,
    ],
    "a room with an empty path": [
      more(...room("x", ""), ["x.f", "follows = true"]),
      "x.path",
      /room \d+: A room needs a path/u,
    ],
    "a key that every object has": [
      more(...room("x", "/public/x"), ["x.f", "constructor = true"]),
      "x.f",
      /no such key/u,
    ],
    "a room that is no table": [
      after("repository", { key: "x", text: "rooms = [3]" }).filter(
        ({ key }) => !key.startsWith("room"),
      ),
      "x",
      /room 1: A room is a table/u,
    ],
    "a wrong room in a file for a newer kalfa": [
      [
        { key: "v", text: 'kalfa-version = "9.0.0"' },
        ...more(...room("x", "/users/x"), ["x.f", "follows = true"]),
      ],
      "v",
      /9\.0\.0/u,
    ],
    "a missing list": [
      more(...room("x", "/public/x"), ["x.read", "read = []"], ["x.write", "write = []"]),
      "x",
      /follows = true/u,
    ],
    "a list beside follows": [
      more(...room("x", "/public/x"), ["x.f", "follows = true"], ["x.read", "read = []"]),
      "x",
      /follows = true/u,
    ],
    "follows = false": [
      more(...room("x", "/public/x"), ["x.f", "follows = false"]),
      "x.f",
      /follows is true, or the row is left out/u,
    ],
    "a misspelled follows": [
      more(...room("x", "/public/x"), ["x.f", "folows = true"]),
      "x.f",
      /no such key/u,
    ],
    "a control on a room that follows": [
      more(
        ...room("x", "/public/x"),
        ["x.f", "follows = true"],
        ["x.kill", 'kill = { everyone = "deny" }'],
      ),
      "x.kill",
      /parent's controls/u,
    ],
    "one name allowed and denied": [
      more(...both('{ allow = ["human:b"], deny = ["human:b"] }')),
      "x.kill",
      /both allowed and denied/u,
    ],
    "a control for a role that is not there": [
      more(...both('{ deny = ["role:none"] }')),
      "x.kill",
      /role is not in the file/u,
    ],
    "a misspelled everyone": [
      more(...both('{ everyon = "deny" }')),
      "x.kill",
      /everyone = "allow"/u,
    ],
    "a control with a rule nobody knows": [
      more(...both('{ everyone = "no" }')),
      "x.kill",
      /everyone = "allow" or "deny"/u,
    ],
    "a control with a name of no kind": [
      more(...both('{ allow = ["b"] }')),
      "x.kill",
      /human:<id>/u,
    ],
    "a misspelled table": [
      after("repository", { key: "x", text: "room = []" }),
      "x",
      /no other keys/u,
    ],
    "a misspelled control": [
      after("controls.kill", { key: "x", text: 'kil = "deny"' }),
      "x",
      /no other keys/u,
    ],
    "a program that is no path": [
      push(...right("program:changerequest", "pusher", `branches:${repository}/work/**`)),
      "y",
      /right/u,
    ],
    "another repository's branches": [
      push(...right("program:fabrika/changerequest", "pusher", "branches:other/shop/work/**")),
      "y",
      /right/u,
    ],
    "another repository's queue": [
      push(...right("program:fabrika/deliver", "queuer", "queue:other/shop")),
      "y",
      /right/u,
    ],
    "another repository's checks": [
      push(...right("program:fabrika/review", "checker", "checks:other/shop")),
      "y",
      /right/u,
    ],
    "a right nobody knows": [
      push(...right("program:fabrika/deliver", "owner", `queue:${repository}`)),
      "y",
      /right/u,
    ],
  };
  for (const key of ["repository", "relationships", "controls.kill"])
    cases["no " + key] = [
      edit(rows, key),
      key === "controls.kill" ? "controls" : "access",
      /every key/u,
    ];
  cases["no roles"] = [rows.filter(({ key }) => !key.startsWith("role")), "access", /every key/u];
  cases["no rooms"] = [rows.filter(({ key }) => !key.startsWith("room")), "access", /every key/u];
  if (listed) {
    cases["a misspelled use"] = [own("use", "uses = []"), listed + ".use", /no such key/u];
    cases["a role that is not there"] = [
      own("read", 'read = ["role:none"]'),
      listed + ".read",
      /role is not in the file/u,
    ];
    cases["a name with no kind"] = [
      own("write", 'write = ["b"]'),
      listed + ".write",
      /human:<id>/u,
    ];
  }
  return cases;
}

/** The path of the room whose rows hold this one, as the file writes it. */
function roomAt(rows: readonly Row[], key: string) {
  const from = rows.slice(0, rows.findIndex((row) => row.key === key) + 1);
  const start = from.findLastIndex(({ text }) => text.startsWith("["));
  if (rows[start]?.text !== "[[access.rooms]]") return undefined;
  const rest = rows.slice(start + 1);
  const end = rest.findIndex(({ text }) => text.startsWith("["));
  const row = rest.slice(0, end < 0 ? undefined : end).find(({ text }) => text.startsWith("path"));
  return row && /"(.*)"/u.exec(row.text)?.[1];
}

it.effect.prop(
  "F1 property: a drawn file reads whole, and each class of bad row is refused at its own line, by its room's path",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const plan = planOf({
        ...world,
        rooms: [...world.rooms.slice(0, 3), { ...world.rooms[0]!, follows: false }],
      });
      const rows = rowsOf(plan, people);
      const good = Result.getOrThrow(yield* read(textOf(rows)));
      expect(good.rooms.map(({ id }) => id)).toEqual(plan.rooms.map(({ id }) => id));
      expect(good.repository).toBe(repository);
      const cases = Object.entries(faultsOf(rows));
      expect(cases).toHaveLength(39);
      for (const [label, [changed, key, why]] of cases) {
        const answer = yield* read(textOf(changed));
        expect(Result.isFailure(answer), label).toBe(true);
        if (!Result.isFailure(answer)) continue;
        expect(answer.failure._tag, label).toBe("SettingsError");
        const text = "message" in answer.failure ? answer.failure.message : "";
        expect(text, label).toContain(`kalfa.toml, line ${lineOf(changed, key)}: `);
        expect(text, label).toMatch(why);
        const path = roomAt(changed, key);
        if (path) expect(text, label).toContain(` ${path}: `);
      }
    }),
  depth,
);

it.effect.prop(
  "F5 property: only the bytes with the approved digest are read, good or bad",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const file = approve(textOf(rowsOf(planOf(world), people)));
      for (const text of [
        file.text + " ",
        file.text.slice(1),
        "",
        file.text.replace("acme", "acmd"),
      ]) {
        const refused = yield* Effect.flip(readAccess({ ...file, text }));
        expect(refused._tag).toBe("ProjectRefused");
      }
      // The commit is the installer's word. Another one with the same bytes reads the same.
      const other = yield* readAccess({ ...file, revision: commitOf(2) });
      expect(other).toEqual(yield* readAccess(file));
    }),
  depth,
);
