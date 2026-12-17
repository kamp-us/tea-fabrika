import { useState } from "react";
export const Maybe = (props: { readonly on: boolean }) => {
  if (props.on) {
    const [n] = useState(0);
    return <b>{n}</b>;
  }
  return null;
};
