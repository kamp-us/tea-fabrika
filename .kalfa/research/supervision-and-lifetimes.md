---
summary: Who keeps work running, what survives a restart, and who may act in Erlang/OTP, systemd, Orleans and Cloudflare Durable Objects.
---

# Who keeps work running, and who may act?

An [OTP supervisor](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/system/doc/design_principles/sup_princ.md#supervision-principles)
starts, watches and stops even a child it will never restart. In systemd, a
[user's services can outlive a login](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/loginctl.xml#L186-L195).

## Erlang/OTP

- The supervisor uses the id to identify a [child specification](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/system/doc/design_principles/sup_princ.md#child-specification)
  in its own list. It restarts a `permanent` child even after a normal exit and a `transient` child only after
  an abnormal exit. It never restarts a `temporary` child. If the supervisor dies, its replacement loses the
  [children added while it ran](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/system/doc/design_principles/sup_princ.md#adding-a-child-process).
- A supervisor can [shut down the group](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/system/doc/design_principles/sup_princ.md#automatic-shutdown)
  when the last child marked significant finishes on its own. By default it stays up. If it exceeds its
  [restart limit](https://github.com/erlang/otp/blob/d7a1f7dd393ae7aa3ff1c86885d73fc75220fc7a/system/doc/design_principles/sup_princ.md#maximum-restart-intensity),
  it stops all its children and itself.

## systemd

- The [system manager](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/user@.service.xml#L34-L60)
  starts a manager per user. Login sessions have separate scopes. With
  [lingering](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/loginctl.xml#L186-L195),
  the user manager starts at boot and stays after logout.
- A system service can [run as a different user](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/systemd.exec.xml#L715-L732).
  The manager checks the caller's [permission to start or stop a unit](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/org.freedesktop.systemd1.xml#L2081-L2089)
  separately.
- A [one-shot service](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/systemd.service.xml#L1786-L1819)
  normally goes inactive when its command finishes. Another start runs the command again.
  [Automatic restart](https://github.com/systemd/systemd/blob/c6c5f6a6e928cc7d1e58efe0b45861cd3b495d61/man/systemd.service.xml#L917-L952)
  can cover failure. It never follows a clean one-shot exit or a deliberate service stop.

## What survives a restart?

- Orleans can unload an idle actor (a grain) and [activate it under the same identity](https://github.com/dotnet/docs/blob/2d34b400015cabfe3d235bea13c7bbb4cf009506/docs/orleans/overview.md#L133-L137)
  on the next call. [Without retries](https://github.com/dotnet/docs/blob/2d34b400015cabfe3d235bea13c7bbb4cf009506/docs/orleans/implementation/messaging-delivery-guarantees.md#L15-L24),
  a message arrives once or never. Retrying can deliver the same message twice.
- A Cloudflare Durable Object [loses its in-memory state when it hibernates](https://github.com/cloudflare/cloudflare-docs/blob/1dba1e2ea668bec7d4a6c51884e296541140a8a0/src/content/docs/durable-objects/concepts/durable-object-lifecycle.mdx#L54-L62).
  The next event runs its constructor again. An [alarm handler runs at least once](https://github.com/cloudflare/cloudflare-docs/blob/1dba1e2ea668bec7d4a6c51884e296541140a8a0/src/content/docs/durable-objects/api/alarms.mdx#L124-L131).
  If it keeps throwing an uncaught error, Cloudflare retries up to six times. Another run then needs a new alarm.

## What kalfa has settled

- [Each program counts its own restarts](../decisions/0007-otp-supervision-per-program.md). A
  [flow's restart](../guidelines/programs/fabsh.md#endings-questions-and-notices) leaves its steps alone.
  An ordinary step ends when its own restarts run out.
  For a shared project service or the root program, a person can
  [approve one attempt](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7862666045)
  for that process and failed pid. The process [keeps its id, arguments and journal](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861794802).
  [Kalfa recovers the room's flow](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863302347)
  without asking a member to restart it.
- [Handing a process to the root](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)
  leaves its starter unchanged. With no input behind an action, a
  [project start file](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)
  gives the program only its own permissions. A profile line acts for the person whose profile it is.

## What this cannot tell us

These manuals describe other systems. [Whether a profile schedule runs after logout](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)
remains open in kalfa.
