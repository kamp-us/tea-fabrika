declare const useModel: (s: unknown) => number;
declare const store: unknown;
declare const shown: { readonly count: number };
export const Frozen = () => {
  useModel(store);
  return <b>{shown.count}</b>;
};
