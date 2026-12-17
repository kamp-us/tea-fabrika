# A reply from a linked GitHub account can answer a flow question

A person should be able to answer a flow's question where they see it. When we verify that a reply came from a
member's linked GitHub account, we treat that member as the sender of the answer and apply the same permission checks
as in fabsh. Software using the account can answer too, so an act that requires a passkey proof still needs one for
that exact message.

## Consequences

- Tracker can report a comment as an event ([3618](3618-power-no-person-has-is-granted-to-one-program-and-a-process-nobody-started-has-only-its-programs-lines.md)).
  Only a clear answer to the particular open question can become the flow's input. Ordinary discussion stays on the
  ticket. A comment gives Tracker no general right to send commands.
- Identity looks up [the site's account id](1788-an-outside-account-is-linked-by-authorizing-our-app.md) and its
  current link. A name in the text proves nothing. The member must still belong to the project and may answer only
  where permitted. Everyone known to be behind the message still counts (3617, 3630).
- Only the first valid answer settles that question. A late answer from GitHub cannot answer a later question,
  even if the flow name is the same.
- A [passkey proof covers one message](1911-a-passkey-only-approves-and-its-approval-covers-the-body.md). Linking
  an account supplies no such proof and admits no client key. A comment alone cannot supply the person's review
  required for changes to CI (3625, 3628).

For example, a member picks a camera view on the issue. If a pick in fabsh already settled that question, the
second pick changes nothing. If the action requires a passkey proof, the comment alone leaves the question open.

The [sender in code](../../kalfa/identity/src/Sender.ts) describes clients and agents today. The first build still
has to carry the checked account and member through the flow. This decision settles whose answer it is. It leaves
the spelling of the reply and how to verify delivery to the Tracker design.

[What is Tracker's protocol as a program, with GitHub's issues as its first backend?](https://github.com/kamp-us/tea-fabrika/issues/3511)
