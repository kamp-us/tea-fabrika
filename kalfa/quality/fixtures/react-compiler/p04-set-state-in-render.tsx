import { useState } from "react";
export const Loop = () => {
  const [n, setN] = useState(0);
  setN(n + 1);
  return <b>{n}</b>;
};
