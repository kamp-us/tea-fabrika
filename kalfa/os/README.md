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

## Use the running terminals

Type one line at a time on the named computer. Each line gets a JSON reply. Wait for the result before the next line. A temporary outage leaves the local program running. After `online`, wait for `sync` to report `synced` before relying on the connection.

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

Type `# hello` and press Enter to post. `/public` is the only room a new project has. The other laptop shows earlier posts when it opens the room. To get new ones, press Page Up, then `j` to join. They can take about ten seconds to appear. A post that someone else made after you opened the room and before you joined does not appear. Open the room again to see it.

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

Copy `fabrikalfa/app/dist/kalfa` and check its digest as above. It needs no checkout, and one copy serves any number of projects. The project computer also needs Git 2.38 or newer.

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

`kalfa.toml` is a reviewed file. Its installer names the commit it was read at, `COMMIT` below, and its SHA-256, which `shasum -a 256 kalfa.toml` prints.

1. Run `kalfa project configure start.fab kalfa.toml COMMIT SHA256`. It first says in one line for each room who may read, write and use it. Then expect `saved` and the repository's name. It copies both files and makes an empty Git repository in the project's private folder. It gives nobody a right yet. A setup that was cut short is finished by running it again.
2. Run `kalfa project serve`. It applies the approved file before anything starts, and prints one line with state `room` for each room that it made or changed, as it was saved. Then it prints one line with state `program` for each line of the start file, then `ready`. A started program shows `started` and its process id.
3. Kill the `kalfa` process, then run `kalfa project serve` again. Expect the same id, now `running`, and no `room` line.

A project keeps its repository for good. The start file and the rows of `kalfa.toml` may change: stop `kalfa`, run step 1 again with the new commit and SHA-256, and the next `serve` applies the difference and starts each new name once. A refused line of the start file shows its reason and does not stop `serve`. A missing setting, such as `ci.jobs`, stops it before anything starts. So does a copy that is not the approved one.

## Name the rooms and who may use them

The table `[access]` names every room under `/public` and every right in it.

| Row                        | What it says                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository`               | The one repository the project works on                                                                                                                                                                               |
| `roles`                    | Groups of people and agents: an `id`, and `members` as `human:<id>` or `agent:<id>`                                                                                                                                   |
| `controls`                 | Whether people who may read and use a room may `pause`, `resume`, `stop` and `kill` its jobs                                                                                                                          |
| `[[access.rooms]]`         | One room: an `id` that never changes, a `path` whose last name may change, and either `follows = true` or the lists `read`, `write` and `use`. A list holds `human:<id>`, `agent:<id>` and `role:<id>`                |
| A control in a room        | That room's own rule, as `kill = { everyone = "deny", allow = ["human:b"], deny = ["agent:scout"] }`. `everyone` replaces the project's rule. Then the roles count, where an allow wins, and a rule for one name wins |
| `[[access.relationships]]` | A program's right to push branches or to queue changes, with `subject`, `relation` and `object`                                                                                                                       |

- A room that follows its parent has the parent's people and controls. Under `/public` that is every member.
- The person whose command key runs the project owns every room, and always has read, write and use there. Only the project's own person can use a room with empty lists.
- An agent also needs its person in the list, by name or through a role. `serve` prints a line with state `idle` for an agent whose person is not there.
- A person or agent who has not joined may be named. The right waits for that id. `serve` prints them in a line with state `waiting`.
- Rooms under `/users` and `/private` are not this file's. The setup leaves them alone, and when `serve` changes a room it also prints how many there are, in a line with state `untouched`.
- A room cannot be removed, move under another room or follow its parent again. To close one, keep its row and empty its lists.
- An unknown key inside `[access]` is refused with its line. A misspelled table at the top of the file is not, because other packages own tables there. Compare the rooms that `configure` prints with the ones you meant.
- After an update of `kalfa`, a program's name in the project tree may still hold the older version. `serve` prints it with state `outdated`, and nobody can start it from a room by that name ([4237](https://github.com/kamp-us/tea-fabrika/issues/4237)). The start file still can.

How long a program that dies waits before each new start is the setting `project.restart-after`.

[The installed test](./src/Mini.integration.test.ts) uses loopback and a test preload to drop the first completion before restarting all three. It reads the names in B's saved journal and verifies that replay returns the first receipt without repeating the action. It also breaks, silences and slows A's link to check that `send` returns after a real reconnect and stays refused after removal. The test cannot verify real network discovery, device permissions or the full [hardware rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3859).
