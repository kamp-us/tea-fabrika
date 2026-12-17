export const Box = () => {
  const box = {
    size: 1,
    double() {
      return this.size * 2;
    },
  };
  return <b>{box.double()}</b>;
};
