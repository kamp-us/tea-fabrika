# Skills say what good looks like; tools hold the hard lines

On 2026-11-29, in the sev0, the owner decided that our skills and agent tooling work the way the skills we took from
upstream do (wayfinder, to-tickets, grilling): they say what good looks like and trust the agent to get there. A hard
line is held by a real tool (GitHub, CI, lint, the merge queue), not by a rule an agent must remember. An incident
teaches a lesson; it does not earn a permanent rule. A new rule in a skill or script names what no tool can hold, or
it is not added.

We chose this because the rules written one per bad night kept firing where they did not fit, and each cost a round
the owner had to debug: a landing check that made a pull request merge main and rerun every test after a docs-only
change on main, a freeze loop that had to be restarted every two hours, a review verdict that had to start with fixed
words to get past a filter, and a 641-line lead skill. The other option, keeping every rule and adding exceptions, makes
the skills longer each time something goes wrong.

## Consequences

- A delete pass follows, starting with the lead, sev and sev-commander skills and the sev scripts. It is measured in
  lines removed.
- Where a rule goes, the tool that holds its line is named in the same pull request.
