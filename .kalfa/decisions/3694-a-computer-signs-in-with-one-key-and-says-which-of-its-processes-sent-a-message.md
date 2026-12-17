# A computer signs in with one key and says which of its processes sent a message

fabsh and the agents' sessions live on a person's own computer (0161), and that computer has one link out to the team's.
Until now each client signed in with a key of its own, and the Ledger refused a key of kind `hands`, with no reason on
record (0076). We decided that a computer signs in once, with one key of kind `computer`, which replaces the kind
`hands`. The computer stamps each message with the process's sender. The computer it connects to checks that stamp, and
takes only the person the key acts for or one of that person's agents. We chose this because there is one link to sign
in and one key to take out, and because separate keys on one machine protect nothing while no sandbox sits between
them: a process can read every file its person can.

```text
ada's mac signs in to acme, with the mac's key

  @t7.fix    from ada           taken
  pushed     from ada + forge   taken: forge is ada's agent
  @t7.fix    from noor          refused: noor is not this mac's person
```

## Considered Options

- A key for each client on the computer, as before: dropped. It means several sign-ins over one link, and an agent could
  read its neighbor's key anyway.
- Keeping the kind `hands`: dropped. Hands is a kind of work (0161), and the same computer also runs fabsh, which is
  not that work.

## Consequences

- **The team takes the computer's word on which process wrote something,** within one person. The rule that a run's
  builder and reviewer are two agents (0148) leans on that word. No computer can speak for another person.
- **A `computer` key may open the Ledger's logs and read every stream,** as every other signed-in client may (0076),
  since fabsh has to follow a room. A message still goes through the kernel's door (0162), never as a plain append.
- **With no sandbox, an agent can use its computer's key,** and so send as its person. 0072 already names this limit
  for the `kalfa` command. An act that must be a person's own asks for a passkey (0073).
- Taking the key out cuts off the whole computer at once: fabsh and every agent on it.
- The first build keeps the key in a file only its person can read, the file store of 0074. The keychain store waits.
- The `kalfa` command keeps its own key (0072), and an agent that dials in on its own keeps a key of kind `agent` (0054).
- **Not built.** The code still says `hands`, and `signIn` in `kalfa/identity/src/MembershipLedger.ts` still refuses it.
  No way in for a message from another computer exists in `kalfa/` yet.

The full answer is in [What is the hands node for the first run?](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955).
