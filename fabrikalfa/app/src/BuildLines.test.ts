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
    say: `lint has not started. The image in ci.local.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it. ${again}`,
  });
  expect(noteLine(id, Note.cases.ResultLost.make({ job: lint }))).toEqual({
    state: "unknown",
    say: "The result of lint is lost: its container stopped before the result was read. It is not run again. To get a result, close this check and ask for it again. To close it, run: kalfa project cancel build build:7f3a",
  });
  expect(notStarted("service")).toEqual({
    state: "waiting",
    say: "lint has not started. The container service on this computer is not running. Kalfa keeps trying to start it.",
  });
  expect(noteLine(id, Note.cases.NoAnswer.make({ job: lint, reason: "service" }))).toEqual({
    state: "waiting",
    say: "lint was started, and its container has not answered for a while. The container service on this computer is not running. Kalfa keeps trying to start it.",
  });
  expect(noteLine(id, Note.cases.NoAnswer.make({ job: lint, reason: "image" }))).toEqual({
    state: "waiting",
    say: "lint was started, but its container and its image cannot be found. Do not build the image yet: that would lose the result. The container service may be running from another data folder. Check that first, as the README says. Kalfa keeps asking by itself.",
  });
  expect(noteLine(id, Note.cases.NoCommand.make({ job: lint }))).toEqual({
    state: "waiting",
    say: "The settings name no command for lint, so nothing more of this build starts. Add one to ci.local.commands, run kalfa project configure, and start the build host again. To give this build up instead, run: kalfa project cancel build build:7f3a",
  });
  expect(noteLine(id, Note.cases.Killed.make({ job: lint, signal: "SIGKILL" }))).toEqual({
    state: "unknown",
    say: "lint was ended by SIGKILL, and nobody asked for that. It may have used too much memory. This is no result. It is not run again. To get a result, close this check and ask for it again. To close it, run: kalfa project cancel build build:7f3a",
  });
});

// Plants: one sentence for two troubles; the code's own word for a trouble; no word on what comes next.
it.prop(
  "each trouble has a sentence of its own, that names the job and says what happens next, with no word of the code",
  { note: Note, build: Build.BuildId },
  ({ note, build }) => {
    const { state, say } = noteLine(build, note);
    expect(say).toContain(note.job);
    expect(state).toBe(["ResultLost", "Killed"].includes(note._tag) ? "unknown" : "waiting");
    // What does not go on by itself says what a person can do.
    if (note._tag !== "NotStarted" && note._tag !== "NoAnswer") {
      expect(say.endsWith(" run: kalfa project cancel build " + build)).toBe(true);
      if (note._tag === "Killed") expect(say).toContain(note.signal);
      return;
    }
    // The one trouble with words of its own for a job that was started.
    if (note._tag === "NoAnswer" && note.reason === "image") {
      expect(say).toContain("Do not build the image yet");
      return;
    }
    expect(say).not.toContain("Do not build");
    if (note._tag === "NoAnswer") expect(say).not.toContain("Build it");
    const [first, last] = {
      NotStarted: [" has not started. ", again],
      NoAnswer: [" has not answered for a while. ", "It is asked again by itself."],
    }[note._tag] as [string, string];
    expect(say).toContain(first);
    // The one trouble whose own words say what goes on.
    const own = note.reason === "service";
    expect(say.endsWith(own ? "Kalfa keeps trying to start it." : last)).toBe(true);
    const middle = say.slice(
      say.indexOf(first, note.job.length) + first.length,
      own ? undefined : -last.length,
    );
    expect(middle).toMatch(/^[A-Z][^\n]+\. ?$/u);
    expect(middle).not.toMatch(/NotStarted|NoAnswer|undefined|unproven|rights:/u);
    for (const other of Trouble.literals)
      if (other !== note.reason) {
        const theirs = noteLine(
          build,
          Note.cases[note._tag].make({ job: note.job, reason: other }),
        );
        expect(theirs.say).not.toBe(say);
      }
  },
  { arbitrary: { runs: runsFor({ fast: 50, full: 500 }) } },
);
