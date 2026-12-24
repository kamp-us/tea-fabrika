---
"@kalfa/agents": minor
"@kalfa/container": minor
---

Claude Code starts for a project's agents only in the image that was reviewed. A row `{ chat: true }` of `harnesses` in `@kalfa/agents/mac` stands for it and names no program: before each start and each reopening the container has to be made from the selected image, that has to be the reviewed one, and the chat's own files have to be in it, with nothing beside them. Then Claude Code starts by one fixed line. A refusal by image first stops the container that the session has already, and makes none. Every other harness starts as before. `kalfa project serve agents` refuses any other command that names Claude Code by its path in the image; a script that gets there in another way is not seen. `@kalfa/container` starts a container only when the tool says that it was made from the image of its spec, and has a new call: `stop(spec)` stops the container of that name and makes, starts and removes nothing.
