# @kalfa/container

Run a program in an Apple container of its own, and only after a test shows that it cannot reach this computer over
the network or open a vsock channel to it. Words: [GLOSSARY.md](./GLOSSARY.md).

It is private. It imports no other kalfa package and needs Effect's `ChildProcessSpawner`, such as `NodeServices.layer`
gives. It was written for Apple's `container` 1.8.0 on macOS 26 or newer.

```ts
import * as Container from "@kalfa/container";
import { Duration, Effect } from "effect";

const program = Effect.gen(function* () {
  const containers = yield* Container.make(); // once for a process
  const spec = Container.Spec.make({
    name: "job-7",
    labels: { "example.job": "7" }, // what marks the container, the volume and the network as yours
    image: "example/agent:1@sha256:…", // built on this computer, never pulled
  });
  yield* containers.make(spec); // makes what is missing, starts nothing
  const guest = yield* containers.open(spec); // restarts it, sets the rules, tests them
  return yield* guest.read(["git", "--version"], { bytes: 1000, time: Duration.seconds(5) });
}).pipe(Effect.scoped); // the container stops here, and its volume stays
```

`guest.spawner` is a `ChildProcessSpawner` for programs that talk while they run. A program runs as the agent's user, in
`/session`, the one folder that is kept.

Right before each program the package checks that the rules are still there. If they are gone, `read` refuses with `rules`,
and that program was not started. A program that ran is `failed` with any exit code but 0. `spawner` gives the raw exit
code: 97 with "kalfa: the rules are gone, so no program was started" as the first line of error output. A program could
end and say the same, so use `read` where running it twice would do harm.

