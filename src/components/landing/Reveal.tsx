import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

/** Eases a section in the first time it scrolls into view. */
export function Reveal({ children }: { children: ReactNode }) {
  const still = useReducedMotion();
  if (still) return <>{children}</>;
  return (
    <motion.div initial={{ opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -90px 0px" }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}
