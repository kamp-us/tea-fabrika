import { useId } from "react";
export const Tip = (props: { readonly text: string }) => {
  const id = useId();
  return <b id={id}>{props.text}</b>;
};
