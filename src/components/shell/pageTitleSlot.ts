import { createContext } from "react";

/** Where PageHeader puts its title when the top bar has room for it. Null means the title stays on the page. */
export const PageTitleSlotContext = createContext<{ slot: HTMLElement | null; setSlot: (element: HTMLElement | null) => void }>({
  slot: null,
  setSlot: () => undefined,
});
