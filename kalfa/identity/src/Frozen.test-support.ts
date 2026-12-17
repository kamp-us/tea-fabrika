// What A5 shares about frozen values: each value a project holds that untyped code could change, and whether a change from untyped code throws.
import { Option } from "effect";

import type { Project } from "./Project.ts";

/**
 * Each value a project holds that untyped code could change: the five lists, every key, each key's origin and state, every human, its joins and each join,
 * every invite, what it brings, its state and the sheet its state names, every agent, its key and the key that signed its `left`, and every link and its
 * account. A key or a `left` that is none is Effect's one shared value, not the project's, so it is listed only when some.
 */
export const holdings = (project: Project): ReadonlyArray<readonly [string, object]> => [
  ["keys", project.keys],
  ["humans", project.humans],
  ["invites", project.invites],
  ["agents", project.agents],
  ["links", project.links],
  ...project.links.flatMap((link, index) => [
    [`link ${index}`, link] as const,
    [`link ${index} account`, link.account] as const,
  ]),
  ...project.humans.flatMap((human, index) => [
    [`human ${index} joins`, human.joins] as const,
    ...human.joins.map((join, at) => [`human ${index} join ${at}`, join] as const),
  ]),
  ...project.invites.flatMap((invite, index) => [
    [`invite ${index}`, invite] as const,
    [`invite ${index} brings`, invite.brings] as const,
    [`invite ${index} state`, invite.state] as const,
    ...(invite.state._tag === "open"
      ? []
      : [[`invite ${index} sheet`, invite.state.sheet] as const]),
  ]),
  ...project.agents.flatMap((agent, index) => [
    [`agent ${index}`, agent] as const,
    ...(Option.isSome(agent.key) ? [[`agent ${index} key`, agent.key] as const] : []),
    ...(agent._tag === "summoned" && Option.isSome(agent.leftBy)
      ? [[`agent ${index} left by`, agent.leftBy] as const]
      : []),
  ]),
  ...project.humans.map((human, index) => [`human ${index}`, human] as const),
  ...project.keys.flatMap((key, index) => [
    [`key ${index}`, key] as const,
    [`key ${index} origin`, key.origin] as const,
    [`key ${index} state`, key.state] as const,
  ]),
];

/** Whether a change made by untyped code throws, which it does in a module (strict mode) on a frozen value. */
export const throws = (change: () => void): boolean => {
  try {
    change();

    return false;
  } catch {
    return true;
  }
};
