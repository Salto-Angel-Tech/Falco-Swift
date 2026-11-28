import { m, type HTMLMotionProps } from "motion/react";
import { tableBodyClassName, tableRowClassName } from "@/components/ui/table";
import { collapse, fadeUp, stagger } from "@/lib/motion";
import { cn } from "@/lib/utils";

/*
 * Building blocks that join the page's variant tree: they declare variants only and
 * inherit "hidden"/"visible" from the nearest animated parent, so a page or list reveals
 * them in sequence. Wrap dynamic lists in <AnimatePresence> to animate removals too.
 */

const LIST_STAGGER = stagger(0.03);

/** Fades up with its parent; works as a direct child of AnimatePresence. */
export function Reveal(props: HTMLMotionProps<"div">) {
  return <m.div variants={fadeUp} exit="exit" {...props} />;
}

/** A container whose Reveal-style children appear one after another. */
export function RevealList(props: HTMLMotionProps<"div">) {
  return <m.div variants={LIST_STAGGER} {...props} />;
}

/** Grows in and collapses out, so the content below slides instead of jumping. */
export function Collapse({ className, ...props }: HTMLMotionProps<"div">) {
  return (
    <m.div
      variants={collapse}
      initial="hidden"
      animate="visible"
      exit="exit"
      className={cn("overflow-hidden", className)}
      {...props}
    />
  );
}

export function MotionTableBody({ className, ...props }: HTMLMotionProps<"tbody">) {
  return (
    <m.tbody
      data-slot="table-body"
      variants={LIST_STAGGER}
      className={cn(tableBodyClassName, className)}
      {...props}
    />
  );
}

/** A table row that fades in, fades out on removal and slides when rows reorder. */
export function MotionTableRow({ className, ...props }: HTMLMotionProps<"tr">) {
  return (
    <m.tr
      data-slot="table-row"
      layout="position"
      variants={fadeUp}
      exit="exit"
      className={cn(tableRowClassName, className)}
      {...props}
    />
  );
}
