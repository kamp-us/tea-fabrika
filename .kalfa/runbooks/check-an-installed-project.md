---
summary: Check an installed kalfa project on two real Macs, one commit at a time, and read what each result means.
---

# Check an installed project on two computers

The check builds the commit you have checked out, puts it on two Macs, sets up a throwaway project with two people, types
at real room prompts, and reads what is there. It is for a change that the tests on one computer cannot show: a real
network, a real terminal, a restart. A person starts it. CI never does
([4739](https://github.com/kamp-us/tea-fabrika/issues/4739)).

Today it covers a room, a ticket and a restart of the project. The conversation with an agent comes later.

## You need

- Two Macs on one private network. This one runs both receivers and the prompts. The other is the project computer.
  The owner of each has said yes.
- `ssh` to the project computer without a password, under a name in your own `~/.ssh/config`.
- The Node version in this repo's `package.json` on both. On the project computer a login shell has to find it
  (`ssh <name> 'zsh -lc "node --version"'`).
- `tmux` on this Mac.
- A clean checkout of the commit, after `pnpm install --frozen-lockfile`.

It needs no login and no model, and it costs nothing. If Apple's `container` is installed on the project computer, its
service has to be up. The check refuses if it is down, and it never starts it: that service is one for the whole Mac. It
looks for the tool where a login shell there finds it, and in `/usr/local/bin`. A tool in another place is not seen.

## Start

From the root of the checkout:

```sh
KALFA_CHECK_PROJECT=<name> pnpm --dir fabrikalfa/app run check:installed
```

| Variable                  | What it is for                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `KALFA_CHECK_PROJECT`     | Needed. The name of the project computer in your `~/.ssh/config`.                        |
| `KALFA_CHECK_ADDRESS`     | Its private address, if the one it reports is not the one to use (a VPN, a second card). |
| `KALFA_CHECK_ANSWER_WAIT` | How long one question may take. `180 seconds` if you leave it out.                       |
| `KALFA_CHECK_FORCE_STOP`  | `agents`, and nothing else. No step uses it yet.                                         |

## Results

Each step prints one line. After the first step that does not pass, no other starts.

| Result               | What it means                                    | What to do                                                                           |
| -------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| passed               | It was looked at and was there                   | Nothing                                                                              |
| the product is wrong | It was looked at and was not there               | File it with the last line and the screen that is shown                              |
| the check stopped    | It could not look: `ssh`, a tool, an open prompt | Count it on [4739](https://github.com/kamp-us/tea-fabrika/issues/4739) and repair it |
| not run              | An earlier step stopped                          | It proves nothing. Run again after the repair                                        |

The last line is made to be pasted. The printed text has no name, address, account or home folder of your computers.

```text
installed check · <commit> · 9 passed · 0 wrong · 0 not run · the check did not stop
```

## Clean up

A run that passed removes its own files. One that did not keeps them, so you can look, and prints the line that removes
them:

```sh
KALFA_CHECK_CLEAN=<run> pnpm --dir fabrikalfa/app run check:installed:clean
```

The files are in `~/.local/share/kalfa-check/<run>` on both computers. The clean-up closes open prompts by typing, and
removes only the folders that carry that run's mark. If a program of the run still runs, it removes nothing and shows
the process. If something else has the name of the run on the project computer, it says so and removes nothing. The
check never ends a program by force on your Mac: type `stop` at it, or close it yourself.

## After a change of the check

Commit first: the check refuses a checkout with changes, also in its own laws. Then run them by hand, on a Mac. They
use a second home on the same Mac in place of the project computer:

```sh
pnpm --dir fabrikalfa/app run check:installed:box
```

With `tmux` there, they also make one whole run. One law sends a real signal, to a process that it started itself on
this Mac. It is skipped unless you put `KALFA_CHECK_FORCE_STOP=agents` in front. The laws in `TwoComputers.test.ts` run
in every pull request.

## What it does not show

Two people on two laptops, a window of Terminal, a computer that sleeps, and passkeys.
