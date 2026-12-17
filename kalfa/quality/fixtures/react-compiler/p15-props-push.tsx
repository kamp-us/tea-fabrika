export const Grow = (props: { readonly items: Array<number> }) => {
  props.items.push(1);
  return <b>{props.items.length}</b>;
};
