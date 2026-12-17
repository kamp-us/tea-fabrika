# Everything is a computer, and each one keeps its own ledger

3460 gave every node the same base, yet the brain was still a machine apart, the hands were another, and one Ledger
held the whole project. So a person with no network could not run their own programs, and someone with no team had no
place to start. We decided on three lines. Everything is a computer (a browser tab, a Mac, a person, a team), and a
computer can have computers inside. Everything lives on one computer: it runs there, its history stays there, and that
computer decides what came first. Computers talk through the computer they are in, and messages wait there while the
other side is asleep. We chose this because one rule then holds at every size, from a tab in a Mac to a Mac in a team,
and nothing has to move when a person joins one. Plan 9 set out the same way, "to build a UNIX out of a lot of little
systems, not a system out of a lot of little UNIXes" ([its paper](https://9p.io/sys/doc/9.html)).

## Considered Options

- Computers connecting straight to each other, as Erlang's nodes do: not in the first version. Order between several
  computers still needs one of them to decide, and direct links are hard to build. Output that needs no order may go
  direct later.
- One Ledger for the whole project, as 3583 had it: dropped for a team's Ledger beside each computer's own. A person's
  own programs would stop with the network, and a person alone would have to move their Ledger to start a team.
- Brain and hands as two kinds of machine, as 3652 still said: dropped. A tab, a Mac and workerd can all decide what
  comes next, so the split was never the machine's.
- Linux as the base every computer shares: dropped for a JavaScript platform. A shell is something a computer may have.
- **Node**, the word 3460 took from OTP, Kubernetes and Ray: dropped for **computer**. It is an everyday word, and it
  does not clash with Node.js.

## Consequences

- **Brain and hands are kinds of work.** The test: if the computer dies halfway, can the work be rerun from its journal
  with the same result? Yes is brain work. No is hands work, since it touched files, a shell, a code host or a model.
- **No script names a computer.** A step runs where it lives. `use` runs a program on its owner's computer and never
  copies its code.
- **fabsh runs on the person's own computer.** What lives there works with no network.
- **A job waits when its computer goes quiet.** A person, or an agent acting for one, may move it. Nothing moves it by
  itself, because a sleeping computer looks the same as a dead one.
- A person's computers are mounted in a team's tree at `/users/<user>/computers/<computer>`. `~` is the person: all of
  their computers as one.
- The first build has one team computer, on workerd, and one Mac with a ledger of its own in a SQLite file. Several
  computers per person, a tab as its own computer, and sharing wait.
- The code says `Place` until a build ticket renames it, once, to computer.
- **Not built.** A process outside workerd dies when it sends with the link down, starts empty after a restart, and can
  take a name that is already live on another computer.

The full answer, with what ran and what it cannot tell us, is in [How do two nodes reach each other, and where does a
node that is not the brain keep its journals?](https://github.com/kamp-us/tea-fabrika/issues/3651#issuecomment-7804342239).
