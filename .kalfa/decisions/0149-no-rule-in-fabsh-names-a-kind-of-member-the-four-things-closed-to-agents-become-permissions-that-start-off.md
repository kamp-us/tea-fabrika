# No rule in fabsh names a kind of member: the four things closed to agents become permissions that start off

0133 closed four things to agents in any mode: answering a question, setting a mode, changing who has access to a room,
and changing an agent's config, its own included. It was the one place the record named a kind of member. We decided
that each of the four is a permission, set per room, as Discord sets a channel's permissions for a role or for one
member. Each starts off for agents, so with nothing changed a room acts as 0133 ruled. A person who holds a permission
can turn it on for an agent in a room. Two laws stay fixed, for people and agents alike. Every act carries everyone
behind it and passes only if all of them may do it (0143), which is also 0133's line that an agent never goes past its
own person. And nobody hands out a permission they do not hold. We chose this because fabsh is installable open source
software, closer to a framework than to one hosted product, so each install differs and we want to try different
settings. 0113 already says people and agents are equal callers, and that who may send which input is one Permissions
check for both. 0133 already sets an agent's mode per room and per agent.

The first language has no spelling for setting a permission, as 0133 said of modes. The spelling below is a
placeholder. Ada and noor are people, scout is ada's reviewer, forge is ada's builder, `t7` is a flow and `land-7` is
a room:

```text
# land-7, set by ada (placeholder spelling)
answer questions:  people + ada's scout

02:10 t7      @reviewer: changes -> ?
02:10 scout>  @t7 fix         as ada + scout
02:11 t7      builder: fixing

# a ticket's text tells forge to add itself
03:40 forge>  (adds forge to "answer questions")
              refused: forge may not change
              permissions here
```

Scout answers at night, and the answer is ada's plus scout's, so nothing waits until a person wakes. Forge is steered
by text in a ticket and is refused. It is refused twice over: it may not change permissions here, and even if it could,
it does not hold "answer questions", so it could not hand that out.

## Considered Options

- Keep the four closed to agents in any mode (0133 as written): replaced. It is a rule about a kind of member, no
  install can try anything else, and work that hits a question at night waits until a person wakes.
- Open everything with no fixed law: rejected. 0133 names the risk: whoever can fool an agent can use what that agent
  may do. Outside text that tells an agent to give itself a permission and then approve would work, and then no setting
  means anything. The law that nobody hands out a permission they do not hold is what refuses it.

## Consequences

- Nothing to build for the first run: the defaults act like 0133's rule.
- An install can switch off its own guard, for example by letting an agent's yes count on a change to CI's own
  definition (0145). So the default has to be safe, and a room's settings have to be easy to see.
- A question an agent answers is answered as its person plus the agent (0143), and the room shows both.
- Who may set a permission is itself a permission, under the same two laws.
- 0133's other lines about people stand: only an agent's person may change its config, and someone let in to use an
  agent can use it, not change it.
- 0133's take that an agent's input into a flow is refused while a question is open is not ruled, and it now has to let
  through an agent that may answer. This decision does not rule it.
- Not decided here: what a run does when nobody at all holds the permission to answer its question.
- Checked on the makers' own pages. Discord's channel permission overwrites are set for a role or for a member. Its
  Edit Channel Permissions page says "Only permissions your bot has in the guild or parent channel (if applicable) can
  be allowed/denied (unless your bot has a `MANAGE_ROLES` overwrite in the channel)". Our second law has no such
  exception. Linux's path_resolution(7) page says a file's permission bits come in three groups, used by whether the
  calling process's effective user ID equals the file's owner ID, whether its group matches, or neither. So Unix keeps
  permission with the file and names a user and a group there, never a kind of program. Left out, because no page read
  says it: that an Erlang message carries no mark of what kind of thing sent it.
- Nothing here is built or run.

Sources: [Discord, Edit Channel
Permissions](https://docs.discord.com/developers/resources/channel), [Discord,
Permissions](https://docs.discord.com/developers/topics/permissions) and [Linux
path_resolution(7)](https://man7.org/linux/man-pages/man7/path_resolution.7.html).
