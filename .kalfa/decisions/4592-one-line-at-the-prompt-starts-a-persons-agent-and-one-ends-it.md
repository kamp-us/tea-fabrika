# One line at the prompt starts a person's agent, and one ends it

A person needs to start their own agent from any room and to end it again, with the words fabsh already has. We decided that `summon agent --harness claude_code --model <model> --effort high as scout` carries the model and the effort, that it answers each time that the agent runs, and that `stop @scout` ends an agent only when the room has no job of that name. The first two are [the owner's answers](https://github.com/kamp-us/tea-fabrika/issues/4387#issuecomment-7969651577). The third is [the chief's rule](https://github.com/kamp-us/tea-fabrika/issues/4387#issuecomment-7974735450).

- **The settings are on the line.** An agent lives for weeks and is paid by the person who summons it, so that person picks both. For every other line that starts work it stays so that [it names no model](https://github.com/kamp-us/tea-fabrika/issues/3515).
- **It answers also the second time.** An agent starts in another room, so silence would look the same as nothing done. Every other `summon` of a name that is taken stays quiet.
- **A stop goes to the room first.** A job's name is free again once the job is over. So a late `stop @scout --yes` could end an agent for good that has the same name, in another room. A `--yes` ends an agent only as the answer to a question about that very agent. If the room ever had such a job, a plain `stop @scout` asks first. If it never had one, it ends the agent with no question. `kill` follows the same rules.

## Considered Options

- Settings kept in the project or in a person's profile: more to set up before the first agent, and the person who pays would not see what they pay for.
- Always ask before an agent ends: one more line each time, in rooms where nothing else has the name.
- Never look past the room: then an agent could be ended only from its own room.

## Consequences

- A project is asked about an agent only after the room said that it has no such job. The answer comes in two steps, and a lost connection between them reads as not known yet.
- The project keeps every job name a room ever had. In that room, a name that a job once had makes the prompt ask from then on.
