let renders = 0;
const Counter = () => {
  renders = renders + 1;
  return <b>{renders}</b>;
};
