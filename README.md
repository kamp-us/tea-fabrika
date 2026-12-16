# voiceover-try

A throwaway test rig. It is not product code and will be deleted.

Question: what does the macOS VoiceOver screen reader say when it reads `fabsh-try.mjs`, a terminal
prototype that plays a scripted chat room and has a prompt at the bottom?

How it runs: a push to the `umut/try-voiceover` branch starts one job on a GitHub macOS runner. The job sets
the runner up for screen reader automation (the Guidepup setup action, pinned to one commit), installs
Guidepup at an exact version, then runs `drive.mjs`. The driver starts VoiceOver, opens Apple's Terminal on
the prototype in several modes, sends keys, and prints the phrases VoiceOver spoke after each step. The
job prints the whole spoken log at the end, also when the driver fails. It also writes `spoken-log.txt`.

Never run `drive.mjs` on a personal machine: it turns VoiceOver on and changes system settings.

Limits:
- It hears Apple's Terminal only, not any other terminal.
- VoiceOver on a runner has no real audio, only the text of what it would say.
- The log shows one "last phrase" at a time, so two phrases spoken very close together can show as one.
- The runner image and the Guidepup version decide whether VoiceOver can be driven at all.
- The job has no permissions and no secrets.
