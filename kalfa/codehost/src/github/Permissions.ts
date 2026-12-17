/**
 * GitHub's permissions and Code hosting's actions, each way: what an ask sends GitHub for its actions, and which actions GitHub's
 * answer really opens. Not exported by the package: GitHub's words stay inside the `/github` entry point.
 */
import type * as GitHub from "@kalfa/github";
import { Option, Predicate, Schema } from "effect";

import { Actions } from "../AccessGrant.ts";
import { ACTIONS, type Action } from "../internal/action.ts";

/** The permissions an action needs, by GitHub's names. */
type Name =
  | "contents"
  | "pull_requests"
  | "issues"
  | "checks"
  | "statuses"
  | "administration"
  | "variables";

/** A level an action needs. GitHub's `write` includes the `read` of the same name. */
type Level = "read" | "write";

/**
 * What each action needs of GitHub. Opening and closing a pull request are both `pull_requests: write`, and a ref rule and a host
 * setting are both `administration: write`: GitHub cannot open one of each pair without the other.
 */
const NEEDS: Readonly<Record<Action, ReadonlyArray<readonly [Name, Level]>>> = {
  read: [
    ["contents", "read"],
    ["pull_requests", "read"],
    ["issues", "read"],
    ["checks", "read"],
    ["statuses", "read"],
  ],
  // `contents: write` does not open `.github/workflows/`: GitHub asks `workflows: write` there, which no action names, so a commit
  // that changes a file there is refused (`HostRefused`).
  push: [["contents", "write"]],
  open: [["pull_requests", "write"]],
  close: [["pull_requests", "write"]],
  postCheck: [
    ["checks", "write"],
    ["statuses", "write"],
  ],
  comment: [["issues", "write"]],
  putRefRule: [["administration", "write"]],
  putHostSettings: [["administration", "write"]],
  putRepositoryVariable: [["variables", "write"]],
};

/** The names some action needs: every other permission in an answer opens something no action can say. */
const NAMED: ReadonlySet<string> = new Set(
  Object.values(NEEDS).flatMap((needs) => needs.map(([name]) => name)),
);

/** Each level GitHub writes, from the least: one opens what any lower one opens. */
const RANK = { read: 1, write: 2, admin: 3 } as const;

/** GitHub's answer, read whole: every permission and the level it was given. */
const Answered = Schema.Record(Schema.String, Schema.Literals(["read", "write", "admin"]));

/**
 * The permissions an ask sends: each action's needs, joined, the higher level winning.
 *
 * @category conversions
 */
export const needs = (actions: ReadonlyArray<Action>): typeof GitHub.Login.Permissions.Type => {
  const joined: Partial<Record<Name, Level>> = {};

  for (const action of actions) {
    for (const [name, level] of NEEDS[action]) {
      const held = joined[name];

      joined[name] = held === undefined || RANK[level] > RANK[held] ? level : held;
    }
  }

  return joined;
};

/**
 * The actions GitHub's answer really opens: each action whose every need is in the answer at its level or higher, in the order of
 * `ACTIONS`.
 *
 * **Details**
 *
 * `metadata: read`, which GitHub gives every token, opens none. None is given when the answer is not a record of GitHub's levels,
 * or holds any other permission no action names: it opens something these words cannot say, and dropping it would let it past the
 * wider check.
 *
 * @category conversions
 */
export const opened = (permissions: unknown): Option.Option<ReadonlyArray<Action>> =>
  Option.flatMap(Option.getSuccess(Schema.decodeUnknownResult(Answered)(permissions)), (given) =>
    Object.entries(given).every(
      ([name, level]) => NAMED.has(name) || (name === "metadata" && level === "read"),
    )
      ? Option.some(
          ACTIONS.filter((action) =>
            NEEDS[action].every(([name, level]) => {
              const held = given[name];

              return held !== undefined && RANK[held] >= RANK[level];
            }),
          ),
        )
      : Option.none(),
  );

/**
 * What GitHub gives for an ask: every action the ask's permissions cover, in the order of `ACTIONS`. It holds the ask, and makes no request.
 *
 * @category conversions
 */
export const gives = (asked: Actions): Actions =>
  // `needs` names only permissions some action needs, so `opened` always reads it: the ask is only a fallback no answer reaches.
  Schema.decodeSync(Actions)(Option.getOrElse(opened(needs(asked)), () => asked));

/** Reads the entire raw permission map so an extra key or level cannot be dropped. */
const exactWrite = (
  permissions: unknown,
  name: "contents" | "issues" | "pull_requests" | "variables",
  implicitMetadata: boolean,
): boolean => {
  if (!Predicate.isObject(permissions) || Array.isArray(permissions)) {
    return false;
  }

  if (!Object.hasOwn(permissions, name) || permissions[name] !== "write") {
    return false;
  }

  const keys = Object.keys(permissions);
  return (
    (implicitMetadata && keys.length === 1) ||
    (keys.length === 2 &&
      Object.hasOwn(permissions, "metadata") &&
      permissions["metadata"] === "read")
  );
};

export const exactVariables = (permissions: unknown): boolean =>
  exactWrite(permissions, "variables", false);

export const exactIssues = (permissions: unknown): boolean =>
  exactWrite(permissions, "issues", true);

export const exactPulls = (permissions: unknown): boolean =>
  exactWrite(permissions, "pull_requests", true);

export const exactContents = (permissions: unknown): boolean =>
  exactWrite(permissions, "contents", true);

export const hasVariables = (permissions: unknown): boolean =>
  Predicate.isObject(permissions) && Object.hasOwn(permissions, "variables");
