# Run two disposable receivers through the project computer

Use three empty private test homes. Each laptop owns its own history and private keys. The project computer registers the two computers and relays their calls. This exercise makes two test members. Keep it separate from any real project, enrollment or deployment.

## Build once

On the build machine use Node 26.13.0 and the repository's pnpm version. From a clean checkout run

```sh
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm --dir kalfa/os run build:mini
(cd kalfa/os/dist/mini && find . -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256)
```

The tested source revision was `c85ddd2e2a69d1300ee2c48197460aeb9781e01c`. The digest of its sorted file checksums was `f6b5e0c4cc26af0f08d307ebe9744bc29686d111dab124f2672f8d7aef138a2f`. Record both values again for a new revision.

Copy the entire `kalfa/os/dist/mini` directory over a trusted channel to a fresh directory on each host. It includes the command, package metadata and the WebSocket library. Each machine needs Node 26.13.0. From inside that directory, outside the checkout, run

```sh
find . -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

Check that the digest matches the builder's. In one terminal per host, still inside the installation, run this once. Keep those terminals open for the restart.

```sh
export PATH="$PWD:$PATH"
umask 077
test_home=$(mktemp -d) || exit 1
cd -P "$test_home" || exit 1
export HOME="$PWD"
```

## Prepare the members

The trusted operator transfers only the named files into the recipient's test home, mode 600, owned by that user. Check the source at every step. Relay transfers between laptops through the project computer. Keep setup files private. Never transfer a home, database or anything under `.kalfa-mini`. Each command through step 5 prints a JSON line with state `saved`. If a handoff stops midway, retry the step with exactly the same files. A matching staged output can finish on retry. A changed output is refused. A refusal means stop and check the file, role and home.

1. On the project computer set `HOSTNAME_LOCAL` to its Bonjour name ending in `.local`, `PRIVATE_IP` to the private IPv4 address to listen on, and `PORT` to a free, stable port. Run `kalfa project init "$HOSTNAME_LOCAL" "$PRIVATE_IP" "$PORT"`. Give `project.json` to A and B.
2. On B run `kalfa project candidate project.json`. Give `candidate.json` to A.
3. On A run `kalfa project invite project.json candidate.json`. Give `invitation.json` to the project computer and B.
4. On B run `kalfa project accept invitation.json`. Give `answer.json` to the project computer and A.
5. On A run `kalfa project finish answer.json`. Give `members.json` to the project computer.
6. On the project computer run `kalfa project serve invitation.json answer.json members.json`. Wait for `ready`. Give the identical public `connection.json` to A and B. In a fourth empty private home with only that file, `kalfa up connection.json` must print `refused` and exit.
7. On A and B run `kalfa up connection.json`. Each reports `ready`, its role, issuer and target. Record the two distinct issuers and targets. A second runner in either home must be refused.
8. `kalfa up` then says in a plain sentence what setup still needs. On each Mac type `trust`. Kalfa says which name it covers and how long it lasts. Type `yes`, then give your Mac's password. Your browser can now open the project's [approval page](#the-approval-page). On another system kalfa can't look, so it says that and goes on: if your browser warns, stop there.
9. On each laptop type `passkey`. Your browser opens the page. Add the passkey there, then type the code that the page shows. Kalfa says when the passkey was added, then `setup finished`. Every later `kalfa up` looks again, and says `setup finished` or what is missing. You can stop here and go on later: everything but approving works without steps 8 and 9.

## The approval page

Some things need a yes from one person, made with their own passkey. The project computer shows such a request on a page, and that person's browser signs exactly what the page shows. A new project has this page at once, at the name and port that it listens on.

- **The browser must trust the page.** The project makes its own certificate authority, and it can vouch only for the project computer's name and names under it: for no other name and for no address of numbers. `trust` lets one person's Mac trust it, for web pages only. It never uses `sudo`. A browser that shows a warning can't use a passkey.
- **To undo it, run `kalfa trust stop`.** It takes out exactly what `trust` added, also after a run that was cut. By hand, open Keychain Access, choose "login" and delete `Kalfa project` with your project's id.
- **A passkey belongs to the name in the address.** With another name, everyone's passkey here stops working, and nobody can add another yet. The project also refuses to start under a name that its authority does not cover.
- **An older home has no page.** Its authority has no limit, so nobody is asked to trust it. Its laptops connect as before, nothing in it changes, and `kalfa project serve` says to set up again in a new, empty home.
- **An address of your own must be the one the project listens on:** https, with the same name and port, and no path. With any other the project refuses to start.

These settings go in `~/.kalfa/kalfa.toml` or the environment, on the project computer:

| Setting                  | Default      | What it does                                                              |
| ------------------------ | ------------ | ------------------------------------------------------------------------- |
| `approval.address`       | empty        | The page's address. Empty means the name and port the project listens on. |
| `approval.wait`          | `5 minutes`  | How long a page waits for an answer.                                      |
| `approval.grace`         | `15 seconds` | How long a closed page may take to come back, so a reload is not a no.    |
| `approval.body-bytes`    | `65536`      | The most bytes a page may post.                                           |
| `project.authority-life` | `104 weeks`  | How long a new project's authority lasts. `trust` shows the last day.     |

On a laptop, each command runs alone while `kalfa up` is stopped, and without `kalfa` as a line in the running `kalfa up`:

| Command                         | What it does                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `kalfa trust`                   | Lets this Mac trust the page. It asks first, and only `yes` goes on. It works while the project is away.        |
| `kalfa trust stop`              | Takes that trust out again, and says what is left if your Mac refuses.                                          |
| `kalfa passkey`                 | Adds your first passkey, or says when you added it. Only a laptop with your own key, from the steps above, can. |
| `kalfa passkey check`           | Asks you for one approval that changes nothing, so you know that your passkey works.                            |
| `kalfa program restart @<name>` | Asks you to approve one more attempt for a service that ran out of restarts. `@root` is the project itself.     |

Your Mac can show its password window only to a person who sits at it, so over SSH `trust` changes nothing. Kalfa trusts for your own account, whatever `$HOME` says.

Kalfa opens the page itself and prints its link too. Over SSH it opens nothing: open the link on the computer you sit at. A link works once and for one person. For an approval, check that the page shows the same code as the terminal. These commands answer in plain sentences, not in JSON.

If the project says it is too old for passkeys, update the project computer first.

## Use the running terminals

Type one line at a time on the named computer. Each line but `trust`, `trust stop`, `passkey`, `passkey check` and `program restart` gets a JSON reply. Wait for the result before the next line. A temporary outage leaves the local program running. After `online`, wait for `sync` to report `synced` before relying on the connection.

| Computer         | Input                                          | Expected result                                                                                                                           |
| ---------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Both laptops     | `export`                                       | `saved`. Give `a.json` and `b.json` to the project computer.                                                                              |
| Project computer | `pair a.json b.json`                           | `saved`. Give `for-a.json` to A and `for-b.json` to B.                                                                                    |
| A, then B        | `peer for-a.json` on A, `peer for-b.json` on B | Each saves the other receiver.                                                                                                            |
| B                | `offline`                                      | `offline`. Only B's project connection stops.                                                                                             |
| A                | `send r42 remote`, `sync`, `status r42`        | `waiting`, `synced`, `waiting`.                                                                                                           |
| Project computer | `forward a r42`                                | `waiting`. The project computer has saved A's call.                                                                                       |
| B                | `edit r42 local`, `inspect b r42`              | `accepted`. Repeat inspection until both admissions and actions equal 1.                                                                  |
| B                | `online`, `sync`, `inspect a r42`              | A's issuer, B's target, one admission and one action.                                                                                     |
| A                | `sync`, `status r42`                           | Once accepted, compare the receipt's stream, entry, position and revision with B's inspection and the project computer's `forward a r42`. |

A `send` with no working connection is saved and answers `waiting`. It goes out once when the connection returns. If the connection ended for good, `send` answers `refused`. Enter `offline` then `online`. Once the project accepts the new connection, `send` works again. Until then `status` also says `refused` for a call that is saved but has no receipt. That call still goes out after the return, so never send it again under a new id.

An accepted receipt proves admission. Zero actions means the journal has yet to confirm one successful step. Continue inspecting while it catches up. B has two records for `r42`. On B use `inspect b r42` for B's edit and `inspect a r42` for A's call. Compare the two distinct receipts. The short form `inspect r42` is refused when both match.

## Open a room

Keep the receiver running in its own Terminal tab. On either laptop open a second tab and use the same installation and the same test home. Do not repeat the block in [Build once](#build-once): it makes a new, empty home. `echo "$HOME"` in the first tab, before `kalfa up`, prints the test home.

```sh
export PATH="/path/to/the/installation:$PATH"
cd /path/to/the/test/home
export HOME="$PWD"
kalfa program fabsh --room /public
```

Type `# hello` and press Enter to post. `/public` is the only room a new project has. The other laptop shows earlier posts when it opens the room. To get new ones, press Page Up, then `j` to join. They appear within a second or so. At worst they take about ten seconds. A post that someone else made after you opened the room and before you joined does not appear. Open the room again to see it.

