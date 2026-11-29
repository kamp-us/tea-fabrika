import { mkdtempSync } from "node:fs";
import { join } from "node:path";

// Today's tooling: a fresh fabrika home for each test file, with mkdtemp's suffix included in the socket limit. The
// person's HOME and the XDG folders are the shared base's (@kalfa/quality/vitest), which runs first.
export const fabrikaHome = (env: NodeJS.ProcessEnv, temp: string): void => {
  const root = Buffer.byteLength(join(temp, "fh-XXXXXX", "host", "sock")) < 103 ? temp : "/tmp";
  env.FABRIKA_HOME = mkdtempSync(join(root, "fh-"));
};
