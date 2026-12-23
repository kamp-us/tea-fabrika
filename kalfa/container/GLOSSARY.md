# Containers

Programs run apart from this computer, each in a container of its own. The words are those of Apple's `container`
command: container, volume, network, image, exec. It knows no session and no build. Those are Agents' and CI's.

## Language

**Container service**:
Apple's background program that keeps the containers, volumes and images of one account, all in one **data folder**. After
a restart of the Mac it does not run until somebody starts it.
_Avoid_: daemon, apiserver, container system

**Data folder**:
Where one **container service** keeps everything. A service over another one knows none of it.
_Avoid_: app root, store, home

**Guest**:
A running container that passed the **start test**, with what it takes to run programs inside it. It ends with the
open that gave it, or with the `ready` of a keep.
_Avoid_: VM, box, sandbox, worker

**Start test**:
The check, made on every start, that a program in the container could reach this computer before the **rules** and is
refused by them after, and that the **filter** refuses it a vsock channel. Without a passed one there is no **guest**.
_Avoid_: health check, probe, self test

**Rules**:
The firewall rules root loads inside a container on each start. They close this computer, its networks and all other
containers to the **agent's user**, and leave the public internet open. They are gone when the container stops.
_Avoid_: policy, sandbox profile, network settings

**Filter**:
What Linux checks at each system call of the **agent's user**. It refuses vsock, the direct channel to this computer,
which the **rules** do not see. It is a file in the image.
_Avoid_: sandbox, seccomp profile, policy

**Agent's user**:
The one user every program of a **guest** runs as. It has no rights and no way to get any.
_Avoid_: worker account, root

**Limit on processes**:
The most processes and threads the **agent's user** may have at once in one container. Root is not held to it.
_Avoid_: quota, ulimit, pids

**Setup**:
What a container was created with, kept on it as a label. A container with another setup is made again on the same
volume.
_Avoid_: config, version

**Start**:
One start of one container, from its **start test** until it stops. It has a name of its own, which a caller may save. A
restart is another start.
_Avoid_: run, session, boot

**Job**:
The one program that a **start** may be kept for. It goes on without the process that asked for it.
_Avoid_: task, build, command

**Keeper**:
The small root program that starts a **job** and holds its result, where the **agent's user** cannot reach it.
_Avoid_: supervisor, shim, agent