A post is one line, so pasted lines become one. Ctrl-C clears the line. Ctrl-D closes the prompt when the line is empty. The receiver keeps running, and you can open several prompts in separate tabs. Each keeps its own line.

| What you do                            | Expected result                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Open a room with no receiver running   | A line that says so and names `kalfa up`. Exit status 1.                                                 |
| Stop the receiver under an open prompt | The same line. The tab goes back to the shell.                                                           |
| Open a room while the project is away  | `Waiting for project.` The prompt opens when the project returns.                                        |
| Press Enter while the project is away  | `Offline · nothing sent`. The line stays. Press Enter again after the return, and the post appears once. |
| Post after this laptop's access ended  | The prompt closes and says to check this laptop’s access. Nobody sees the post.                          |

Page Up, then `e`, saves the history to a file. A bare file name lands in the folder you opened the prompt from. `~/` and full paths work too. Only your account can read the file, and it never replaces one that is there.

The prompt reaches the receiver through `.kalfa-mini/room.sock`. Only your own account can open that folder and that socket. To check it, run `sudo -u nobody nc -U "$HOME/.kalfa-mini/room.sock"` while the receiver runs. It must be refused. A crash leaves the file behind, and the next `kalfa up` replaces it. Anything else at that path stops the start and is left alone.

## Summon your own agent

