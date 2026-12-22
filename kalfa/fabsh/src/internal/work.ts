/** What one check may still do. `proof` is the share kept for proving the printed total, so that proof cannot use up the rest. */
export interface Work {
  left: number;
  proof: number;
}

export const allWork = (): Work => ({ left: 8_000_000, proof: 2_000_000 });
