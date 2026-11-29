import { type Plant, rejects } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers triggers.ts: the events, the ignored paths and the cancels. Each plant is
// given to every generated valid workflow alone (wiring.test-support.ts), so an unrelated error cannot mask it.

const TYPES = ["opened", "synchronize", "reopened", "ready_for_review"];

const IGNORED = [".kalfa/quests/*.md"];

const plants: Plant[] = [
  ...TYPES.map((type): Plant => [
    `pull requests skip ${type}`,
    (w) => void (w.on["pull_request"] = { types: TYPES.filter((t) => t !== type), "paths-ignore": IGNORED }),
  ]),
  ["no push trigger", (w) => void Reflect.deleteProperty(w.on, "push")],
  ["push on every branch", (w) => void (w.on["push"] = {})],
  ["no merge queue trigger", (w) => void Reflect.deleteProperty(w.on, "merge_group")],
  [
    "a pull request ignores more",
    (w) => void (w.on["pull_request"] = { types: TYPES, "paths-ignore": [...IGNORED, "next/**"] }),
  ],
  ["a pull request ignores nothing", (w) => void (w.on["pull_request"] = { types: TYPES })],
  ["a push ignores paths", (w) => void (w.on["push"] = { branches: ["main"], "paths-ignore": IGNORED })],
  [
    "pull requests on main only",
    (w) => void (w.on["pull_request"] = { types: TYPES, "paths-ignore": IGNORED, branches: ["main"] }),
  ],
  ["every run cancels the one before", (w) => void (w.concurrency["cancel-in-progress"] = "true")],
];

rejects(plants);