The project needs a kalfa that has agents, and its saved setup from [Start a project's programs](#start-a-projects-programs). This package's own kalfa has none, so there a summon says `This project has no agents.` On the laptop you set up first, type this at any room's prompt:

```text
summon agent --harness claude_code --model <model> --effort high as scout
```

`--harness` takes a name from `[agents.harnesses]` in the project's file ([Run the agents](#run-the-agents)). A project without that table has no agents: a summon says so, and you can still stop one from before. `--effort` may be left out. The answer has four lines: where the agent runs, who pays, that its model and effort are not checked yet, and the command that opens its room. The same line again gives the same answer and starts nothing new.

To ask it something, post its name: `#@scout which rooms are there?`. It answers once, as a post in that room, and a line under your post says how its turn stands. It sees only your post and your earlier talk with it in that room, and it can change nothing. The agents process has to run ([Run the agents](#run-the-agents)).

After an update of `kalfa` an agent can be down. The same `summon` line then says so. Type `stop @scout` and summon it again.

| What you type                                              | What happens                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The same name with another harness, model or effort        | It is refused. Pick another name, or stop the agent first.                            |
| `stop @scout` in a room that never had a job `scout`       | `scout stopped by you`. The agent ends for good and its name is free. Its room stays. |
| `stop @scout` in a room that had such a job, and it's over | It says that `@scout` is your agent. `stop @scout --yes` then ends it.                |
| `stop @scout --yes` with no question before it             | It means a job. With no such job here, nothing ends.                                  |

All of this works only on the laptop you set up first. A further laptop of yours has no room prompt, even while `kalfa up` runs there: `kalfa program fabsh` says `Kalfa isn’t running on this computer.`

`kill` works like `stop`. The agent lives in `/users/<you>/agents/scout`, and only you and that agent may use that room. No line lets others in yet, or takes a right from the agent. The agent may do no more there than you may. Another person's `scout` is theirs, and yours reads to them as a name that is not there. If you have no right to run there, the project refuses the summon and saves nothing.

## Bring a stopped service back

A service of the start file that keeps failing uses up its own restarts. `ps` then shows it as `exhausted` with what to do next, and it takes no messages.

- **With an approval page,** any member can give it one more attempt. Type `@<name> restart` in a room, or `kalfa program restart @<name>` in a terminal, and approve on the page. The attempt runs the work that failed first. If that fails again, it needs a new approval.
- **Without a page,** stop it with `stop @<name>` and then `stop @<name> --yes` in a room. The old name in the start file stays stopped, so give its line a new name, such as `summon tracker as tracker2`, and open the project again.

A room that keeps failing comes back by itself, after the waits in the project computer's `project.recover-after`: 10 seconds, then 5 minutes twice by default. The count starts again once the room gets something done, or when the project runs another build.

## Restart and revoke

1. Type `stop` on both laptops, then the project computer. Wait for each process to exit. EOF also stops it. Move the transferred `connection.json` out of the way on both laptops with `mv connection.json connection.saved`.
2. With the project computer still stopped, run `kalfa up` on B. A previously verified receiver reports `offline` with the saved issuer and target. It retries the connection automatically. Enter `edit b2 newer` and repeat `inspect b2` until it shows one action. Type `stop`.
3. In the same terminals run `kalfa project serve` on the project computer and then `kalfa up` on each laptop. Verify both original issuers and targets. On A repeat `send r42 remote` and `status r42`. Expect the original receipt. On B repeat `inspect a r42` and `inspect b r42`. Verify each original receipt, one admission and one action.
4. On B enter `send r44 reverse` then `sync`. On A enter `sync` then `inspect r44`. On B enter `sync` then `status r44`. Compare the new receipt with A's inspection. An exact retry keeps it. A changed message with the same id is refused.
5. On A enter `revoke-self`. Give `remove.json` to the project computer. With both laptops still connected enter `apply remove.json` on the project computer. Expect `revoked`.
6. On A enter `send r43 refused`. Expect `refused`. On the project computer `forward a r43` must report `absent`. On B `sync` still reports `synced` on its original connection. Stop the project computer and run `kalfa project serve` again. Expect `ready`. On B repeat `sync` until it reports `synced`. Stop A and try `kalfa up` again. Expect refusal. Stop B and the project computer. Revocation ends this disposable exercise.

## Start a project's programs

The build above holds no programs. An app builds its own `kalfa` with a pack in it. This project's app does

```sh
pnpm --dir fabrikalfa/app run build:command
(cd fabrikalfa/app/dist/kalfa && find . -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256)
```

Copy `fabrikalfa/app/dist/kalfa` and check its digest as above. It needs no checkout, and one copy serves any number of projects. The project computer also needs Git 2.39 or newer: `kalfa project configure` and `kalfa project serve` refuse an older one, and say which one they found.

Prepare the members first, with this same copy. Then put two files in the project computer's home folder, mode 600: `start.fab`, with the lines to start, and `kalfa.toml`, with the repository and the settings the programs need. For the pack's `ci`:

```text
from /packs/fabrika use ci
summon ci as ci
```

```toml
[access]
repository = "OWNER/NAME"
roles = []
relationships = []

[access.controls]
pause = "allow"
resume = "allow"
stop = "allow"
kill = "allow"

[[access.rooms]]
id = "hall"
path = "/public/hall"
follows = true

[[access.rooms]]
id = "work"
path = "/public/work"
read = ["human:b"]
write = ["human:b"]
use = ["human:b"]

[ci.jobs]
lint = { counts = true }
```

This app's `kalfa` also holds the project's own config. The lines `from . use config` and `summon config as config` start it. Each `serve` reads the project's settings, such as `review-max-age` under `[delivery]` in `kalfa.toml`, before anything starts. A person's own `~/.kalfa/kalfa.toml` does not change them. A variable of the environment where `serve` runs, here `KALFA_DELIVERY_REVIEW_MAX_AGE`, beats `kalfa.toml`.

`kalfa.toml` is a reviewed file. Its installer names the commit it was read at, `COMMIT` below, and its SHA-256, which `shasum -a 256 kalfa.toml` prints.

1. Run `kalfa project configure start.fab kalfa.toml COMMIT SHA256`. It first says in one line for each room who may read, write and use it. Then expect `saved` and the repository's name. It copies both files and makes an empty Git repository in the project's private folder. It gives nobody a right yet. A setup that was cut short is finished by running it again.
2. Bring the code. Run `kalfa project serve`. While the project has no code yet, it prints a line with state `missing` and a `git push`. Paste that push in a full clone on this computer.

   It prints that line, for each branch the project does not have yet, only when `kalfa.toml` has a `[codehost.rules]` table for the branch, as in this smallest one. `qualified` holds the account id of who reviews a change to CI. Put your reviewer's id in place of `1`, and list that person [with the accounts](#run-the-builds):

   ```toml
   [codehost.rules.main]
   qualified = [1]
   needs = []
   ```

   The line is JSON, so if the push holds a backslash or a `"`, read it as JSON before you paste it: `\\` is `\` and `\"` is `"`.

   The push copies the approved commit and its history, and makes the branch. Work you have not committed stays in your clone. Run it again at any time: `Everything up-to-date` means it is done. `stale info` means the project already has that branch at another commit, and nothing changed. A push that was cut is finished by running it again. After a crash Git may name a `.lock` file that is in the way: with no other `git` or `kalfa` running, delete that file and run it again. If the clone is shallow, run `git fetch --unshallow` first.

   For a script, this is the same push, with the same `COMMIT` and your target branch, here `main`:

   ```sh
   git push --no-verify --force-with-lease=main: ~/.kalfa-mini/.kalfa/repository.git 'COMMIT^0:refs/heads/main'
   ```

3. `serve` applies the approved file before anything starts, and prints one line with state `room` for each room that it made or changed, as it was saved. Then it prints one line with state `program` for each line of the start file, then `ready`. A started program shows `started` and its process id.
4. Kill the `kalfa` process, then run `kalfa project serve` again. Expect the same id, now `running`, and no `room` line.

A prompt of the project knows these names. A typed `@ci` means the room's own step `ci`, then your own agent `ci`, then the process this file started. A script gets each role that its line's `with` leaves empty from the process of that name, while the person may use its room. A line whose process is not running, or does not serve what the script needs, is refused with the reason, and nothing starts. `kalfa project serve` loads the scripts of its packs that name no role. For each program it leaves out, it first prints one line with state `unloaded`, the reason and what would load it. The others still run. Scripts with `use @role`, and scripts with a step that a running program could serve, come with [4561](https://github.com/kamp-us/tea-fabrika/issues/4561). In the Fabrika pack, `build` and `land` are left out, since both name `@config`. A line of the start file that names a script starts it only when `kalfa.toml` has a row for it. Without the row the line is refused, and the refusal says which row to add.

A job of a script keeps the versions it started with. After an update of `kalfa` that changes one of them, the job waits. It goes on by itself once a `kalfa` with those versions runs again.

A project keeps its repository for good. The start file and the rows of `kalfa.toml` may change: stop `kalfa`, run step 1 again with the new commit and SHA-256, and the next `serve` applies the difference and starts each new name once. A refused line of the start file shows its reason and does not stop `serve`. A missing setting, such as `ci.jobs`, stops it before anything starts. So does a copy that is not the approved one.

## Start a program from a room

A member can also start a program of the project's packs by its name, from a room where they may start jobs. A program that sits directly in a pack needs only its name, also after the prompt was closed and opened again.

Three kinds of name need a `from` line first, once per prompt: a script, a program in a folder inside a pack, and a name that two packs share. Two packs with one name start nothing until a `from` line says which one you mean. `file_ticket` sits in the folder `tickets`, so it needs the line:

```text
from /packs/fabrika/tickets use file_ticket
file_ticket --title "Help link" --body "Link to support" --criteria "[\"Keyboard access\"]" as filing
```

The job runs on the project computer and says what it did in the room, so everyone who reads the room sees it, also after the prompt was closed or the project was started again.

A script starts the same way, with its `from` line. Of the Fabrika pack, `pickup` and `settle` run to their end with no agent. `plan`, `prepare_change` and `finish_change` load, and a line that starts one says which host this `kalfa` lacks.

| What you read                                                                         | What it means                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deliver needs "codehost", and this project does not supply it. Nothing was started.` | This project cannot start the program now. If `kalfa project serve` printed an `unloaded` line for it, that line says what to do. If not, this `kalfa` has no host for what it needs, and a later one may.                                  |
| `The project could not accept this line.`                                             | One of four things, and it does not say which: there is no such name, you may not start jobs in this room, an argument is mistyped, or this `kalfa` could not load that program or has a newer version of it than the project's rooms list. |
| `The computer cannot accept this line.`                                               | One of these, and it does not say which: there is no such name, two packs have it, it needs a `from` line, you may not start jobs in this room, an argument is wrong, or this laptop has no connection to the project. Nothing was started. |

When the answer takes more than a second, a row above the prompt says where the line stands. The setting `fabsh.sent-after` is that second.

| What you read                                             | What it means                                                                                                         |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `sending`                                                 | The line may not have left this laptop yet.                                                                           |
| `sent, waiting for an answer`                             | It left. The project has not said yet if the job started.                                                             |
| `sent, waiting for connection · no need to type it again` | It left, and this laptop has no connection now. The laptop asks again by itself. The same line again is a second job. |
| `filing started`                                          | The job runs and has nothing to tell yet.                                                                             |
| `filing not started · the name is taken.`                 | The line arrived and nothing was started. The reason follows the name.                                                |

A laptop on an older `kalfa` reads the second line for a missing host too. Update the project computer first, then the laptops: a project on an older `kalfa` does not know what a newer laptop asks when it opens a room, and closes the connection. Rooms do not open from an updated laptop until the project is updated too.

## Run the builds

The jobs of `ci` run in a process of their own, the build host. It starts and stops apart from the project: a kill of either leaves the other as it is. Each job runs in an Apple container, so the project computer needs Apple's `container` tool, and an image.

1. On a Mac where the container service never ran, run `container system start` once and answer its question. For a data folder of your own, add `--app-root '<your folder>'` and name that folder as "The data folder" below says. Then build the image from [`Containerfile`](../container/Containerfile), and take the digest that `image inspect` shows, as [the container package says](../container/README.md). Keep that image: a second build of the same file gives another digest, and then `kalfa.toml` needs the new one. For the same reason each project computer has a digest of its own.
2. Add these rows to `kalfa.toml`. Each job of `[ci.jobs]` needs a command here. A command starts in the commit's files. It gets `HOME`, `PATH=/usr/local/bin:/usr/bin:/bin`, `LANG` and `TMPDIR`, and nothing of this computer's environment. The last two tables are for the merge rules. All three processes check these rows at their start. If your file has one of these tables already, add only the rows it lacks: a table may stand there once. `qualified` holds the account ids of who reviews a change to CI. The accounts are the project's own: you pick each `id`, a whole number used once. The project writes as `project`, and `people` are the members who may review, each `member` written as in `[access]`.

   ```toml
   [ci.local]
   image = "example/agent@sha256:DIGEST"

   [ci.local.commands]
   lint = ["/usr/bin/env", "make", "lint"]

   [codehost.rules.main]
   qualified = [1]
   needs = []

   [codehost.accounts]
   project = { id = 2, name = "kalfa" }
   people = [{ id = 1, name = "b", member = "human:b" }]
   ```

   | Row         | What it says                                                                                                                                                     |
   | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `qualified` | The account ids of who reviews a change to CI. Put your reviewer's id in place of `1`                                                                            |
   | `project`   | The account the project and its queue process write as. It opens every change, so no rule may ask for its review                                                 |
   | `people`    | The members who may review. `member` is written as in `[access]`, and one member has one account                                                                 |
   | `id`        | A whole number you pick, used once. Never give an id to somebody else: saved reviews and rules know only the id, so the new person would take over the old one's |

3. Run `kalfa project configure` again with the new file, as above. A setup from before this version has no record of its approval that the build host can read, so it needs this once too, also when nothing changed.
4. Bring the code with the `git push` that `serve` prints.
5. In a terminal of its own, run `kalfa project serve builds`, and expect state `ready` with the role `build host`. In the first terminal run `kalfa project serve`. The project also starts without the build host: a check that is asked for then waits, and runs once when the host is there. To merge here too, start the queue process between the two, as [Merge the queue](#merge-the-queue) says.

6. Ask for a check at a prompt in a room where you may start jobs, with the full id of a commit that the project's Git repository has. The room shows the result once.

   ```text
   from /packs/fabrika use ci
   ci as mine
   @mine check --commit COMMIT
   ```

The build host says why a job waits, in a line with state `waiting`, and tries again by itself. State `unknown` is a job whose container stopped before its result was read, or that a signal ended. It is never run again and never counts as passed: cancel its build and ask for the check again, which makes a new build. The project prints the same words after `CI answer waits`.

Type `stop` to stop it. Its jobs go on in their containers, and the line says how many. The next start reads their results.

`kalfa project cancel build BUILD` ends one build, by the id in its line. It works with the project and the build host down. A build whose job runs ends once the build host has stopped that job. An id that is unknown or already over is refused, and nothing changes.

**The data folder.** After a restart of the Mac the container service does not run, and the build host starts it. The service does not remember which folder its data is in. If that is not the container tool's own default, name it in `~/.kalfa/kalfa.toml` on the project computer:

```toml
[containers]
data = "/Volumes/One Disk/containers"
```

- **To see the folder,** run `container system status` while the right service runs. It is at `paths.appRoot`.
- **Without the setting** the build host starts the default folder, if there is one. Then the image and the containers seem to be gone. They are still in the other folder.
- **It is about a computer and no project,** so the project's `kalfa.toml` may not hold it, and `serve builds` refuses one that does. The variable `KALFA_CONTAINERS_DATA` sets it too. The path starts at `/`.
- **It is used only to start a service that is down.** One that runs stays over its folder. The build host reads the setting at its start, so start it again after a change.

**`The image in ci.local.image is not in the container service`.** If you built it before, do not build it again yet: the service may run from another data folder. Look at `paths.appRoot` first, and go back to [the right folder](../container/README.md#the-container-service) if it is another one. If `containers.data` names the wrong folder or none, correct it too, or the next restart of the Mac brings the wrong folder back. Build the image only if the folder is right. A new build has a new digest, so this line comes back until you have done all of this:

1. Put the digest that `container image inspect` shows into `kalfa.toml`. If somebody already built the image again, start here.
2. Run `kalfa project configure` again with that file.
3. Start the build host again, then the project.

**`A start was asked for and has not answered yet`.** The build host looks again by itself, and jobs go on once the service is there. If it still is not after a few minutes, run the command at the end of the line in a terminal. It names your data folder if you set one, and shows what the tool says. The line is JSON: if the folder holds a `"`, a `\` or a `'`, the line has extra backslashes, so type the folder yourself.

**`Do not build the image yet`.** The host started a job, and now finds neither its container nor its image. Most likely the container service runs from another data folder, and the job still goes on in the old one.

1. Run `container system status`. The folder the service runs from is at `paths.appRoot`.
2. If that is not the folder you built the image in, go back to that one, as [the wrong data folder](../container/README.md#the-container-service) says. Then the host finds the job again and reads its result.
3. If it is the right folder, somebody deleted the container and the image, and the result is lost. Run `kalfa project cancel build BUILD`, build the image again, bring its new digest to the build host with the three steps above, and ask for the check again.

These commands take only the files that `configure` saved: a copy that somebody changed is refused.

## Merge the queue

The queue process copies each finished build to the project's code host as checks, and merges the changes that wait in its queue. It is a third process, in a terminal of its own, and it goes on while the project is down. It reads the same rows as the build host, so [the rows above](#run-the-builds) are all it needs. [Take a change to `main`](#take-a-change-to-main) says how a change gets there.

Start the three in this order, each once the one before says `ready`:

1. `kalfa project serve builds`
2. `kalfa project serve queue`
3. `kalfa project serve`

| Line of the queue process                            | What it means                                                                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waiting`, the queue waits for the build host        | The build host has never run for this project. Start it. The queue process then goes on by itself                                                                            |
| `waiting`, the queue hit an error and will try again | Another process holds a file, or Git did not answer. It says each new error once and goes on by itself. If it does not go on, a file is damaged, or a newer `kalfa` saved it |
| `waiting`, a commit is not in the repository         | A build ran for a commit that the project's Git repository does not have, so it gets no checks. Nothing else waits for it                                                    |
| `ready`, role `queue process`                        | The file's merge rules are in place, and it copies and merges                                                                                                                |
| `refused`                                            | It ended, and the reason says what to do: a row is missing or wrong, the build host runs an older file, or another queue process runs for this project                       |

Type `stop` to stop it. Nothing is lost: the next start copies what it missed, and a merge that was cut is finished once.

- **After a change to `kalfa.toml`,** stop all three, run `kalfa project configure`, and start them again in the same order.
- **After a change to the accounts,** see that the queue process was started again too. Nothing can tell you that it was not, and until then it writes as the account it began with.
- **Run all three from the same copy of `kalfa`.** What the queue process saves can change from one version to the next.

An app adds such a process in the third argument of `runCommand`, and such a cancel in the fourth, each under the word a person types. This package compares the approved files before the process opens and again before it runs, and says its lines.

## Take a change to `main`

Three programs of the Fabrika pack take a change all the way: `changerequest` opens it, `ci` checks it and `deliver` puts it in the queue. Two rows of `kalfa.toml` give them the right to write. Put them in the `[access]` table, in place of its `relationships = []` line, since the file may name `relationships` once. Use your repository's name. `branches` ends with the names of the branches that `changerequest` may write:

```toml
relationships = [
  { subject = "program:fabrika/changerequest", relation = "pusher", object = "branches:OWNER/REPOSITORY/work/**" },
  { subject = "program:fabrika/deliver", relation = "queuer", object = "queue:OWNER/REPOSITORY" },
]
```

Stop the three processes, run `kalfa project configure` with this file, and [start them again](#merge-the-queue). Then push your commit, from your clone on the project computer, to the project's repository under such a branch. `COMMIT` is its full id, here and below:

```sh
git push --no-verify ~/.kalfa-mini/.kalfa/repository.git 'COMMIT^0:refs/heads/work/first'
```

Then type at a prompt in a room where you may start jobs:

```text
from /packs/fabrika use changerequest, ci, deliver
changerequest --repository OWNER/REPOSITORY --branch work/first as change
@change propose --job hand --turn 1 --base COMMIT --title "My first change"
ci as mine
@mine check --commit COMMIT
deliver as merger
@merger ready --commit COMMIT
```

The room says `pushed COMMIT, patch set 1 of change 1`, then `passed`, then `landed as` with the id of the merge. Without the first row it says `failed to publish: this program may not write that branch`. Without the second, `deliver` waits and does not say why.

A rule that asks for a review holds the change back until it has one. A person cannot give a review from an installed `kalfa` yet, so such a change waits.

`kalfa project serve` leaves these programs out when the project lacks something they need, and the rest of the project works. Wherever it opens, `ci` can start:

| Your project                                                                                                                                                        | What `serve` does                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No `[ci.local.commands]`                                                                                                                                            | One `unloaded` line each for `changerequest`, `deliver` and `read_change_request`, which names the tables to add                                                                      |
| Every table, and no queue process put a rule for one of the file's branches in place yet: it never ran, or you renamed the branch                                   | The same three lines, which say what to start, or to restart if it runs. Then start the project again                                                                                 |
| Every table is right, and another setting that these programs use is wrong, such as `delivery.ci` or `codehost.local.poll-interval`, or `changes.db` cannot be used | The same three lines, which say what is wrong and where. Correct it, then start the project again                                                                                     |
| `[ci.local.commands]`, and a table that is missing or wrong                                                                                                         | It refuses, and names what to correct                                                                                                                                                 |
| Every table, and one of the other two processes runs an older file                                                                                                  | It refuses, and says which one to start again                                                                                                                                         |
| More than one `[codehost.rules.<branch>]` table                                                                                                                     | One `unloaded` line for `changerequest`, since the project takes changes to one branch for now. One that already runs goes on: it can open a change if it was started with `--target` |

In the first three rows `ci` looks for its results once a second, whatever `ci.local.poll-interval` says.

If one of the left out programs still has a job that is not over, `serve` refuses in the first three rows and names the program. Nothing is lost. Do what the line says, or `kill` the job once the project opens again.

## Run the agents

The project's agents run in a process of their own too, the agents process. Each agent session gets an Apple container for itself. The process goes on while the project is down.

A post that names an agent asks it for a turn, as in [Summon your own agent](#summon-your-own-agent). While this process is not running, the question waits and is asked once it is back.

**Set up a chat only in a fresh project that you can throw away.** Its homes are then fresh too. A home is the files of one job's session.

- An older kalfa could run Claude's command as a plain harness of your own. It saved no mark that a home held Claude. This kalfa cannot know such a home.
- Never bring an old project, job or home into a chat.
- A row that ran Claude's command under an older kalfa keeps that command. A new program there would open the old files.
- Do not go back to an older kalfa with a project whose agent held a chat. The older one does not read the mark. It can open the home in any image and start another program in it.

No run has shown two things yet: that `container stop` ends a program that an earlier process left running, and that `container list` leaves a stopped container service stopped.

1. Get the image onto the project computer and take its digest, as [the image for a chat](../agents/claude/chat/README.md#build-it) says. **Claude Code starts only in the one image that was reviewed.** An image that you build from the same files is another one, and Claude does not start in it. The reviewed one is not published, so for now only a harness of your own starts in an image of your own.
2. Add these rows to `kalfa.toml`, with the name and the digest of your image. Each row of `[agents.harnesses]` is a program an agent may run as: its name, with no space, and its command inside the image. The version is in the path, so change both rows together. A process that finds no program at that path starts, and only the agent's own turn fails.

   ```toml
   [agents]
   image = "kalfa/claude-chat:0.109.1@sha256:DIGEST"

   [agents.harnesses]
   claude_code = ["/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp"]
   ```

   `agents.size`, `agents.cpus` and `agents.memory` say how much of the computer one session may use. Without them it is `20G`, `2` and `2G`.

3. Run `kalfa project configure` again with the new file, as above.
4. In a terminal of its own, run `kalfa project serve agents`, and expect state `ready` with the role `agents process`. It and the project may start in either order.

A line with state `waiting` says what its agents wait for, once: the project does not run, runs another version of `kalfa` or has not answered for a minute, the container service is down, or the image is not there. It goes on by itself, but for two of them. For another version, stop both and start them from the same one. For a service that stays down, the line says what to type. A line that something failed holds no more than that, since the reason could hold a prompt.

The process starts a container service that is down, as the build host does, over the folder in `containers.data` if you set one ([the data folder](#run-the-builds)). If the image seems to be gone, look at that folder before you build it again.

A second agents process for the same project is refused. So is a file that lacks a row or has a wrong one, with the name of the row.

Type `stop` to stop it. A turn that runs is cut, and its container stops. The session's files stay on this computer for the next start.

Before Claude Code starts, and again at each start and reopening of a session, the process checks the image and then the files in it. If one is not as reviewed, nothing of Claude starts, and a line with state `waiting` says so. Agents with other harnesses are not affected. Write Claude's command exactly as above: any other command that names Claude Code by its path in the image is refused at the start. A script that gets there in another way is not seen, and starts it without this check.

An earlier agents process may have left a session's container running. The process stops that container before it refuses Claude for the image: where the image in `agents.image` is not the reviewed one or is not in the container service, and where the session's volume is gone. The stop asks for no container service to start. Where it does not see the container stop, as when the service is down, a line says that the older program may still run. A question that waits tries the stop again by itself about once a minute.

No session of a chat is opened in an image that is not the reviewed one, since it holds what a person said. A turn of a chat that was cut there, or whose image is not in the container service or whose volume is gone, is ended only once the process sees the session's container stopped. Until then the turn stays open. The end of such a job keeps its files.

A session that a chat has started in stays a chat's until the home of its job is removed. The process saves that at the chat's start, before anything of the session is made or opened. Whatever its row in `[agents.harnesses]` says later, no other image opens it and no other program starts in it: put Claude's command back in that row to go on with it.

The process and the project read their rows only when they start. After a change to `kalfa.toml`, stop it with the others, run `kalfa project configure`, and start it again.

Every agent is started by its command alone, Claude Code always in a folder of its image, and speaks the Agent Client Protocol over its standard input and output. The process gives it no login yet.

## Name the rooms and who may use them

The table `[access]` names every room under `/public` and every right in it.

| Row                        | What it says                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository`               | The one repository the project works on                                                                                                                                                                               |
| `roles`                    | Groups of people and agents: an `id`, and `members` as `human:<id>` or `agent:<id>`                                                                                                                                   |
| `controls`                 | Whether people who may read and use a room may `pause`, `resume`, `stop` and `kill` its jobs                                                                                                                          |
| `[[access.rooms]]`         | One room: an `id` that never changes, a `path` whose last name may change, and either `follows = true` or the lists `read`, `write` and `use`. A list holds `human:<id>`, `agent:<id>` and `role:<id>`                |
| A control in a room        | That room's own rule, as `kill = { everyone = "deny", allow = ["human:b"], deny = ["agent:scout"] }`. `everyone` replaces the project's rule. Then the roles count, where an allow wins, and a rule for one name wins |
| `[[access.relationships]]` | A program's right, with `subject`, `relation` and `object`: to push branches (`pusher`), to queue changes (`queuer`), to publish a check (`checker`) or, for a script, to start its own steps (`step_runner`)         |

- A room that follows its parent has the parent's people and controls. Under `/public` that is every member.
- The project's own rooms, `/etc` and `/packs`, are not this file's. Every member may read them and use what the start file runs there. Nobody starts a job there from a room, or pauses, resumes, stops or kills one of those processes, whatever `controls` says.
- Nobody stands behind a line of the start file, so a script on such a line starts its own steps only with a row for it: `subject = "program:fabrika/sync_tickets"`, `relation = "step_runner"`, `object = "steps:fabrika/sync_tickets"`. The name is the script's place under `/packs`. Each script that it calls needs a row too. A line without its rows is refused, and the report holds each missing row. When a row is taken away, a script that already runs waits at the next `serve`, and goes on when the row is back. It waits in the same way for a grant that its start needs, and for its own version when a deploy leaves that out.
- The person whose command key runs the project owns every room, and always has read, write and use there. Only the project's own person can use a room with empty lists.
- An agent also needs its person in the list, by name or through a role. `serve` prints a line with state `idle` for an agent whose person is not there.
- A person or agent who has not joined may be named. The right waits for that id. `serve` prints them in a line with state `waiting`.
- Rooms under `/users` and `/private` are not this file's. The setup leaves them alone, and when `serve` changes a room it also prints how many there are, in a line with state `untouched`.
- A room cannot be removed, move under another room or follow its parent again. To close one, keep its row and empty its lists.
- An unknown key inside `[access]` is refused with its line. A misspelled table at the top of the file is not, because other packages own tables there. Compare the rooms that `configure` prints with the ones you meant.
- After an update of `kalfa`, a program's name in the project tree may still hold the older version. `serve` prints it with state `outdated`, and nobody can start it from a room by that name ([4237](https://github.com/kamp-us/tea-fabrika/issues/4237)). The start file still can, also when the program is a script. A script with a fault gets no name until it is corrected.

## Remove a lost laptop

Do this from another laptop that is connected. The lost one can be off. Each reply is still one JSON line. Its `say` holds the lines for the person.

| Input          | `state`     | What it does                                                                                           |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------------ |
| `computers`    | `computers` | Lists every computer that ever joined, with its number, person and date. A number is never used again. |
| `remove 2`     | `confirm`   | Says what would leave with computer 2. Nothing changes.                                                |
| `remove 2 yes` | `removed`   | This laptop signs the removal. The project computer checks it, then saves it. It can't be undone.      |

You remove your own computers from another of your own. The person who created the project may also remove a member's. Nobody else may, and nobody removes the owner's for them ([the owner's answer](https://github.com/kamp-us/tea-fabrika/issues/4218#issuecomment-7946398959)).

- `refused` changed nothing, and its line says why. `already` means nothing of it is left to take out.
- `waiting` means this laptop can't tell yet. Type the same line again.
- A removal takes out whatever of that computer is still in the project, also when the computer ended its own access with `revoke-self`.
- The agents that laptop's device key let in leave with it. If that key also let in another computer that is still in, or the project computer's own key, only the lost computer's key goes and the agents stay.
- A call still waiting for that laptop ends as `refused`, and its sender goes on. If the laptop had already taken the call but its answer never reached the project computer, the sender still reads `refused`.
- `connected now` is kept in memory. A laptop that fell asleep can still show it until its connection ends.
- An owner whose only laptop is lost can't use this. See [4216](https://github.com/kamp-us/tea-fabrika/issues/4216).

[The installed test](./src/Mini.integration.test.ts) uses loopback and a test preload to drop the first completion before restarting all three. It reads the names in B's saved journal and verifies that replay returns the first receipt without repeating the action. It also breaks, silences and slows A's link to check that `send` returns after a real reconnect and stays refused after removal. Then, in a second project, it removes a laptop that is off and restarts the project computer. The test cannot verify real network discovery, device permissions or the full [hardware rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3859).
