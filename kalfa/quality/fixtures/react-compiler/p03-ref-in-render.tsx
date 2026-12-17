import { useRef } from "react";
export const Tip = () => {
  const r = useRef(1);
  return <b>{r.current}</b>;
};
