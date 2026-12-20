import { Duration } from "effect";

import { invoke, prompts, read } from "./calls.ts";

const declaration = read("changerequest");
for (const fixture of ["ten-seconds", "one-minute"]) {
  const live = read(fixture);
  console.log("\nShared listener", fixture);
  const results = await Promise.allSettled(
    prompts.map((line, index) => invoke(line, declaration, live, () => 41 + index)),
  );
  for (const [index, outcome] of results.entries()) {
    console.log(prompts[index]);
    if (outcome.status === "rejected") {
      if (fixture !== "one-minute" || index !== 1 || !String(outcome.reason).includes("minimum"))
        throw outcome.reason;
      console.log("Stopped before work:", outcome.reason.message);
    } else {
      for (const mail of outcome.value)
        console.log(
          mail.listenerId,
          "watches PR",
          mail.pullRequest,
          "with maximum age",
          Duration.format(mail.maxAge),
        );
    }
  }
}
