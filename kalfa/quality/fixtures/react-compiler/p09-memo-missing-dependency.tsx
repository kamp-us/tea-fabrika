import { useMemo } from "react";
const Sum = (props: { readonly a: number; readonly b: number }) => {
  const total = useMemo(() => props.a + props.b, [props.a]);
  return <b>{total}</b>;
};
