import { expectTypeOf, it } from "@effect/vitest";

import type { openWith, ProjectHost } from "./node.ts";

it("A1 type: an installer that builds its own project host from a Ledger and `bind`, as one did before `publish` came, still fits", () => {
  // The shape of a caller already there: https://github.com/kamp-us/tea-fabrika/pull/4087
  const wrap = (host: ProjectHost): ProjectHost => ({
    bind: (...args) => host.bind(...args),
    ledger: { ...host.ledger },
  });
  expectTypeOf(wrap).toBeFunction();
  type Given = Parameters<Parameters<typeof openWith>[1]>[0];
  expectTypeOf<Given>().toExtend<ProjectHost>();
  expectTypeOf<Given>().toHaveProperty("publish");
});
