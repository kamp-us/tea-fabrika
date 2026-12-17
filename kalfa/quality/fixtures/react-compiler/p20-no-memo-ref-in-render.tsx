import { useRef } from "react";
const Tip = () => {
  "use no memo";
  const r = useRef(1);
  return <b>{r.current}</b>;
};
