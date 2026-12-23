// Ticket 4207: the words a person reads of a build that does not go on. The accepted ones are written out here, as the plan has them.
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import { Note, Trouble } from "@kalfa/ci/local";
import { runsFor } from "@kalfa/quality/vitest";

import { noteLine } from "./BuildLines.ts";

const id = Build.BuildId.make("build:7f3a");
const lint = Build.JobName.make("lint");
const again = "It is tried again by itself.";

it("the accepted lines are said word for word", () => {
  const notStarted = (reason: Trouble) =>
    noteLine(id, Note.cases.NotStarted.make({ job: lint, reason }));
  expect(notStarted("missing")).toEqual({
    state: "waiting",
    say: `lint has not started. The container tool did not start. Check that it is installed. ${again}`,
  });
  expect(notStarted("image")).toEqual({
    state: "waiting",
    say: `lint has not started. The image in ci.local.image is not on this computer, or it is another one. Build it as the README says. ${again}`,
  });
  expect(noteLine(id, Note.cases.ResultLost.make({ job: lint }))).toEqual({
    state: "unknown",
    say: "The result of lint is lost: its container stopped before the result was read. It is not run again. To close this check, run: kalfa project cancel build build:7f3a",
  });
});

// Plants: one sentence for two troubles; the code's own word for a trouble; no word on what comes next.
it.prop(
  "each trouble has a sentence of its own, that names the job and says what happens next, with no word of the code",
  { note: Note, build: Build.BuildId },
  ({ note, build }) => {
    const { state, say } = noteLine(build, note);
    expect(say).toContain(note.job);
    if (note._tag === "ResultLost") {
      expect(state).toBe("unknown");
      expect(say.endsWith(" run: kalfa project cancel build " + build)).toBe(true);
      return;
    }
    expect(state).toBe("waiting");
    expect(say.startsWith(note.job + " has not started. ")).toBe(true);
    expect(say.endsWith(again)).toBe(true);
    const middle = say.slice((note.job + " has not started. ").length, -again.length);
    expect(middle).toMatch(/^[A-Z][^\n]+\. $/u);
    expect(middle).not.toMatch(/NotStarted|ResultLost|undefined|unproven|rights:/u);
    for (const other of Trouble.literals)
      if (other !== note.reason) {
        const theirs = noteLine(
          build,
          Note.cases.NotStarted.make({ job: note.job, reason: other }),
        );
        expect(theirs.say).not.toBe(say);
      }
  },
  { arbitrary: { runs: runsFor({ fast: 50, full: 500 }) } },
);
