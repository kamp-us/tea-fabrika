import { useRef } from "react";
export const Clicks = () => {
  const count = useRef(0);
  const onClick = () => {
    count.current = count.current + 1;
  };
  return <button onClick={onClick}>click</button>;
};
