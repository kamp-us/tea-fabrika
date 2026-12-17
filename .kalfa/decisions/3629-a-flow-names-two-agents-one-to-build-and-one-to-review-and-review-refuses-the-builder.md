# A flow names two agents, one to build and one to review, and `review` refuses an agent that already builds in that room for that person

A run names two agents: `land --ticket 7 --builder @forge --reviewer @scout`. `review` refuses to start with an agent that
already builds in that room for that person. The owner's reason: any agent and any model can fill either seat. We also
chose this because it keeps 0096's reviewer an agent that wrote none of the code, and it leaves 0134 as it is. On
GitHub, one agent on both the commit and the review check reads as self-review.

## Considered Options

- One agent with a new session per step: not taken. It needs 0134 to become one session per step.

## Consequences

- Two agents to set up, and a longer line to start a flow.
- Two agents on the same model give a fresh context, but not a second opinion. Nothing stops that.
- land.fab's build and review lines change. They take `$builder` and `$reviewer`, and the reviewer's `stuck` ends the
  run:

  ```text
  build --ticket $ticket --by $builder as builder
  review --by $reviewer as reviewer
  @reviewer: stuck -> stopped!
  ```

- `land --ticket 7 --builder @scout --reviewer @scout` stops before any turn.
- Nothing here is built or run.

The full answer is in [What does an agent need to do one step of the run?](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536).
