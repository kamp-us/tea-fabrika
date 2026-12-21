import {
  declaration,
  implementation,
  type Check,
  type Checks,
  type Services,
} from "../../../../../.kalfa/packs/fabrika/ci.fab.ts";
import { bind, describe, type Event, type Failure } from "./program.ts";
import { Commit } from "./work-schemas.ts";

// The host can supply another backend with the same operations.
const receipts = new Map<string, Check>();
const commits = new Map<string, Event<typeof declaration, "passed">>();
let builds = 0;
const checks: Checks = {
  observe: ({ commit }) => commits.get(commit) ?? { event: "unchecked", data: { commit } },
  check: ({ commit }, id): Check | Failure => {
    const saved = receipts.get(id);
    if (saved) {
      if (saved.event !== "passed" || saved.data.commit !== commit) {
        return { error: { kind: "refused", why: "different request under saved id" } };
      }
      return saved;
    }
    builds++;
    const result = { event: "passed", data: { commit } } as const;
    receipts.set(id, result);
    commits.set(commit, result);
    return result;
  },
};

const service = { checks };
const c1 = Commit.make("c1");
const c2 = Commit.make("c2");
const start = bind(declaration, implementation);
const handlers = start(service);
function assert(condition: boolean) {
  if (!condition) throw new Error("native CI rehearsal failed");
}
assert(
  JSON.stringify(handlers.observe({ commit: c1 }, "1")) ===
    '{"event":"unchecked","data":{"commit":"c1"}}',
);
assert(builds === 0);
const first = handlers.check({ commit: c1 }, "2");
const recovered = start(service);
assert(recovered.check({ commit: c1 }, "2") === first);
assert(recovered.observe({ commit: c1 }, "3") === first);
assert("error" in recovered.check({ commit: c2 }, "2"));
assert(builds === 1);
recovered.check({ commit: c1 }, "4");
assert(builds === 2);
function refuses(run: () => unknown) {
  try {
    run();
  } catch {
    return true;
  }
  return false;
}
assert(refuses(() => bind(declaration, undefined)));
assert(refuses(() => bind({ ...declaration }, implementation)));
assert(refuses(() => start({} as Services)));
assert(
  refuses(() =>
    handlers.check({ commit: "not-a-commit" } as unknown as { commit: typeof c1 }, "5"),
  ),
);
assert(
  JSON.stringify(describe(declaration).events) ===
    JSON.stringify({
      unchecked: { commit: "commit" },
      passed: { commit: "commit" },
      failed: { why: "text" },
      canceled: { account: "account" },
    }),
);
const broken = { ...implementation, start: () => ({}) } as unknown as typeof implementation;
assert(refuses(() => bind(declaration, broken)(service)));
console.log("CI observation, recovery, fresh check and installation checks passed");
