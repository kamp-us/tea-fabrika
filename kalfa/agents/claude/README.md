# The image for Claude Code

A real Claude session runs in this image. The container package's own image has no Node and no Claude, so an agent that
is started in that one does not start.

**Not tried yet on Apple's tool.** Our tests make the same two builds through a stand-in over Docker, and that says nothing
about Apple's.

## Build it

On the Mac that runs the agents, from the root of the checkout. First our own image, then Claude over it:

```sh
container build --tag kalfa/agent-base:1 --file kalfa/container/Containerfile kalfa/container
container build --tag kalfa/claude:0.109.1 --build-arg BASE=kalfa/agent-base:1 --file kalfa/agents/claude/Containerfile kalfa/agents/claude
container image inspect kalfa/claude:0.109.1
```

The last command shows the digest. Whoever opens the sessions gets the name with it, `kalfa/claude:0.109.1@sha256:…`, as
`spec.image` of `Mac.make`. In an installed project that is the row `agents.image`, as
[its README](../../os/README.md#run-the-agents) says. **Each new build may have another digest**, so change that value after each build.

The harness is `row()` from `@kalfa/agents/claude`. It starts `command`, a path in the image with the adapter's version in
it. So the image and the code change together.

## When it is wrong

- **The image is not there, or has another digest.** A person reads: "The agent did not start: the approved agent image is
  not on this computer. It tries again by itself." Build it again, or give the digest it has now.
- **The image has no adapter at that path**, as our own image alone. The turn is refused, and only the private log says that
  the harness failed.
- **The harness is not signed in.** Under their post a person reads "@scout is not signed in, so it did not start. Nothing
  was paid.", and the agents process says that an agent is not signed in to Claude. Nothing installed signs it in yet. A
  prompt of an earlier build, and every prompt once `kalfa project serve` started again, reads that the agent could not
  start.

## Update the adapter

Change the version in [`package.json`](./package.json) and run `npm install --package-lock-only --ignore-scripts` in this
folder. Then change the paths in the [`Containerfile`](./Containerfile), `command` in
[`claude.ts`](../src/claude.ts), and this page. The laws C5 and I2 hold them together, and name the version too.

Then change both rows in [the project's README](../../os/README.md#run-the-agents). A law of the installed `kalfa` holds the command there. No law reads the version in the image's name there, so check that one yourself.
