---
"@kalfa/fabsh": minor
"@kalfa/os": minor
---

`disconnect @ci: passed -> @reviewer.check` removes a connection somebody typed in the room. Whoever holds `use` on the room may type it. From the moment the project saved the line, the room chooses nothing more for that connection, and an old line that comes again never brings it back or removes a newer one. `disconnect` alone lists what is connected, each as the line that removes it. A line whose field map or limit differs is refused and says what differs. The room says who connected and who disconnected each line, and when a connection has ended because somebody behind it lost access. A joined laptop types and reads the same. `disconnect` is now a reserved word, so no program can be started by that name. A connection from a source that has finished is refused with the code `finished`, and a joined laptop now reads why.
