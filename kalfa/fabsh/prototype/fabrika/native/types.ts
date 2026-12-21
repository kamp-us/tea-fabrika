import {
  declaration,
  implementation,
  type Checks,
  type Services,
} from "../../../../../.kalfa/packs/fabrika/ci.fab.ts";
import { Program } from "./program.ts";

// Compile these failures; never execute them.
function rejectedExamples() {
  // @ts-expect-error: the implementation must provide every declared input.
  Program.implement(declaration, ({ checks }: Services) => ({ check: checks.check }));
  // @ts-expect-error: the declared event carries a commit string, not a number.
  Program.implement(declaration, ({ checks }: Services) => ({
    check: checks.check,
    observe: () => ({ event: "passed", data: { commit: 42 } }),
  }));
  // @ts-expect-error: an unknown failure kind cannot escape the implementation.
  Program.implement(declaration, ({ checks }: Services) => ({
    observe: checks.observe,
    check: () => ({ error: { kind: "unknown", why: "untyped" } }),
  }));
  // @ts-expect-error: the invocation lacks its required service.
  implementation.start({});
  // @ts-expect-error: the typed check handler rejects a numeric commit.
  implementation.start({ checks: {} as Checks }).check({ commit: 42 }, "2");
}
void rejectedExamples;
