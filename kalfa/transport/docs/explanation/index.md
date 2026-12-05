# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them away
from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About a socket as one more stage](./about-a-socket-as-a-stage.md): the central idea. A socket sits in a chain of
  stream stages like any other, the format is a service, and the socket is Effect's own, so the package writes no socket
  code and keeps nothing between frames.
- [About a gateway that sleeps](./about-a-gateway-that-sleeps.md): why the gateway is four calls and not a base class,
  why a connection's note lives in the socket and not in memory, and why the gateway never keys on a socket.
- [About never showing a frame](./about-never-showing-a-frame.md): why errors, spans and logs hold no frame, and why
  Transport carries the hello's proof without reading it.
