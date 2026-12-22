import type { Effect } from "effect";

import { installedPackage } from "./build-external.ts";

// The package build defines these data at compile time. Keep the runtime call
// in TypeScript so the compiler checks it against the installed host contract.
declare const __KALFA_OS_INSTALLED__: {
  readonly versions: Effect.Success<typeof import("./Installed.ts").installed>;
  readonly proof: Parameters<typeof installedPackage>[1];
};

export const installed = installedPackage(
  import.meta.filename,
  __KALFA_OS_INSTALLED__.proof,
  __KALFA_OS_INSTALLED__.versions,
);
