import { useId } from "react";
const Tip = (props: { readonly text: string }) => {
  const id = useId();
  return <b id={id}>{props.text}</b>;
};
