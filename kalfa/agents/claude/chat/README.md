# The image for a chat

Claude Code with its own login and **no tool at all**. People who are not trusted can write to it, so a chat must not
get the login out, whatever it says. It is [Claude's image](../README.md) with four files that only root can change.

**It says what Claude Code can do, and not what the model says.** The model still reads every word, and it can be talked
into any answer.

## Build it

First the two images of [the page above](../README.md#build-it). Then, from the root of the checkout:

```sh
container build --tag kalfa/claude-chat:0.109.1 --build-arg BASE=kalfa/claude:0.109.1 --file kalfa/agents/claude/chat/Containerfile kalfa/agents/claude/chat
container image inspect kalfa/claude-chat:0.109.1
```

## Use it

- **Sign in with `/opt/kalfa-chat/claude auth login`**, as the session's user in a container of this image, and see it with
  `auth status`. The adapter's own `--cli` skips the folders below, so its login would be in another place.
- **Start each session in `/opt/kalfa-chat/work`.** Nobody can put a file there. A session that starts in another folder is
  not refused. There the start file's flag alone keeps the settings of that folder out, and a law holds that.
- **Send a person's words in one text, with a fixed text in front.** This is a part of the fence. Claude Code reads a
  command only where a text starts with it, or in the last text of more than one.
- Give all sessions of one login the same volume at `/session`. A copy of the login ends the other one at its first renewal.

## What holds it

| What                                 | Where                                                                 | What it closes                                                                       |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| No tool                              | `permissions.deny`                                                    | The model is offered nothing, and a call that it makes anyway does not run           |
| No command                           | `--disable-slash-commands` in [`claude`](./claude)                    | `/heapdump` wrote the whole memory, with the login, into the home                    |
| No settings of a person or a project | `--setting-sources=` in `claude`, last, so it counts                  | Hooks, servers, styles, helper programs                                              |
| A home that only root can change     | `HOME` and `CLAUDE_CONFIG_DIR`                                        | Every file that Claude Code looks for in a home                                      |
| An empty folder of profiles          | `ANTHROPIC_CONFIG_DIR`                                                | A profile can name the login's file as its sign-in, and another server to send it to |
| The model's server, and no proxy     | `ANTHROPIC_BASE_URL` and the six proxy lines                          | The login in a request to somebody else                                              |
| No file in a message                 | `CLAUDE_CODE_DISABLE_FILE_MENTIONS`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS` | `@` with the login's path, and the same in a memory file                             |

[`managed-settings.json`](./managed-settings.json) has more lines than this table. They are a second layer: today one of the
rows above closes the same thing first. A line there costs nothing, and a new version may move one of the others.

Only three places can be written: `/session/claude/login`, `/session/claude/projects` (the saved talks) and `/tmp`.

## What it does not hold

- **Two talks in one container are one user to the kernel.** No chat has a way to read the other's saved talk. A program that
  somebody gets to run there could, and could read the login too.
- **`providers/set` reaches the server that it names.** The adapter asks it for its models, once, with no login and no word
  of the talk. Claude Code then refuses it. Only the client can send that, and ours does not.
- **Nobody has a way to write a settings file from a chat.** The laws put such files there as root. They hold for the day
  that somebody finds a way.

## Update it

The image and [the page above](../README.md#update-the-adapter) change together: the `Containerfile` names the adapter's
version too. After an update run the laws in
[`ClaudeChat.integration.test.ts`](../../src/ClaudeChat.integration.test.ts). A new tool, command or file of Claude Code can
open a way that no case has, so also read what the new version adds.
