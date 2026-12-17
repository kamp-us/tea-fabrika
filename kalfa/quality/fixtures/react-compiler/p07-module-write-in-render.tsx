let renders = 0;
export const Counter = () => {
  renders = renders + 1;
  return <b>{renders}</b>;
};
