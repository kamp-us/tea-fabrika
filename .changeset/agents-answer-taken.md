---
"@kalfa/agents": minor
---

An agent's step takes its answer also when the agent is not up at that moment. A step that runs again after a restart is over before its agent is up, so its answer was dropped and nobody sent it again. `Host.authorize` gets `"taking"` for these checks. An answer that is not this step's is still refused.

A change of the settings that opened its session and was refused before the harness heard of it leaves the job as it was, also after a restart. Before, every later prompt of that job was refused once the process had started again.

Call `takeUp` before the process takes any request, not after. A request that comes first gets a prompt that waits behind an earlier turn refused for good.

A `retire` whose caller goes away before it is done still ends every session of the agent. Before, one that was cut while the first container stopped left the others running for good, also in a paid turn.
