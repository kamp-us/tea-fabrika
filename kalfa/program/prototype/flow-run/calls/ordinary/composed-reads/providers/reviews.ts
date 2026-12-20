import { type ChangeRequest, CodeHost, Read } from "@kalfa/codehost";

export const readReviews = (id: ChangeRequest.ChangeRequestId) =>
  CodeHost.CodeHost.use((host) => host.get(Read.Read.reviews(id)));
