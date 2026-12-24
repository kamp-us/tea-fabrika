// One kill in eight by default, in four files side by side. `STRIDE=1` kills at every point.
import { worldKill } from "./world-kill.ts";

const stride = Number(process.env["STRIDE"] ?? 8);
worldKill(2 * stride + (2 % stride), 4 * stride);
