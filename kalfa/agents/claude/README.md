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

**An installed project does not start Claude in this image.** It starts it in [the reviewed chat image](./chat/README.md) alone. This
one is the base of that, and scripts that you name in `agents.harnesses` start in it.

The harness is `row()` from `@kalfa/agents/claude`. It starts `command`, a path in the image with the adapter's version in
it. So the image and the code change together.

An agent that anybody may write to runs in [another image](./chat/README.md), over this one, with no tool.

## When it is wrong

Each refusal has a sentence for the person who asked. **In an installed project that person does not get it yet.** They see only
`received`, and the reason is a line on the computer that runs `kalfa project serve agents`.
[Step 6 of 4422](https://github.com/kamp-us/tea-fabrika/issues/4422#issuecomment-7987439149) brings it to them.

- **It is not the reviewed chat image.** The sentence: "The agent did not start: its image is not the one for a chat, which
  keeps a login safe. Once this project's agents run in that image, it goes on by itself." The line on the computer says that
  the image in `agents.image` is not the reviewed one. A container of that session that still runs is stopped first,
  also where the image is not in the service or the session's volume is gone, and only through a container service that
  runs. Where nobody sees it stop, a line says that the older program may still run.
- **The image is not there, or has another digest.** The sentence: "The agent did not start: the approved agent image is
  not in the container service, which may run over another data folder. It tries again by itself." Build it again, or give the digest it has now.
- **The image has no adapter at that path**, as our own image alone. The turn is refused, and only the private log says that
  the harness failed.

## Update the adapter

Change the version in [`package.json`](./package.json) and run `npm install --package-lock-only --ignore-scripts` in this
folder. Then change the paths in the [`Containerfile`](./Containerfile), `command` in
[`claude.ts`](../src/claude.ts), [the chat's image](./chat/README.md), and this page. The laws C5 and I2 hold them together, and name the version too.

Then change both rows in [the project's README](../../os/README.md#run-the-agents). A law of the installed `kalfa` holds the command there. No law reads the version in the image's name there, so check that one yourself.
