import { useEffect, useState } from "react";
export const Sync = (props: { readonly value: number }) => {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(props.value);
  }, [props.value]);
  return <b>{n}</b>;
};
