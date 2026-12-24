---
"@kalfa/agents": minor
"@kalfa/container": patch
---

Claude Code starts for a project's agents only in the image that was reviewed. A row `{ chat: true }` of `harnesses` in `@kalfa/agents/mac` stands for it and names no program: before each start and each reopening the container has to be made from the selected image, that has to be the reviewed one, and the chat's own files have to be in it, with nothing beside them. Then Claude Code starts by one fixed line. Every other harness starts as before. `@kalfa/container` starts a container only when the tool says that it was made from the image of its spec.
