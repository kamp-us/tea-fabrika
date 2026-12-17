import { useRef } from "react";
const Tip = () => {
  const r = useRef(1);
  return <b>{r.current}</b>;
};
