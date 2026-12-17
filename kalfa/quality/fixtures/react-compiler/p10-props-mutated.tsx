export const Paint = (props: { readonly style: { color: string } }) => {
  props.style.color = "red";
  return <b style={props.style}>red</b>;
};
