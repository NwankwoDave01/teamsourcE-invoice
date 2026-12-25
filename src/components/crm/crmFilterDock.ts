import { createContext } from "react";

/** Set when a list has room to show its filters beside the records. Null means filters open in a side sheet. */
export const CrmFilterDockContext = createContext<{
  slot: HTMLElement | null;
  open: boolean;
  setOpen: (open: boolean) => void;
} | null>(null);
