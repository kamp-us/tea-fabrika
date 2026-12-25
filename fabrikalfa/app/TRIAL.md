# One disposable trial of a chat

A second `kalfa`, for one person who tries a chat and then throws everything away. All agents share one container, and **one conversation is
open at a time**. The installed `kalfa` has none of this, and no setting turns it on there.

**Not for a real login.** This build has no sign-in, and a trial with a real account needs a yes that nobody has given yet
([4078](https://github.com/kamp-us/tea-fabrika/issues/4078)). In this folder:

```sh
node ../../kalfa/os/src/build-mini.ts dist/trial --entry src/trial.ts --config ../../.kalfa/etc/config.fab.ts --pack ../../.kalfa/packs/fabrika
```

Set up **a new project** with `dist/trial/kalfa`, as [the installed one](../../kalfa/os/README.md#run-the-agents), and let
`agents.harnesses` name Claude's own command alone. In a project whose agents ran before, each agent says that its files are gone.

- **Another agent waits.** Its post says `received`. Where the agents process runs, a line says who waits for whom.
- **It starts by itself**, about a minute after the last answer of the one before. That minute is for a cost that comes late. An agent that
  was quiet for longer makes room at once. Each agent goes on in its own conversation, also after a restart.
- **An answer has no time limit, and nothing cuts it for another agent.** To cut a long one, type `stop` where the agents process runs and
  start it again. That answer did not finish, and both conversations stay.
- While the container service is down nobody starts, since nobody sees the conversation before stop.

After it, type `stop`. The container, its volume and its network all have the name from the first line: delete the three with the container
tool, and then the project's folder. Do not open that folder with the installed `kalfa`: it finds none of these agents' files.
