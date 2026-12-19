// The author names the operation. There is no address in the call.
import { type Ready, watchRequest, watchReviews } from "./declaration.ts";

export const onReady = ({ request }: typeof Ready.Type) => watchReviews({ request });

export const watcher = watchRequest.handle(onReady);
