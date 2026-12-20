# Can a first change teach a real job?

This is a throwaway trial for [the first day](https://github.com/kamp-us/tea-fabrika/issues/3779). Read the [prior art](../../../../.kalfa/research/onboarding-by-doing.md).

Open [onboarding.html](./onboarding.html) in a browser from disk. It runs offline. Reload to start again. Click **Try a practice change** and **Edit the title**. Replace the selection with `login` and press Enter. Try `# @t7 release`. The question is still waiting. Use Tab and Enter to release the sample. Try the next job. Now it wants notes.

- The [project lesson](./project/.kalfa/etc/onboarding.fab) sits beside [the project's start file](./project/.kalfa/etc/start.fab). Starting a project starts no lesson. The [other owner's file](./second/.kalfa/etc/onboarding.fab) asks for a reviewer with the same programs. The two files also stand in for two versions of one lesson in the restart trial.
- The page contains the [reader](./reader.mjs), [cursor query](./draft.mjs), [completion](./complete.mjs) and [sample programs](./flow.mjs). The first three came from the [parser trial](https://github.com/kamp-us/tea-fabrika/tree/9227e84e7/kalfa/fabsh/prototype/parser). The reader now also offers arguments on a direct input. Typing Tab, space, Tab discovers `@t7 write --title`.
- The page reads the sample scripts, follows their edges and checks the actual answer text. The lesson runner accepts a deliberately small list of shapes. It has no live operations. The tutor reuses the first exercise from a bundled copy. The owner and learner buttons are trial controls.
- Each browser restart button round-trips in-memory data. Run the [separate journal trial](../../../program/prototype/onboarding/README.md) for real exits and restarts.

## A counterexample

In **Wrong change**, the sample program reports a release of 7 after writing 8. A separate read finds 7 unchanged. The initial trial refuses completion, but leaves the old question open. An old delivery could answer it after recovery. The next trial should consume the first answer and open a fresh question for a deliberate retry.

## Limits

The browser simulates computers, sign-in, permissions, project updates, guide replies, charges and the next job. No real agent, live project, writer or third party is connected. The sample is neither a general interpreter nor evidence that the future production runner confines arbitrary programs. No newcomer took part in these trials.
