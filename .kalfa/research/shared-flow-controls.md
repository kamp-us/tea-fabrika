---
summary: What one answer can authorize in a shared fabsh flow, where automatic limits fail, and what two readers can inspect, confirm and copy after a restart.
---

# How far can one answer take a shared flow?

**One accepted answer can lead to several paid turns.** In the [landing example](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L36-L52),
the third request for changes asks for fresh notes. The resulting fix can push, fail CI, get another fix,
pass CI, reach review and eventually reach Delivery. Each request for changes refills the CI allowance.
The review edge stays at two uses. The [third and fourth requests in the experiment](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/run/sequence-trace.txt#L10-L18)
both asked for an answer. A separate [paid turn to decide how to answer](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672)
can cost money even if another reply wins.

This note reports evidence for [shared controls](https://github.com/kamp-us/tea-fabrika/issues/3636) on [the first run](https://github.com/kamp-us/tea-fabrika/issues/3464), checked 2026-12-20.
The [delegation decision](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864718783) covers one run by default or a standing instruction for
one agent, room and kind of question until withdrawal. It leaves permissions and the agent's mode alone.
The [sender rule](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969) still checks everyone behind the answer, including the agent and its person.
[Progress 4](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864740893) leaves the spelling of program annotations open.
The trials below set no product limit and add no language.

## Which decision can carry forward?

- **One answer.** [The prompt and the receiving flow](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864450958) keep the question the
  person began answering. An old draft cannot answer a later question with the same words. A caller can rename
  `fix` to `repair`. The [checker follows the destination](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/decisions/3684-a-script-must-leave-a-way-to-answer-each-question.md)
  through the caller. The [older mixed example](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/landing/ask_builder.fab#L7-L22) used `fix`
  both when the builder got stuck and when review requested changes. The [simulation](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/run/sequence-trace.txt#L55-L71)
  refused each reply on the other question. The public input name alone cannot distinguish those two reasons for asking.
- **One tool or one call.** The [OpenAI Agents SDK for Python](https://github.com/openai/openai-agents-python/blob/b8b429e430d56c197226cf22c2b541f41e01981f/docs/human_in_the_loop.md#L49-L63)
  distinguishes a call id from a decision for later uses of a tool. Saved run state preserves those decisions.
  A decision for a specific call wins over a changed default. A [nested agent's request](https://github.com/openai/openai-agents-python/blob/b8b429e430d56c197226cf22c2b541f41e01981f/docs/human_in_the_loop.md#L3-L9)
  appears on the outer run. The [scope depends on the tool](https://github.com/openai/openai-agents-python/blob/b8b429e430d56c197226cf22c2b541f41e01981f/docs/human_in_the_loop.md#L63-L73).
  For example, two agents sharing approval state can inherit the same persistent shell approval by type and name,
  even with different executors. This is a decision to allow a tool. In fabsh, [delegation](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/kalfa/fabsh/GLOSSARY.md#L192-L200)
  asks an agent to decide.
- **One human decision.** The [Codex CLI](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/app-server/README.md#L1-L20) can require a fresh human decision for
  a matching command even with automatic review or prior approvals. Its experimental app-server request includes a
  unique approval id and the command. Pending prompts can return on reconnect. No capable connection at request
  time means rejection. This example separates an unattended review from a step reserved for a person.
- **What gets counted.** The [Claude Agent SDK for Python](https://github.com/anthropics/claude-agent-sdk-python/blob/a1ee24436e8d3e16ef8ae070d48df18142621372/src/claude_agent_sdk/types.py#L2790-L2805)
  calls `can_use_tool` only for calls that reach a permission prompt. Other rules can already have allowed a call.
  Its [turn and dollar limits](https://github.com/anthropics/claude-agent-sdk-python/blob/a1ee24436e8d3e16ef8ae070d48df18142621372/src/claude_agent_sdk/types.py#L2679-L2689) count conversation turns and check the
  query's spend respectively. Neither measures how many fix questions a flow accepted. [In fabsh](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L410-L431),
  automatic loops need a cap even through called scripts. The [replacement builder case](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865217292)
  separates the first two automatic fixes from later delegated answers.

## Who can turn on help for a job?

**A project edit could raise Ada’s allowance if an ordinary setting counted as her consent.**
[Kalfa’s loader](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/kalfa/config/src/SettingGroup.ts#L226-L230) takes the nearest repo value ahead of the user value for a setting both files can set.
[The settings guide](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/patterns/settings.md#L41-L46) excludes approvals and changing state. In the [start file design](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642),
a project line in `.kalfa/etc/start.fab` starts a program with its own permissions. Ada stands behind the lines in
[`profile.fab`](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/kalfa/fabsh/GLOSSARY.md#L28-L31). [Asking Scout to handle fixes](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864718783) can cover `t7` alone or stand for later jobs in `land-7`.
Neither instruction grants permission.

- **Claude Code** lets a team [share permission rules](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L13913) but [ignores `auto` and `bypassPermissions`](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L7927)
  as defaults in `.claude/settings.json` and `.claude/settings.local.json`. A [`PreToolUse` hook](https://github.com/anthropics/claude-agent-sdk-python/blob/a1ee24436e8d3e16ef8ae070d48df18142621372/examples/hooks.py#L243-L253)
  can match `Write`. [A deny rule wins over its allow](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L11677). Claude Code also [fixed a case](https://github.com/anthropics/claude-code/blob/2e0468c387578a14e6f5facb759beb661cccb7cb/CHANGELOG.md#L9377)
  where a repo could approve its own MCP servers for `claude mcp list` and `get`.
- **Codex** [skips untrusted project settings](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/config/src/loader/project_trust_tests.rs#L61-L87). [Trust comes from outside the project](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/config/src/loader/README.md#L24-L50).
  For supported keys, session overrides outrank enabled project settings, which outrank user settings.
  [Command rules](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/execpolicy/README.md#L92-L95) take the strictest match. A [`PermissionRequest` hook](https://github.com/openai/codex/blob/1d85c8498f0ec53d9ecc61c38b000ac4c001e604/codex-rs/hooks/src/events/permission_request.rs#L1-L15)
  can allow, refuse or leave the decision to normal review. Any matching refusal wins.
- **GitLab** [saves the pipeline configuration](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/yaml/_index.md#L341-L343), limits [typed overrides](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/jobs/job_inputs.md#L22-L34) to one job and checks
  [who may start it](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/jobs/job_control.md#L153-L161) separately. [A manual job can be optional](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/jobs/job_control.md#L35-L54). Retrying a job
  [keeps the included files](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/yaml/_index.md#L205-L210) and [creates a new job](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/jobs/_index.md#L343-L360). On [ordinary cancellation](https://github.com/gitlabhq/gitlabhq/blob/d7b9a6176ab4e279465ba3ee09922cde2b74de47/doc/ci/jobs/_index.md#L398-L411), the running
  command can finish and `after_script` still runs.

**A case to try.** Scout starts deciding. Ada withdraws, then logs in with an old profile.
[Scout’s turn still counts](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7881916697). [Forge cannot start a paid fix](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7881831829) under the withdrawn instruction.
The examples leave open how to distinguish a stale profile line from a fresh request for help.

## What does a person agree to?

[The program describes direct actions and the flow follows the saved steps and edges](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864718783).
The same builder in a flow with no route to Delivery can still spend and push. In `land` the
[reviewer's approval can lead to `@merger.ready`](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L39-L52). [Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681)
checks the current commit and qualifying reviews on GitHub. A fix answer supplies neither that review nor
a guarantee that the change will merge. A [shared process pause](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L524-L550) can be cleared by another authorized member,
and a change already queued may still land. The [personal hold](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7837068256) is a separate question.

A comparison from GitHub Actions shows why the scope matters. A reviewer [selects the environments](https://github.com/github/docs/blob/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/content/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments.md#L19-L29)
on one workflow run. Approval lets the job proceed once other protection rules pass. It can then use environment
secrets. [One of the listed reviewers suffices](https://github.com/github/docs/blob/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/content/actions/reference/workflows-and-actions/deployments-and-environments.md#L24-L30). Preventing self-review and
[disallowing administrator bypass](https://github.com/github/docs/blob/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/content/actions/reference/workflows-and-actions/deployments-and-environments.md#L73-L77) are separate settings. This controls a job
that references an environment. It says nothing about who can merge a change through another route.

## What can someone inspect after a lost reply?

A [team request](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450) has an issuing process id and a send id. A new prompt on
a replacement device can look up a team request without knowing that number. Two identical lines can be two
requests. The receipt establishes that the inbox kept one. The [record of the route taken](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425)
connects an event to the edge, the send and the step taking the work. The [turn record](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672)
distinguishes a running turn, a saved result, confirmed interruption and uncertainty. Silence leaves the outcome
unknown. A final automatic fix can still be running while the [edge has no uses left](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L413-L427).

Three comparisons show the limits of each kind of evidence.

- [Erlang/OTP](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/lib/stdlib/src/gen_server.erl#L1389-L1407) lets the requesting process wait again after `wait_response` times out.
  [`receive_response`](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/lib/stdlib/src/gen_server.erl#L1500-L1523) abandons the reply on timeout when the server node supports
  aliases. Both require the original caller. Neither operation gives another process a durable lookup.
- [Temporal](https://github.com/temporalio/documentation/blob/dddd1f24f3deb3bfb27c9a68f6d930370df96a59/docs/encyclopedia/event-history/event-history.mdx#L14-L18) reconstructs state from saved events after a worker crash.
  [Queries](https://github.com/temporalio/documentation/blob/dddd1f24f3deb3bfb27c9a68f6d930370df96a59/docs/encyclopedia/workflow-message-passing/workflow-message-passing.mdx#L46-L54) can read completed workflows without adding history. A caller can
  [find an in-progress Update by id](https://github.com/temporalio/documentation/blob/dddd1f24f3deb3bfb27c9a68f6d930370df96a59/docs/develop/typescript/workflows/message-passing.mdx#L360-L375). [Update ids](https://github.com/temporalio/documentation/blob/dddd1f24f3deb3bfb27c9a68f6d930370df96a59/docs/encyclopedia/workflow-message-passing/handling-messages.mdx#L118-L130)
  suppress duplicates within one Workflow Run. Continuing as a new run leaves this check to workflow code.
  [A rejected validator check](https://github.com/temporalio/documentation/blob/dddd1f24f3deb3bfb27c9a68f6d930370df96a59/docs/encyclopedia/workflow-message-passing/handling-messages.mdx#L149-L158) can tell the caller about a refusal while
  leaving no record in the workflow. A history alone cannot then explain that refusal.
- [GitHub CLI](https://github.com/github/docs/blob/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/content/actions/how-tos/monitor-workflows/view-workflow-run-history.md#L37-L81) lets a reader list recent runs, pick a run without typing its id,
  show its steps, then request one job's full log. Here the [rules for following work](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425)
  apply to the route, counts and summaries for each reader. A [private refusal](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh-screen.md#L189-L201)
  stays with its sender. [The shared Ledger](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/decisions/1878-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md#L25-L31)
  cannot keep a second copy of that private text secret from a member who can read it.

A [new room edge starts live](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863418222). An existing edge can catch up.
A pass before the new edge and a pass after it can therefore leave different histories under the same current
diagram. A [script must cover declared events](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L410-L416) even if none occurred in the example.
Five successful jobs with no CI failure cannot show how a script handles one. The
[proposal to compare a script against room history](https://github.com/kamp-us/tea-fabrika/issues/3636) has this limit even with a complete history.

## What fits at the prompt?

[The approved screen](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh-screen.md#L160-L180) holds waiting questions above the prompt. Tab steps through them and Enter
submits the line. For a spending question, the amount is the last part to go as the pane narrows.
[Printed rows stay fixed and folding waits](https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7794284086). The earlier
[terminal demo](https://github.com/kamp-us/tea-fabrika/blob/4c23f520d5296f579f0149a4c06a441dd159555d/fabrika/prototype/fabsh-try/fabsh-try.mjs#L1-L20) predates that decision.

**Reproduce the old demo.** From a checkout of `4c23f520d5296f579f0149a4c06a441dd159555d` in a real terminal,
use Node 26.13.0 and start with 36 columns and 12 rows.

```sh
NO_COLOR=1 node fabrika/prototype/fabsh-try/fabsh-try.mjs live --fast --stop=18 --color=tokens
```

Wait for both questions. Press Tab then Enter. Let `t7` finish, press Tab, and read the waiting row and
`@t8 raise` before pressing Enter. Press Enter and read the result. Exit with Ctrl+D. Repeat at 100×28.
Try both sizes again with `NO_COLOR` unset, omitting `NO_COLOR=1` from the command. Compare the terminal
output up to Enter with what follows. Both color settings gave the same result after stripping control sequences.
The demo draws [waiting rows](https://github.com/kamp-us/tea-fabrika/blob/4c23f520d5296f579f0149a4c06a441dd159555d/fabrika/prototype/fabsh-try/fabsh-try.mjs#L141-L150) from the action, who else can answer, age and count.
It omits both amounts there. The [script](https://github.com/kamp-us/tea-fabrika/blob/4c23f520d5296f579f0149a4c06a441dd159555d/fabrika/prototype/fabsh-try/fabsh-try.mjs#L73-L82) puts the new amount only in [the result sent after acceptance](https://github.com/kamp-us/tea-fabrika/blob/4c23f520d5296f579f0149a4c06a441dd159555d/fabrika/prototype/fabsh-try/fabsh-try.mjs#L242-L248).

| Size   | Before Enter on the raise                            | After Enter                             |
| ------ | ---------------------------------------------------- | --------------------------------------- |
| 36×12  | Neither amount appeared anywhere.                    | The result ended at `budget raised t…`. |
| 100×28 | `$20` appeared earlier in the log. `$40` was absent. | `$40` appeared for the first time.      |

**Can completion cover the question at Enter?** [S19](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh-screen.md#L386-L402) allows the completion list to take
the place of the waiting rows. The [later demo](https://github.com/kamp-us/tea-fabrika/blob/473ba124c61ce03cf5174bec515bd8b8771232c5/fabrika/prototype/fabsh-try/fabsh-try.mjs#L11-L29) has this setting. In a checkout of
`473ba124c61ce03cf5174bec515bd8b8771232c5` use the same Node version and both sizes above. Start fresh for
each case. Wait until both questions have arrived.

```sh
node fabrika/prototype/fabsh-try/fabsh-try.mjs live --fast --stop=18 --color=off --list=over --open=tab
```

1. Type `@t7` and a space, press Tab, then type `fix`. Before Enter, the live area showed only `fix  (1)`
   and `land-7> @t7 fix`. Enter sent the fix. The [scripted result](https://github.com/kamp-us/tea-fabrika/blob/473ba124c61ce03cf5174bec515bd8b8771232c5/fabrika/prototype/fabsh-try/fabsh-try.mjs#L140-L144) included a merge.
2. Change `--list=over` to `--list=below` and repeat. The [placement code](https://github.com/kamp-us/tea-fabrika/blob/473ba124c61ce03cf5174bec515bd8b8771232c5/fabrika/prototype/fabsh-try/fabsh-try.mjs#L295-L305)
   kept `? <tab> @t7 fix` visible above the prompt with the list below.
3. Use `--list=over --open=all`. Type `@t8 r`, then `aise`. The list hid the waits at the partial word.
   At `@t8 raise`, the question returned with neither amount on its row. With `--list=below` the waiting
   area remained visible through typing. [Automatic completion](https://github.com/kamp-us/tea-fabrika/blob/473ba124c61ce03cf5174bec515bd8b8771232c5/fabrika/prototype/fabsh-try/fabsh-try.mjs#L449-L469) closes the list on an
   exact single match. The list opened by Tab stayed open. Both sizes gave the same result.

These tests checked the terminal output, with no accessibility measurement.

[W3C's guidance on consequential submissions](https://github.com/w3c/wcag/blob/e0c2d3bcfe0d5f8c2275ab9ba6b1e72094d2d885/understanding/20/error-prevention-legal-financial-data.html#L12-L39) describes confirming, correcting or
reversing a submission. It explicitly leaves everyday document saves outside the need for repeated confirmation.

**Selection and original text can differ.** [xterm.js copies selected text](https://github.com/xtermjs/xterm.js/blob/196f7bca6f8c60137c8ee7dbfdbb7859c5b2fe7b/src/browser/Clipboard.ts#L35-L41).
Its [ordinary selection](https://github.com/xtermjs/xterm.js/blob/196f7bca6f8c60137c8ee7dbfdbb7859c5b2fe7b/src/browser/services/SelectionService.ts#L228-L261) joins wrapped rows and replaces nonbreaking spaces.
[VS Code's automatic mode](https://github.com/microsoft/vscode/blob/efda38e70c05a91a89e6d8261990aa2463b935bd/src/vs/workbench/contrib/terminalContrib/clipboard/browser/terminalClipboard.ts#L38-L61) leaves bracketed paste to the shell. Without it,
a single line followed by a blank line loses the final newline so the person can review before Enter.
The [multiline warning](https://github.com/microsoft/vscode/blob/efda38e70c05a91a89e6d8261990aa2463b935bd/src/vs/workbench/contrib/terminalContrib/clipboard/browser/terminalClipboard.ts#L63-L91) previews at most three lines and cuts each at
30 UTF-16 code units. The first 30 characters of this [explicit answer](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864450958)
end just before the notes. To reproduce the collision, run this in Node.

```js
const prefix = '@t7 fix --answer q42 --notes "';
const clip = (text) => text.slice(0, 30);
console.log(prefix.length, clip(prefix + 'test old flag"') === clip(prefix + 'test new flag"'));
```

This printed `30 true`. It tests the preview length only. A selection of `ps`, a line including the
[`#` that makes it a post](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh-screen.md#L140-L151), and an entire private history have different boundaries.
The [copy cases](https://github.com/kamp-us/tea-fabrika/issues/3636) test whether copying one exposes anything from the others.

## Two reruns and a counterexample

**Existing fixtures.** At the repo root with both commits available, Python 3.12.14, Node 26.13.0,
Git and tar, this reads the two archived trials without switching branches. The
[landing graph](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/run/sequence.ts) used simulated events. The
[proposal trial](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L33-L47) used both in-memory cases and temporary SQLite files.

```sh
python3 - <<'PY'
from pathlib import Path
from subprocess import check_call, check_output, run
from tempfile import TemporaryDirectory

graph = '67ee3bd1047087455ed33e30b432c52ee5ed1e33:kalfa/program/prototype/flow-run'
edges = 'a5eb743e454d0557feb161ed836187b562793d9f:.kalfa/research/room-recovery/proposals'
with TemporaryDirectory(dir='.') as tmp:
    for folder in (graph, edges):
        tree = check_output(['git', 'archive', folder])
        run(['tar', '-xf', '-', '-C', tmp], input=tree, check=True)
    result = check_output(['node', 'run/sequence.ts'], cwd=tmp)
    assert result == Path(tmp, 'run/sequence-trace.txt').read_bytes()
    print('Full landing trace matched')
    check_call(['python3', 'check.py'], cwd=tmp)
PY
```

The full trace matched byte for byte and all 16 proposal tests passed.

- [`explicit_after.fab`](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/landing/explicit_after.fab#L15-L24) uses the
  [current review edge](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L39-L45). [Two automatic fixes](https://github.com/kamp-us/tea-fabrika/blob/67ee3bd1047087455ed33e30b432c52ee5ed1e33/kalfa/program/prototype/flow-run/run/sequence-trace.txt#L10-L18)
  were followed by two questions. The flow refused the reply from review three on review four. The simulation reached 16
  builder fixes including the CI failures and the two manual answers. This measures one path.
- With [an unchecked confirmation](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L194-L215), an already connected review received two requests.
  Checking the change left one. A post and an unrelated connection left an approval usable.
  When [two proposals each offered a second review](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L333-L352), the first installed a second edge
  and the next reported a change. Swapping authors at the same count also changed the comparison.
- [Adding and removing an edge](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L284-L298) left the active set unchanged. Comparing that set alone
  put the removed edge back. [Exiting before and after commit](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L153-L175) left an open question and
  a saved decision respectively. On [retry after a removal](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L216-L236), the saved decision stayed
  available without restoring anything. In [12 races](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/proposals/check.py#L353-L381) two approvals competed with one
  completion and at most one check followed. In the separate CI case only the later pass reached review.

**Existing Ledger checks.** At [the revision read here](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/package.json) with workspace dependencies installed,
the following command passed 280 tests. They include [rolling back quota charges on refusal](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/kalfa/ledger/src/laws/admissions.test-support.ts#L334-L371)
and [checking a resend before charging](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/kalfa/ledger/src/laws/admissions.test-support.ts#L472-L499).
The [Ledger decision](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/decisions/1881-admissions-join-as-a-list-and-run-on-every-entry.md)
places those checks inside the append. These are Ledger tests. They do not exercise delegation.

```sh
nice -n 15 pnpm exec vitest run kalfa/ledger/src/SqliteLedger.node.test.ts kalfa/ledger/src/MemoryLedger.test.ts
```

**Counterexample only.** Suppose a run has room for one delegated answer. Two hypothetical branches,
`left` and `right`, share that allowance. The first trial forces both to read before either writes.
The second puts each read and write in one transaction. The third starts empty, withdraws an instruction,
then gives the same instruction again under a new version. In this toy example a reply has only a question
and an instruction version. Each decision reopens the file. Run with Python 3.12.

```sh
python3 - <<'PY'
import sqlite3, tempfile
from contextlib import closing

with tempfile.TemporaryDirectory(dir='.') as tmp:
    def open_db():
        return closing(sqlite3.connect(tmp + '/one-run.db', isolation_level=None))
    def used(db):
        return db.execute('SELECT count(*) FROM answers').fetchone()[0]
    def save(db, q, version):
        db.execute('INSERT INTO answers VALUES (?, ?)', (q, version))
    def decide(q, version):
        with open_db() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM answers WHERE q=? AND v=?', (q, version)).fetchone():
                return 'already saved'
            if (version,) != db.execute('SELECT v FROM instruction').fetchone():
                return 'changed'
            if used(db):
                return 'full'
            save(db, q, version)
            db.commit()
            return 'saved'

    with open_db() as a, open_db() as b:
        a.executescript('CREATE TABLE answers(q TEXT PRIMARY KEY, v INTEGER);'
                        'CREATE TABLE instruction(v INTEGER); INSERT INTO instruction VALUES (1);')
        free_a, free_b = used(a) == 0, used(b) == 0
        if free_a:
            save(a, 'left', 1)
        if free_b:
            save(b, 'right', 1)
        print('separate checks', used(b))
        a.execute('DELETE FROM answers')

    print('together', decide('left', 1), decide('right', 1))
    with open_db() as db:
        db.execute('DELETE FROM answers')
        db.execute('UPDATE instruction SET v=NULL')
    print('withdrawn', decide('q3', 1))
    with open_db() as db:
        db.execute('UPDATE instruction SET v=2')
    print('reissued', decide('q3', 1), decide('q3', 2))
    print('reopened', decide('q3', 2), decide('q4', 2))
PY
```

Both separate checks saw room for one and together saved **two**. Checking and saving together gave `saved full`.
The withdrawn instruction gave `changed`. After reissue, the old reply and a new one gave `changed saved`.
After reopening, repeating the reply to `q3` and trying `q4` gave `already saved full`.
A single on/off flag would have had the same value before withdrawal and after reissue. The example uses a
version to distinguish them. It does not decide whether a later instruction covers an earlier question.

## H. Where would a draft script first act differently?

With [two CI failures](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/run.ts#L206-L212), changing [the cap](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/land.fab#L21-L25)
from three to one changed the launch estimate from 15 to 9 sends through capped edges. At `a1` the cap
display differed but all three scripts requested the same fix. **The first different action came at `a2`,
with `$4` spent in the simulation.** The [original](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/trace.txt#L77-L150) requested another fix.
One draft stopped. The other opened `@ci: failed -> ?`. Only the original reached `a3`, spent `$7` and landed.

The [old parser](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/parse.ts#L63-L70) accepted a bare `?`. [Today's grammar](https://github.com/kamp-us/tea-fabrika/blob/1fbf143452234d1879b641213080a3a7b8bcb2ca/.kalfa/guidelines/programs/fabsh.md#L473-L486)
requires an answer destination. Each run starts fresh with [in-memory processes](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/run.ts#L150-L177)
and [scripted outcomes](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/fakes.ts#L15-L30). None replays saved room history. An unanswered question
leaves the next commit unknown, so the comparison cannot establish a `$3` saving or a later merge.

From the repo root with workspace dependencies installed, Node 26.13.0 and Python 3.12, this changes only a
temporary copy. The original section matched all 74 lines. Both drafts printed `BROKE` on all three original
checks and exited zero. Those [checks](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/run.ts#L206-L212) expect two automatic fixes, a cap at two of
three and three CI checks. The [runner records the verdicts](https://github.com/kamp-us/tea-fabrika/blob/ca0db74663a4d08c85e7c01deb47c427fff5fd29/kalfa/program/prototype/flow-run/run.ts#L139-L146) in the trace.

```sh
python3 - <<'PY'
from pathlib import Path
from subprocess import check_output, run
from tempfile import TemporaryDirectory

tree = 'ca0db74663a4d08c85e7c01deb47c427fff5fd29:kalfa/program'
with TemporaryDirectory(dir='kalfa/program') as tmp:
    data = check_output(['git', 'archive', tree, 'package.json', 'src', 'prototype/flow-run'])
    run(['tar', '-xf', '-', '-C', tmp], input=data, check=True)
    folder = Path(tmp, 'prototype/flow-run')
    script = folder / 'land.fab'
    original = script.read_text()
    stop = original.replace('max 3 per', 'max 1 per', 1)
    ask = stop.replace('then -> stopped!', 'then -> ?', 1)
    for variant in (original, stop, ask):
        script.write_text(variant)
        out = check_output(['node', 'run.ts', 'failed-twice'], cwd=folder, text=True)
        case = out[out.index('══ 2.'):out.index('══ every check')]
        if variant == original:
            assert case.splitlines() == (folder / 'trace.txt').read_text().splitlines()[76:150]
        print(case)
PY
```

## What this cannot tell us

The local trials never charged a provider, queued a real change, or ran two laptops. The small counterexample
orders two writes by hand and reopens a file. The proposal fixture exits child processes before and after a commit.
Neither proves how often an outside service acted. The counterexample omits authorization, a full send id,
answer contents and the cost of thinking before replying. The old demo says nothing about accessibility or
a future terminal wrapper. The evidence chooses no delegation limit, withdrawal policy, personal hold,
layout or new command for [shared controls](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864740893).
