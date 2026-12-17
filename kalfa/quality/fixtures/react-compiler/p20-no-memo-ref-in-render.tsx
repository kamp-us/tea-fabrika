import { useRef } from "react";
export const Tip = () => {
  "use no memo";
  const r = useRef(1);
  return <b>{r.current}</b>;
};
