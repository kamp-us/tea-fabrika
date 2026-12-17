export const Safe = (props: { readonly box?: { readonly size?: number } }) => {
  let size = 0;
  try {
    size = props.box?.size ?? 0;
  } catch {
    size = -1;
  }
  return <b>{size}</b>;
};
