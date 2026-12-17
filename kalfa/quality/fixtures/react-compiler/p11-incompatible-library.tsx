import { useReactTable } from "@tanstack/react-table";
export const Table = (props: { readonly data: ReadonlyArray<string> }) => {
  const table = useReactTable({ data: props.data, columns: [] });
  return <b>{table.getRowModel().rows.length}</b>;
};
