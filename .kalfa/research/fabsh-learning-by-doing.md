---
summary: What a private failure can teach, which repairs change a workflow, and how to try a project’s own first lesson with two ordinary fabsh questions.
---

# A lesson that waits for you

Ada wants the project to ask her before it sends a change to Delivery. A valid file can still do the opposite. That makes this a useful [first lesson](https://github.com/kamp-us/tea-fabrika/issues/3779) and a hard [diagnostic](https://github.com/kamp-us/tea-fabrika/issues/3774).

## A repair that passes and takes away control

Remove the whole line forwarding `release merger.ready` in [the waiting flow](../../kalfa/fabsh/prototype/parser/flows/ready_for_me.fab). At 24:24 the question has no way to receive an answer. Three edits pass [the archived checker](../../kalfa/fabsh/prototype/parser/repairs.py).

| Edit                                              | What changes                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| Put back the line                                 | The two questions and both original input names return.                        |
| Write `continue merger.ready` instead             | Two questions again. A caller that answers with `release` has lost its way in. |
| Replace `? -> @merger.ready` with `@merger.ready` | Only one question remains. Review approval can send work straight to Delivery. |

Change the step name to `gate` and the copied repair now fails. Omit the input to answer a builder in [a file with no Delivery step](../../kalfa/fabsh/prototype/parser/flows/finish_review.fab) and the same error appears. A generic error cannot promise that this is about merging. A checker can identify the unanswered step. It cannot choose the policy.

[The Rust compiler guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html) separates a short primary message from supporting labels. [Rust’s suggestion types](https://doc.rust-lang.org/nightly/nightly-rustc/rustc_errors/enum.Applicability.html) distinguish a reliable edit from a plausible change of intent. [GOV.UK](https://design-system.service.gov.uk/components/error-message/) pairs what went wrong with the next thing the person can do. Use the submitted action in the first line. The same file can give a successful save with a warning and a refused start.

[The private reply trial](../../kalfa/fabsh/prototype/parser/reply.mjs) shows where it would wait, offers a concrete restoration only against an exact earlier copy and keeps the suggested edit separate from running. An old copy is evidence to show, never authority to restore. Without it, explain where to name a reply. Check access before showing source. A denied read cannot reveal the inner file. A late result for revision 7 cannot cover revision 8 or 9, even if 9 has the exact same text as 7. The file side must also check the current dependencies. A production screen can expand from the problem to the import and caller. A `#` post would disclose its contents to the room. Nothing about a private refusal asks for a post.

## A project can teach its own workflow

[Discord onboarding](https://support.discord.com/hc/en-us/articles/11074987197975-Community-Onboarding-FAQ) uses a member’s answers to tailor roles and channels. [Server Guide](https://support.discord.com/hc/en-us/articles/13497665141655-Server-Guide-FAQ) gives newcomers things to do there. Borrow the local welcome and useful actions. In Kalfa the lesson itself can be a file the team reviews and changes. Answering a practice question must never grant real permissions.

[Vim’s tutor](https://vimhelp.org/usr_01.txt.html#01.3) gives the learner an editable copy. [GitHub Skills](https://github.com/skills/introduction-to-github) puts the exercise in a repository the learner creates. Copy the work here too, with one catch. A room can contain real agents and reach real services. A copy of a script can still summon a process that outlives it. [Erlang’s supervision tree](https://www.erlang.org/doc/system/design_principles.html) distinguishes who looks after a worker from what work it handles. The [root program](../guidelines/programs/fabsh.md#the-seven-words) takes responsibility for a summon. Leaving a room ends no such responsibility. [Elm’s model, view and update](https://guide.elm-lang.org/architecture/) suggest drawing progress from the current question. Saving the answer and recovering external work remain the room’s job.

Try a project guide already listening for mentions in `/public/onboarding`. Show the audience first. Ada can post `# @guide I want to land my first change`. Let her open a practice room deliberately. Keep a direct way in if there is no guide. Save summoning a personal agent for the first time she needs one. Neither the spelling of a default agent program nor a special tutor command is assumed.

[The lesson](../../kalfa/fabsh/prototype/parser/project/.kalfa/etc/onboarding.fab) is an ordinary script with two hypothetical programs. One supplies a practice ticket. The other keeps the change, shows the approved title and releases that exact change in practice. The first answer writes a title. The second decides when to release. The workflow owns the pauses. Adding a pause for every bit of narration would teach the learner to approve without reading. Put a question only where a choice or a contribution changes what happens.

The archived checker accepts both questions and refuses a missing way to answer. Removing the second wait here makes an automatic loop from the change program back to itself. The checker cannot establish that releasing never emits another approval. It refuses the loop. The earlier delivery example has two different steps and passes. This is why a general suggestion to remove a question is a bad bet.

## Two people join

[Discord threads](https://docs.discord.com/developers/topics/threads) normally inherit channel permissions and private threads have more rules. [Kalfa’s child room](../../kalfa/fabos/GLOSSARY.md#language) follows its parent until given its own access. The name in its path makes no promise.

[The room trial](../../kalfa/fabsh/prototype/parser/welcome.mjs) compares three cases. A shared room collides on `t7`. Two child rooms separate the jobs. Inheriting access still exposes a saved practice file to Noor and a later reader. Only the third case gives the child its own access when it is created. The refusal is private in all three. A fresh post remains a fresh post after reconnect. Returning to the same work does not replace Ada’s version with the new one chosen for Noor.

Try limited rooms created by an authorized operation, with a project file and practice programs. Confidence 80%. The cost is providing and checking those rooms. Precreated rooms can test the idea before designing automatic setup. Confirm that the learner sees who can read the work. Real delivery and paid turns need to be unavailable to the exercise even if a file imports them. A child room alone cannot guarantee this. An onboarding flow need not have any power to grant access.

## What this cannot tell us

The trials check syntax, declared connections and sample state changes. They do not implement the two programs, grant access, send a mention, establish safe execution, restore a real run or test the experience with newcomers. Even a well-typed practice program could report the wrong title. Check the actual saved change against the approved version and learner before reporting success. Test a duplicate answer after reconnect, a changed title, revoked access and the absence of a tutor. A production guide that uses an agent would need an agreed payer and a way to recognize an earlier turn after a lost reply.
