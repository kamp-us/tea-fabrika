// Build step. Explicit public program entry. No walk of files or handler modules.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { Duration, Schema } from "effect";

import type { ChangeRequestLive } from "./ChangeRequestLive.ts";
import { checkExports } from "./entry.ts";
import { Listener } from "./Listener.ts";
import { publish, describeOperation, duration } from "./publish.ts";
import { ReviewWatch } from "./ReviewWatch.ts";
import type { Checked } from "./verify.ts";

const folder = new URL("./fixtures/", import.meta.url);
mkdirSync(folder, { recursive: true });
function save(name: string, value: unknown) {
  writeFileSync(new URL(name + ".json", folder), JSON.stringify(value, null, 2) + "\n");
}
checkExports(readFileSync(new URL("./ChangeRequest.ts", import.meta.url), "utf8"));
const entry = await import("./ChangeRequest.ts");
save("changerequest", publish(entry satisfies Checked<typeof entry, typeof ChangeRequestLive>));
save("fixed", publish(await import("./Fixed.ts")));

// Fixtures for selected live processes. The caller supplies the changes role.
// Only the active public value is shared, never a listener implementation.
function selected(id: string, minRefreshInterval: Duration.Duration) {
  const saved = Schema.Struct(Listener.args).make({ minRefreshInterval });
  return {
    changes: {
      id,
      ...describeOperation(ReviewWatch),
      minRefreshInterval: duration(saved.minRefreshInterval),
    },
  };
}

save("ten-seconds", selected("github-0", Duration.seconds(10)));
save("one-minute", selected("github-1", Duration.minutes(1)));
save("five-minutes", selected("github-2", Duration.minutes(5)));
save("ten-minutes", selected("github-3", Duration.minutes(10)));
save("missing", {});
