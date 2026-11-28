import { AnimatePresence, m, useIsPresent } from "motion/react";
import { useRef } from "react";
import { useLocation, useOutlet } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader";
import { SWIFT_LABEL, swiftOutletKey } from "@/components/layout/nav";
import { SwiftTabs } from "@/components/swift/SwiftTabs";
import { page, presence } from "@/lib/motion";

/**
 * The current route element while the page is present; once it starts leaving, the last
 * one it showed, so a leaving page keeps rendering itself instead of the next route.
 */
function FrozenOutlet() {
  const outlet = useOutlet();
  const isPresent = useIsPresent();
  const last = useRef(outlet);
  if (isPresent) last.current = outlet;
  return last.current;
}

/**
 * Container: the Falco-Swift section. The header and tab bar stay put; only the tab
 * content cross-fades between routes.
 */
export function SwiftLayout() {
  const { pathname } = useLocation();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Questions → Datasets → Training → Models"
        title={SWIFT_LABEL}
        description="Define questions, build datasets with a teacher LLM, train small calibrated models and try them."
      />
      <SwiftTabs />
      <AnimatePresence mode="wait">
        <m.div key={swiftOutletKey(pathname)} variants={page} {...presence} className="min-w-0">
          <FrozenOutlet />
        </m.div>
      </AnimatePresence>
    </div>
  );
}
