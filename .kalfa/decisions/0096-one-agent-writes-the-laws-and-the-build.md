# One agent writes the laws and the build

On 2026-11-29 the owner merged the tests step and the build step: one agent writes a pull request's laws and then its
product code, in separate commits, the laws first, each law with its plant seen red. Plan, this step and the review each
run on Opus at medium effort. This walks back the owner's rule of 2026-11-08 that a step agent never writes another
step's code or tests. We chose this because every handoff between a test writer and a builder cost a round (a send back,
a resume, a second worktree read) while the separation bought little the review and the guard check do not already
check. The laws-first commit order keeps the one thing it bought: a law is seen red before the code that greens it, and
`stepcommit.sh` still refuses a build commit that holds an exam path.

## Consequences

- A fix round after a review resumes the same laws-and-build agent, which keeps its context, in place of a new fix
  agent. The reviewer is a fresh agent that wrote none of the code, and the same reviewer is resumed for the recheck,
  so nobody grades their own work.
- A review sends a law fault back as `send build`, since one agent owns both.
