---
summary: What a fresh session, a resumed conversation and a clean checkout can carry into a later job in the same room.
---

# What can the next job inherit?

For [a later job](https://github.com/kamp-us/tea-fabrika/issues/3771), **a clean folder proves little about privacy**.
In the [trial below](#offline-git-trial), a new worktree read a draft from a folder already removed and a commit
from one still kept. A new conversation can read saved memory too. Reopening an old one can start work before
the client sends a prompt.

Earlier live trials caught three different effects. In [two of three interrupted runs](https://github.com/kamp-us/tea-fabrika/blob/34d698d6798e6f13bbc001b299213c08537d480f/experiments/104-stages-on-tea-host.md#L263-L275),
an ask id based only on the prompt returned the old conversation's answer. The new conversation lacked the draft.
Adding the conversation id distinguished the asks. [Codex in a new process](https://github.com/kamp-us/tea-fabrika/blob/34d698d6798e6f13bbc001b299213c08537d480f/experiments/153-codex-through-acp.md#L150-L159)
remembered a word after both load and resume. [One clean finish](https://github.com/kamp-us/tea-fabrika/blob/34d698d6798e6f13bbc001b299213c08537d480f/experiments/178-lane-rehearsal.md#L280-L290)
removed the working copy and left Claude's transcripts folder behind.

## Before the first prompt

- **Conversation.** ACP v1 [creates a session](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx#L47-L83)
  with a unique id. If supported, [load](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx#L85-L136)
  replays the conversation to the client. [Resume](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx#L205-L258)
  restores it silently. Even `session/new` can [resume in Claude's adapter](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/v1/acp-agent.ts#L2064-L2077)
  if given `_meta.claudeCode.options.resume`.
- **Who asked.** [Agents](../../kalfa/agents/GLOSSARY.md#language) distinguishes askers. A
  [session list](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/v1/acp-agent.ts#L2553-L2582)
  can reveal titles and paths. A directory filter cannot distinguish two askers sharing a folder. The
  [Mac's rule](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955) keeps private files
  out of the shared Ledger. Separating owners alone leaves those two askers sharing the owner's readable files.
  ACP's [workspace roots confine a shell only with a sandbox](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx#L440-L457).
- **Work can start on open.** The Codex adapter [restores on both calls](https://github.com/agentclientprotocol/codex-acp/blob/39db6945183e308712631e1f2ecec94f2ce4139c/src/CodexAcpClient.ts#L838-L890).
  An idle Codex session can [start a turn for a restored active goal](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/ext/goal/src/runtime.rs#L419-L504)
  [within milliseconds of the response](https://github.com/agentclientprotocol/codex-acp/blob/39db6945183e308712631e1f2ecec94f2ce4139c/src/CodexAcpServer.ts#L1849-L1852).
  Claude's [query starts the CLI immediately](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/v1/acp-agent.ts#L11424-L11451).
  Claude Code documents [resume hooks](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L5375-L5376)
  and [restored goals](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L7067).
  This does not establish when Claude would bill.
- **A preview.** ACP [`session/options`](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-config-options.mdx#L561-L567)
  forbids resuming but permits starting a process. Claude's [probe allows managed hooks](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/claude-cli.ts#L102-L117).
  Showing only the asker's authorized saved facts needs no harness call. For a live preview or restore to precede
  [paid handoff](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672), the exact setup would
  have to prevent model work and actions until the authorized prompt, including hooks and automatic turns.
  An old [permission mode can survive](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/v1/acp-agent.ts#L10779-L10826).
  It cannot authorize the new job.

## Saved history and memory

ACP's [new session fields](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/schema.json#L6277-L6329)
have no standard switch for discarding history. These controls belong to the harness.

- Codex [`--ephemeral`](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/exec/src/cli.rs#L83-L93)
  skips saving session files. [`history.persistence = "none"`](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/core/config.schema.json#L2809-L2848)
  controls the history file. Enabled memory [draws from the Codex home](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/ext/memories/src/extension.rs#L46-L76).
  [`--no-read-memories`](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/exec/src/conversation_options.rs#L31-L57)
  skips that read for a fresh local prompt or review. Resume rejects this flag.
  [Saving new memories has its own setting](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/core/config.schema.json#L3453-L3456).
- Claude Code [shares auto memory across worktrees](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L12062).
  Its [`--no-session-persistence`](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L3603)
  and [`CLAUDE_CODE_DISABLE_AUTO_MEMORY`](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L207)
  address separate stores. Neither removes readable old files.

## Offline Git trial

Git 2.56.1 on Linux, 2026-12-20. The local `open` ref stands for a published change. `main` is the base for
a different ticket. Git can keep the clean worktree or recreate the same path at an explicit commit.
Claude's adapter [requires an existing directory](https://github.com/agentclientprotocol/claude-agent-acp/blob/37be4f3713172c663ab048485f34e683e117bdc7/src/v1/acp-agent.ts#L10864-L10883).
Recreating the path says nothing about whether a saved conversation survives.

The [host makes its own commit](../../kalfa/codehost/src/HostCommit.ts#L6-L14) under its account.
The [stand-in](https://github.com/git/git/blob/v2.56.1/Documentation/git-commit-tree.adoc#L22-L37) used the same
parent, tree and message with a different author and committer. The ids differed. The unpublished child
followed the local commit. [Counting commits](https://github.com/git/git/blob/v2.56.1/Documentation/revisions.adoc#L300-L305)
from the host id gave two, including the already published edit. Counting from the local id gave one.
Changing the dirty file's contents also left its status unchanged.

[Linked worktrees](https://github.com/git/git/blob/v2.56.1/Documentation/git-worktree.adoc#L68-L70)
have their own index and `HEAD` but [share objects](https://github.com/git/git/blob/v2.56.1/Documentation/gitrepository-layout.adoc#L36-L53).
[Ordinary status](https://github.com/git/git/blob/v2.56.1/Documentation/git-status.adoc#L15-L23) missed both the unpublished
commit and the ignored file. The trial printed ` M file`, `?? scratch`, `!! ignored`, then `passed`.

```sh
env -i PATH="$PATH" sh <<'TRIAL'
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export HOME="$tmp" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=trial GIT_COMMITTER_NAME=trial
export GIT_AUTHOR_EMAIL=trial@example.invalid GIT_COMMITTER_EMAIL=trial@example.invalid
git init -q -b main project
echo ignored > project/.gitignore
echo base > project/file
git -C project add .
git -C project commit -qm base
base=$(git -C project rev-parse HEAD)

git -C project worktree add -qd ../old "$base"
echo draft > old/file
git -C old add file
draft=$(git -C old rev-parse :file)
echo open > old/file
git -C old commit -qam open
local_id=$(git -C old rev-parse HEAD)
tree=$(git -C old rev-parse 'HEAD^{tree}')
head=$(GIT_AUTHOR_NAME=host GIT_COMMITTER_NAME=host git -C project commit-tree "$tree" -p "$base" -m open)
test "$head" != "$local_id"
test "$(git -C project rev-parse "$head^{tree}")" = "$tree"
git -C project branch open "$head"
test -z "$(git -C old status --porcelain --ignored)"
git -C project worktree remove ../old
test ! -e old

git -C project worktree add -qd ../kept "$local_id"
echo private > kept/file
git -C kept commit -qam private
private=$(git -C kept rev-parse HEAD)
test "$(git -C kept rev-list --count "$head..$private")" = 2
test "$(git -C kept rev-list --count "$local_id..$private")" = 1
touch kept/ignored
test -z "$(git -C kept status --porcelain)"
echo edit > kept/file
touch kept/scratch
before=$(git -C kept status --porcelain --ignored)
echo next > kept/file
test "$(git -C kept status --porcelain --ignored)" = "$before"
printf '%s\n' "$before"

git -C project worktree add -qd ../old "$head"
git -C project worktree add -qd ../other "$base"
test "$(git -C old rev-parse HEAD)" = "$head"
test "$(git -C other rev-parse HEAD)" = "$base"
test "$(cat old/file)" = open
test "$(cat other/file)" = base
for dir in old other
do
  test -z "$(git -C "$dir" status --porcelain --ignored)"
  test "$(git -C "$dir" cat-file blob "$draft")" = draft
  test "$(git -C "$dir" show "$private:file")" = private
done

git init -q -b main separate
git -C separate fetch -q --no-tags ../project refs/heads/open
test "$(git -C separate rev-parse FETCH_HEAD)" = "$head"
git -C separate checkout -q --detach "$head"
test "$(cat separate/file)" = open
git -C separate cat-file -e "$base"
for id in "$draft" "$local_id" "$private"
do
  test "$(echo "$id" | git -C separate cat-file --batch-check)" = "$id missing"
done
echo passed
TRIAL
```

## What this cannot tell us

A separate [fetch](https://github.com/git/git/blob/v2.56.1/Documentation/git-fetch.adoc#L18-L31) brought the expected
history here. The staged draft, local commit and unpublished child were absent.
A [local clone](https://github.com/git/git/blob/v2.56.1/Documentation/git-clone.adoc#L45-L59)
can copy unrelated objects. Git [does not guarantee privacy by ref](https://github.com/git/git/blob/v2.56.1/Documentation/transfer-data-leaks.adoc#L1-L9).
This trial covered local Git only. It leaves `@kalfa/git`, OS isolation and the behavior and cost of either
live harness on a recreated folder untested.
