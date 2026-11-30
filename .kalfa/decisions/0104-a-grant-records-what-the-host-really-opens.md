# An access grant records what the host really opens, and the permission check covers all of it

A host's own permissions can be coarser than Code hosting's eight actions. On GitHub, opening and closing a change
request are one permission, a ref rule and a host setting are one, and every write also reads. So each host says what
it really opens for an ask, its `gives`, before it is asked. The app's permission check runs on that whole set: an ask
is refused unless the asker is allowed every action in `gives`. The grant and its record carry `gives`, and the grant
laws (N1 to N4) hold against `gives`, not against the asked actions. We chose this because a grant must say which
actions it really opens (the glossary's **Action**), and the bot must never hold an action nobody allowed.

The core holds the rule itself: the app's proof carries the actions it allowed beside its object, and the grant dies,
never asking the host, unless they cover `gives`. This keeps decision 0057's one check per repository: the one check
now names its actions too. A rule that lived only in the app's code could drift.

## Considered Options

- Run only the grant laws that do not compare actions on a coarse host: rejected, because then nothing checks that
  the GitHub grant opens what it says.
- Let `codehost.grant.wider` stand in for a coarse host: rejected, because that setting is for a host that gives more
  than its own rule says, and turning it on would let any extra action through unchecked.

## Consequences

- An asker who may open a pull request but not close one cannot get a GitHub grant to open it. That holds until
  GitHub can narrow a token more finely.
- A host that gives exactly what is asked, such as `/memory`, has `gives` equal to the ask, so nothing changes for it.
- Found and settled on https://github.com/kamp-us/tea-fabrika/issues/2662. The owner chose `gives` and the check on the whole set; putting the actions on the proof was the chief of staff's call, open to the owner.
