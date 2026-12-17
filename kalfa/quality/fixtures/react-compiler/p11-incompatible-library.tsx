import { useReactTable } from "@tanstack/react-table";
const Table = (props: { readonly data: ReadonlyArray<string> }) => {
  const table = useReactTable({ data: props.data, columns: [] });
  return <b>{table.getRowModel().rows.length}</b>;
};