| Call           | What it does                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| `find(labels)` | The containers that have all of these labels.                                                           |
| `make(spec)`   | Makes the network, the volume and the container that are missing.                                       |
| `open(spec)`   | Gives a guest. It never makes a volume: use it alone, without `make`, when there must be files already. |
| `stop(spec)`   | Stops the container of this name, whatever it was made from. Without one it does nothing.               |
| `remove(spec)` | Deletes the container, then the volume with its files, then the network. Run it again after a crash.    |
| `keep`, `kept` | Leave a container running for one job that outlives this process. See [below](#keep-a-job).             |

`remove` answers `gone`, or `unsure` if none of the three was there and the spec's image is not there either. Then the
service may run over [the wrong data folder](#the-container-service), and the files may still be in the right one.

In one process these wait for each other on one name, and an open guest holds its name until its scope closes. A `keep`
holds it until `ready` ends, and `kept` never waits. So do not open one name twice in one scope. Two processes do not wait. The later open stops the earlier one's guest, and when the
earlier guest's scope closes, that stops the later one's container.

A label marks what is yours, so it has to come back from the tool as you gave it. A value is printable ASCII without `=`
and is not empty. A key has up to 63 lowercase letters, digits and dashes, in parts with dots between them, and does not
start with `com.apple.container.`. A spec with any other label is refused with `failed` before a command runs.

### The container service

After a restart of the Mac, Apple's container service does not run. Every call begins with a list. If that finds no
service, the package starts it, says so in one logged sentence and goes on, each time the service is down.

- **It starts a service only if there is none:** the list says so, `container system status` says `unregistered`, and no
  `container-apiserver` of this account runs. If any of the three is unclear, nothing is started and the call is refused
  with `failed`. A service that runs is left as it is, whatever folder it is over. One that hangs is never stopped.
- **`data` is the [data folder](./GLOSSARY.md) to start it over,** as an absolute path. Give it on a Mac where the service
  does not use its own default: `Container.make({ data: "/Volumes/One Disk/containers" })`. The service does not remember
  the folder itself.
- **Without `data` it starts the tool's default folder, if that exists.** On a Mac whose service uses a folder of its own,
  that is the wrong one.
- **It never makes a data folder.** Without one the refusal is `service`. On a Mac where the service never ran, a person
  runs `container system start` once, and answers its question about a kernel.
- **After a start that failed or did not answer in time,** none is tried for the `time` setting. A data folder on a disk
  that does not answer is not asked for that long either. Callers that wait at the same moment share one
  start.
- **Before you update the tool, stop the processes that use this package.** An update needs the service to be stopped, and
  a process that waits for a container would start it again.

**The wrong data folder.** If somebody starts the service over another folder, all containers seem to be gone. They are
still in the old one. The image is not in the new folder either, so an `open` or a `keep` is refused with `image` and
not with `lost`, and a kept job is not told as `Gone`. See which folder it is with `container system status`, at
`paths.appRoot`. To go back:

1. Stop the processes that use this package. One that waits would start the service again, over the default folder or the
   one in `data`, and your own start would then change nothing.
2. Run `container system stop`.
3. Run `container system start --app-root '<the right folder>'`, with `'\''` for each `'` in the folder.
4. Start the processes again.

- **A `remove` passes there, removes nothing and answers `unsure`.** The container and its files stay in the old folder. So
  do not note them as removed: ask again once the service is back over that folder.
- **A folder that has the image of the spec is not noticed.** That is the very same image in both folders, or one that was
  built anew in the wrong folder and then approved. Then a kept job there is `Gone`, files are `lost`, and a `remove` answers
  `gone` while the files are still in the old folder. So go back to the right folder before you build an image.

### Keep a job

An `open` ends with this process, and a job may have to go on without it. `keep` opens the container, lets `ready` fill
it and leaves it running. `kept` then starts the one job of that start and tells how it ended, also from another process
that has only the spec and the saved start.

```ts
const { start } = yield * containers.keep(spec, (guest) => fill(guest)); // stops it again if `fill` fails
// Save `start` here. It is plain text, and `Container.Start` reads it back.
const job = containers.kept(spec, start);
yield * job.run(Container.Job.make({ command: ["bash", "-c", "make check"], bytes: 8192 }));
const state = yield * job.look; // Idle, Running, Ended with its exit or signal and the end of its log, or Gone
yield * job.stop; // asks the job to end, and kills it after the `stopWait` setting, 5 seconds
```

- **One start takes one job.** Of many `run`s at once one passes, and a second is refused, also after the job ended.
- **A refused `run` may have started the job,** when the tool was too slow to tell. So `look` before you try again. While
  a `run` may still be on its way, `Idle` says only that nothing has started yet.
- **`Gone` is for good.** The container was stopped, restarted or removed, or the [keeper](./GLOSSARY.md) died before
  the job ended. In that last case the job itself may still run: `stop` does not reach it, and `remove` does. A tool that
  does not answer is a refusal and never `Gone`: ask again. So is a container that is not there while its image is not
  there either.
- **The job cannot reach its result.** That is in a folder of root's in `/tmp`, which goes when the container stops. A
  program that `ready` left can stand in the way of a job, and `run` is then refused. It cannot fake one.
- **The job runs as every guest's program does,** with `TMPDIR` on the volume. `/tmp` is in memory and has the size `tmp`
  in the spec, 256M. A spec whose `tmp` is not below its `memory` is refused, and well below is better. The kept end of
  the log is in there too, and `run` is refused when it has no room.
- **Out of memory,** Linux ends the job before the keeper, so that is `SIGKILL`. A job can undo this for itself, and may
  then end as `Gone`.
- **A child that the job leaves** may hold its output open. The log is then read for the job's `wait` more, 1 second. The
  child runs on until the container stops.
- **`stop` signals every program of the agent's user,** not the job alone. A job cannot escape it by ignoring it or by
  freezing the others. A child that ignores it may run on once the job has ended.
- **125, 126 and 127 may come from before the job:** its folder was not there, or its program did not start. The log says
  so.

### How long a call takes

Each command of the tool has the `time` setting, 30 seconds unless you give another, and then up to 3 seconds to be
killed. A started container's first program is tried again until it runs, for the same time in all.

- **On a tool that hangs,** `find`, `make`, `stop` and `remove` end within 33 seconds of the hang. An `open` ends within 66, since
  it then stops the container, which may hang too. So may the stop when a guest's scope closes: 33 seconds.
- **On a tool that is slow but answers,** the limits add up. An open runs at most 31 commands, and that many only where it
  makes the container twice: 16 minutes if each takes just under its time. The tries of the first program count as one,
  since they share one limit. `make` runs at most 8, `remove` 6 and `stop` 3.
- **A service that is down** adds up to three commands and the list once more, so 132 seconds if each hangs just short of
  its limit. One that hangs ends the call as above.
- **A kept job.** `look` runs 3 commands, `run` 2 and `stop` 3, where the last may take `stopWait` longer. `keep` takes as
  long as an open, one command and `ready` itself.
- **In a container whose memory a job left full,** `look` and `stop` may be refused with `took too long`, since the
  programs they start there find no room. On a computer with a busy disk, one look's program still ran after 38 seconds.
  `remove` worked.
- **Waiting for a name has no limit.** It ends when the guest that holds it ends.

### How many programs may run

`processes` in the spec is the most processes and threads that the agent's user may have at once in one container, 1,024
unless you give another. Without a limit, one job that started endless programs kept Apple's tool from starting any
program in any container for a minute and a half.

- **It holds for all that runs there together:** the job, what `ready` left and every program of a guest. No program can
  raise it. Root's own programs are not held to it, so `look`, `stop` and `remove` still start when it is used up.
- **Beside programs that go on starting others, `look` and `stop` are slow,** since they wait for the processor: 5 to 31
  seconds on a busy computer. With one processor and 1,024 programs both were refused with `took too long`, though the
  job had been killed. So ask again. `remove` always worked, within 3 seconds.
- **Threads count.** One Node program has about ten. The full type check and tests of this repository, with turbo's ten
  tasks at once on 4 processors, had 754 at most. More processors start more, so a spec with more `cpus` may need a
  higher number.
- **Each program takes the number as it starts.** So a container that runs already takes a new number at its next program,
  and it is not made again for it. What runs there keeps the number it had.
- **Less than 128 is refused,** since the start test itself needs some: three for each address of this computer.
- **More than the container's own machine allows is refused too,** with `failed` and a detail that names `prlimit`, by an
  `open`, a `keep` or the `run` of a job. That job has not begun, and its start can still take one. A machine asked for
  with 256M allows about 1,500.
- **What a job says when it meets the limit.** The package cannot tell: Linux keeps no count of the starts it refused. So
  the job ends as it chooses to, or goes on, and these words in its log are all there is. A guest's `read` gives only the
  exit code. The words all mean that no more programs or threads could start at that moment:

  | Who says it                         | The words                                                                                        |
  | ----------------------------------- | ------------------------------------------------------------------------------------------------ |
  | Bash                                | `fork: Resource temporarily unavailable`, after `fork: retry:` for 15 seconds, and exit code 254 |
  | Node                                | `spawn <program> EAGAIN`, or `Error: EAGAIN` from a new worker                                   |
  | Go, as `turbo` and `tsc`            | `failed to create new OS thread` and `may need to increase max user processes (ulimit -u)`       |
  | `setpriv`, before the program began | `failed to execute /usr/bin/env: Resource temporarily unavailable`, and exit code 126            |

  The last one means that other programs in the container held the limit already. The next `open` or `keep` restarts the
  container and ends them.

  Give the spec a higher number, or let the job run less at once. A program may also wait without end for a thread it
  could not start, as Node did when it had room for 3. Then `stop` ends it.

## The image

[`Containerfile`](./Containerfile) is the image. Build it on this computer, and give the digest that `image inspect` shows:

```sh
container build --tag example/agent:1 --file Containerfile .
container image inspect example/agent:1
```

Each `open` and `keep` asks the tool what the stopped container was made from, before it starts. The name of an image can move
to another one while a container is made. Such a container is made again once, and if it still has another image, that is a
refusal with `image`. An image that is built again has another digest, also when its files are the same.

The build also writes the filter that closes vsock, from [`vsock-filter.pl`](./vsock-filter.pl). An image built without
it is refused with `failed`, and the refusal carries `rebuild: true`: build it again. The mark comes from a look for the
file as root, never from what a program printed. It is only for a missing file: a broken one gives `failed` without it.

## What a refusal means

A refused open started no program of yours. If it had started the container, it stopped it again. The error's `detail`
says what was seen. The files stay on the volume through every refusal but `lost`, so never `remove` a container to get
past another one. The one exception: someone else deletes the volume while a container is being made. The tool then makes
an empty one in its place, and the refusal is `foreign`.

| Reason      | What to do                                                                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`   | Install the `container` tool, or give its path as the `tool` setting.                                                                                                                                |
| `service`   | The container service was not there, and no start of it has worked yet. The logged sentence says what to do.                                                                                         |
| `image`     | See that the service runs over [the right data folder](#the-container-service). Then build the image again, or give the digest it has now.                                                           |
| `foreign`   | Something without your labels has the name. Look at it, then remove it or pick another name.                                                                                                         |
| `lost`      | The volume is gone while the image is there, and the files with it. To start empty, `remove` and then `make`.                                                                                        |
| `mounted`   | The container has a mount or a network that is not its own. Do not use this version of the tool.                                                                                                     |
| `rights`    | The agent's user has rights it must not have. Do not use this image or this version of the tool.                                                                                                     |
| `unproven`  | The container did not reach this computer before the rules, so there was nothing to test. Look at this computer's firewall.                                                                          |
| `rules`     | The rules did not load, or are gone since the container was restarted by someone else. Open again.                                                                                                   |
| `reachable` | The rules do not hold, or a stranger called during the test. Open again. If it stays, do not use it.                                                                                                 |
| `failed`    | The tool or a guest's program failed, took too long or printed too much, or the spec is wrong. With `rebuild`, or if the detail names `seccomp-filter` or `vsock-filter.bpf`, build the image again. |

**A network that Apple's service could not start.** The service then leaves it out of its lists, and says that the name is
taken. Every `open` of that name is refused with `failed`, and the files stay. The service has to
show the network again before an open can pass. A restart of the service may do that. This comes from reading Apple's
source and was not tried. A `remove` in that state says nothing and leaves the network behind: run it again later.

## What holds, and what does not

On every open the package restarts the container, reads the agent's user's rights, sees that user refused a vsock
channel, lets it reach a listener on this computer, loads the rules, and has the same call refused by them. The listener
is open to the local network for that time, says one random word and reads nothing. An open takes a few seconds, one of
them for the refused call alone.

- **Open on purpose:** the public internet, and DNS on the container network's gateway. A guest can send out whatever
  it can read.
- **A changed address.** The rules close every private range for good, and the networks this computer is on when the
  container starts. If the computer gets another **public** address while a guest runs, a service on that address is
  not closed to the guest until the next open, which reads the addresses and tests again. Private addresses may change
  freely.
- **The rules are inside the container.** A guest that becomes root through a fault in its own Linux kernel could
  remove them and reach the local network, or open a vsock channel. It would still be in its own virtual machine, with
  no folder of this computer.
- **vsock is closed by a filter, not by the rules.** It is a direct channel from a virtual machine to the computer under
  it, and no firewall rule sees it. Every program of the agent's user starts behind a filter that refuses to open one.
  The filter also refuses io_uring, which could open one another way, and ends a program made for another processor
  mode, such as a 32-bit one. Each open tries both, and only the filter's own error counts: a kernel without vsock says
  no too, and that proves nothing.
- **The account that runs the `container` service can enter every container.** Containers keep guests apart from each
  other and from this computer's files. They hide nothing from that account.
- **Where a program can write:** `/session`, `/tmp` and `/dev/shm`, and Linux's message queues in `/dev/mqueue`. Only
  `/session` is kept. Everything else is read-only, `/run` too, since root's programs ask a socket there who a user is.
  Each open looks for any other file or folder and refuses with `rights` if there is one. It does not look in `/proc`, or
  at character devices such as `/dev/null`.
- **`/dev/shm` is in memory as well, and the package gives it no size.** A program that fills it takes that from the
  container's `memory`, also after it ended.
- **What a program leaves in `/session` does not stop the next open.** If it took its own right to write there, the open
  gives that back and leaves the files alone. A full volume opens too, and the next program can delete something.
- **Ending a program's caller does not end the program.** It may run on inside until the guest's scope closes, which
  stops the container.
- **A stop can fail when a guest's scope closes.** That is a warning in the log, not an error to the caller. Programs that
  run may then go on inside, behind the same rules, until the next `open` or `remove` of that name. The guest starts no
  new one.
- **Give a secret over stdin.** An argument shows in the process list, so the package refuses environment variables, and a
  program with `=` in its name, which would become one.

## Tests

The plain tests run a scripted command. They prove order, refusals and arguments. The integration files run the
package's own code in a real Linux container, through a stand-in that turns the tool's arguments into Docker's. That says
nothing about Apple's tool. On a Mac, run the same files with the real one:

```sh
KALFA_CONTAINER_TOOL=container pnpm exec vitest run --config vitest.integration.config.ts
```

Another package's tests build the image through `@kalfa/container/test/image`, each under a name of its own.

- **What ran on a Mac:** `Containers.integration.test.ts`. 12 laws pass there and 1 is skipped, whose title says that it
  is for the stand-in alone. The laws of a kept job, in `Kept.integration.test.ts`, passed there with a limit of 512
  programs, but for one case that has changed since. The laws of the limit itself have not run there yet.
- **The limit counts more in Docker.** There it is over the agent's user in every container of the computer. On Apple's
  tool each container is a machine of its own. So a law that uses up its limit has a small one, and no pass in Docker
  says that the other containers stay free on a Mac.
- **For the stand-in alone:** a network taken from under a stopped container. Docker allows that and Apple's tool refuses
  it, which the law beside it checks. What can happen there runs on both: the container is gone, then the network is gone or
  made anew.
- **For Apple's tool alone:** a full volume. Docker's volumes have no size.
- **On a Mac, one check of law C2 leaves out some addresses.** Apple's tool lets no container reach this computer's
  address on another container network, such as the one its image builder runs on. So the law does not ask that these
  are open before the rules. It still asks that they are closed after them.
- **The stand-in turns Docker's own filter off,** so that only the package's filter can close vsock there.
