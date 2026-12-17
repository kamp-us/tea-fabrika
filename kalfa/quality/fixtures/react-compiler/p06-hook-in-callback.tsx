import { useState } from "react";
export const List = (props: { readonly items: ReadonlyArray<string> }) => (
  <ul>
    {props.items.map((item) => {
      const [n] = useState(0);
      return <li key={item}>{n}</li>;
    })}
  </ul>
);
