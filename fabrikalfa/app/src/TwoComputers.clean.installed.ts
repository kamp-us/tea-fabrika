// Removes what a run that did not pass left on both computers. A person starts it, with the run's name.
import { it } from "vitest";

import { cleanUp } from "./TwoComputers.run.test-support.ts";

it("the files of that run are gone", async () => {
  const told = await cleanUp();
  if (told) console.log(told);
});
