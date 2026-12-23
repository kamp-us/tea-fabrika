---
"@kalfa/os": minor
---

An app can run processes of its own beside the project. The third argument of `runCommand` names them, each under the word a person types: `{ builds: buildProcess }` makes `kalfa project serve builds`. The fourth names what a person can end by its id: `{ build: cancelBuild }` makes `kalfa project cancel build BUILD`. Each gets the approved place, and starts only on the files that `kalfa project configure` saved. It starts, stops and dies apart from the project. A project that was set up before this needs `kalfa project configure` once more, also when nothing changed. This project's own `kalfa` has both commands: the first runs the jobs of `ci` in containers and says why one waits, and the second ends a build with the build host up or down.
