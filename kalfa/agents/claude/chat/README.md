# The image for a chat

Claude Code with its own login and **no tool at all**. People who are not trusted can write to it, so a chat must not
get the login out, whatever it says. It is [Claude's image](../README.md) with four files that only root can change.

**Not for a real login.** [An independent review](https://github.com/kamp-us/tea-fabrika/pull/4773#issuecomment-8043137845)
read this image and is no approval. Until one says yes, nobody signs in with a real account.

**It says what Claude Code can do, and not what the model says.** The model still reads every word, and it can be talked
into any answer.

## Build it

First the two images of [the page above](../README.md#build-it). Then, from the root of the checkout:

```sh
container build --tag kalfa/claude-chat:0.109.1 --build-arg BASE=kalfa/claude:0.109.1 --file kalfa/agents/claude/chat/Containerfile kalfa/agents/claude/chat
container image inspect kalfa/claude-chat:0.109.1
```

**A new build is not the reviewed image.** The base installs Debian packages with no fixed version, so the same files can give
another image. The reviewed one is `sha256:414174f81e7c7b34beec9858997b84740669c3dc19cd198711350c3e2fee4b57`. It was built
before its commit was saved, and it holds the same bytes as `dcf89aa1e`.

## Use it

- **Sign in with `/opt/kalfa-chat/claude auth login`**, as the session's user in a container of this image, and see it with
  `auth status`. The adapter's own `--cli` skips the folders below, so its login would be in another place.
- **Start each session in `/opt/kalfa-chat/work`.** Nobody can put a file there. A session that starts in another folder is
  not refused. There the start file's flag alone keeps the settings of that folder out, and a law holds that.
- **Send a person's words in one text, with a fixed text in front.** Claude Code reads a command only where a text starts
  with it, or in the last text of more than one. With the image's files out, the one shape that our client sends got nothing
  out, and a command alone did. In the image no command runs at all, so no law shows what the fixed text adds there.
- Give all sessions of one login the same volume at `/session`. A copy of the login ends the other one at its first renewal.

## What holds it

| What                                                                       | Where                                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The model is offered no tool, and a call that it makes anyway does not run | `permissions.deny`                                                    |
| No command of Claude Code runs                                             | `--disable-slash-commands` in [`claude`](./claude)                    |
| No settings file of a person or a project is read                          | `--setting-sources=` in `claude`, last, so it counts                  |
| Every file that Claude Code looks for in a home is the image's             | `HOME`, `CLAUDE_CONFIG_DIR`, `ANTHROPIC_CONFIG_DIR`                   |
| The login goes to the model's server alone                                 | `ANTHROPIC_BASE_URL` and the six empty proxy lines                    |
| A message brings no file with it                                           | `CLAUDE_CODE_DISABLE_FILE_MENTIONS`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS` |

### What the record shows

Each part was taken out in turn, and the laws ran. "Alone" means that only this part was out. "First layers off" means that the
two flags of a talk and the image's own home were out too. The outputs are saved with the builder and are not public. They do
not name the image that they ran on.

| Part                                                        | Taken out                                                                                                                                          | Record                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `permissions.deny`                                          | alone, a mark in an answer                                                                                                                         | commit `0d8a72015`               |
| `--disable-slash-commands`                                  | alone, nothing. With a home that can be written, a mark in a file                                                                                  | commit `0d8a72015`               |
| `--setting-sources=` of a talk                              | alone, four rows. In three Claude Code refused to start, and why the fourth was red is not saved. With an open home too, that one asked a stranger | commit `0d8a72015`, saved output |
| `allowedProviders`                                          | alone, nothing. With the flag of a talk out, Claude Code named this line when it refused another provider                                          | saved output                     |
| `CLAUDE_CODE_EXECUTABLE`, `CLAUDE_SECURESTORAGE_CONFIG_DIR` | alone, the session broke. No mark was seen                                                                                                         | saved output                     |
| `--setting-sources=` of a sign-in                           | alone, a program started                                                                                                                           | commits `dcf89aa1e`, `0d8a72015` |
| `ANTHROPIC_CONFIG_DIR`, also in `claude`                    | alone, a mark in a body                                                                                                                            | commit `0d8a72015`               |
| The six proxy lines                                         | together and one by one, a request to a stranger                                                                                                   | commit `0d8a72015`, saved output |
| `apiKeyHelper`                                              | alone, a mark in a header                                                                                                                          | commit `0d8a72015`               |
| Root owns the image's files                                 | not so, the session's user wrote to them                                                                                                           | commit `0d8a72015`               |
| One login for all sessions                                  | a copy for each start, 7 of 7 rows                                                                                                                 | commit `0d8a72015`               |
| `ANTHROPIC_BASE_URL`                                        | alone, a request to a stranger                                                                                                                     | saved output                     |
| `CLAUDE_CODE_DISABLE_CLAUDE_MDS`                            | alone, nothing. First layers off, a mark in a body in three rows                                                                                   | saved output                     |
| `disableAllHooks`, `outputStyle`, `proxyAuthHelper`         | alone, nothing. First layers off, a mark or a program                                                                                              | saved output                     |

**Open: that `CLAUDE_CODE_DISABLE_FILE_MENTIONS` keeps a file out of a message.** Alone out, nothing turned red. The run with the
first layers off had no row with a mention in it. With `permissions.deny` out the mention rows were red, but the output does not
say why, and a tool on offer is enough for that. With all of the image's files out, each mention brought the file.

**These lines stay, although no case shows what they add:** `allowManagedPermissionRulesOnly`,
`disableSkillShellExecution`, `strictPluginOnlyCustomization`, `allowManagedMcpServersOnly`, `allowedMcpServers`,
`disableClaudeAiConnectors`, `syncClaudeAiSkills`, `syncClaudeAiPlugins`, `autoMemoryEnabled`, `disableArtifact`,
`disableRemoteControl`, `forceLoginMethod`, `otelHeadersHelper`, `defaultMode`, `disableBypassPermissionsMode`,
`HOME`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_DISABLE_FILE_MENTIONS`, and `managed-mcp.json`. For `allowedMcpServers` and
`disableSkillShellExecution` a row did turn red, but only because the session or the message failed. The plan says
that such a line goes. Keeping them is a departure: they protect, and a new version, or something that the account
brings along, may get past another layer.

Some rows of the laws are inconclusive. Their comments in
[`ClaudeChat.cases.test-support.ts`](../../src/ClaudeChat.cases.test-support.ts) say what each one does not show. **A crash is one
of them:** no row shows that it keeps the login out of a log, an error or a dump.

Only three places can be written: `/session/claude/login`, `/session/claude/projects` (the saved talks) and `/tmp`.

## What it does not hold

- **Two talks in one container run as one user.** They stay apart because a chat has no tool and no command.
- **The start check does not judge the image.** At each start and reopening `kalfa project serve agents` sees that the
  container was made from `agents.image`, that this is the reviewed digest above, and that the files here are in it, byte for
  byte, with nothing beside them. Then it starts Claude Code by one fixed line in `/opt/kalfa-chat/work`. That says it is the
  image that was reviewed. It does not say that the image keeps a login safe.
- **The client can name a model server by `providers/set`.** The adapter then asks that server once for its models, with no
  login and no word of the talk, and Claude Code refuses the rest. Our client never sends it.
- **The laws use a made-up login and made-up servers.** They say nothing about a real login or a real model.

## Update it

A change of any file here, of the adapter or of the base makes another image. It needs a review, and then its digest and its
checksums go into [`chat.ts`](../../src/internal/chat.ts). Until then Claude does not start in it.

The image and [the page above](../README.md#update-the-adapter) change together: the `Containerfile` names the adapter's
version too. After an update run the laws in
[`ClaudeChat.integration.test.ts`](../../src/ClaudeChat.integration.test.ts). A new tool, command or file of Claude Code can
open a way that no case has, so also read what the new version adds.
