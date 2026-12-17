export const Run = (props: { readonly code: string }) => {
  const out = eval(props.code);
  return <b>{out}</b>;
};
