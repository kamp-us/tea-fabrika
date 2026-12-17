import { useState } from "react";
export const Grow = () => {
  const [list] = useState<Array<number>>([]);
  list.push(1);
  return <b>{list.length}</b>;
};
