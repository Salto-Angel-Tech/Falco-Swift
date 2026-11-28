import { ArrowLeft, ArrowRight, Check, type LucideIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";
import { SectionCard } from "@/components/common/SectionCard";
import { Button } from "@/components/ui/button";
import type { WizardMode } from "@/hooks/useWizard";
import { fadeUp } from "@/lib/motion";
import { StepIntro } from "./StepIntro";
import { WizardStepper, type WizardStep } from "./WizardStepper";

export interface WizardShellStep extends WizardStep {
  /** Heading of the step body; without it the step renders its own intro. */
  title?: string;
  intro?: ReactNode;
  example?: ReactNode;
}

interface WizardShellProps {
  /** Accessible name of the stepper ("Agent steps"). */
  label: string;
  steps: WizardShellStep[];
  current: number;
  /** Open a step (Back, Next and stepper clicks all go through here). */
  onStep: (index: number) => void;
  /** The current step is valid: Next is enabled. */
  canNext: boolean;
  /** The final action may run (defaults to canNext). */
  canFinish?: boolean;
  finalLabel: ReactNode;
  finalIcon?: LucideIcon;
  onFinish: () => void;
  /** The final action is running: buttons are disabled. */
  busy?: boolean;
  /** Edit: every step is reachable and the final action (Save) shows on every step. */
  mode?: WizardMode;
  children: ReactNode;
}

/**
 * Presentational: the frame every guided form shares: numbered steps, an animated step body
 * with its intro, and a footer with Back, the position and Next or the final action.
 */
export function WizardShell({
  label,
  steps,
  current,
  onStep,
  canNext,
  canFinish = canNext,
  finalLabel,
  finalIcon: FinalIcon = Check,
  onFinish,
  busy,
  mode = "create",
  children,
}: WizardShellProps) {
  const step = steps[current];
  const last = current === steps.length - 1;
  const edit = mode === "edit";
  const finish = (
    <Button size="lg" onClick={onFinish} disabled={busy || !canFinish}>
      <FinalIcon />
      {finalLabel}
    </Button>
  );

  return (
    <SectionCard
      footer={
        <>
          <Button variant="outline" size="lg" onClick={() => onStep(current - 1)} disabled={current === 0 || busy}>
            <ArrowLeft />
            Back
          </Button>
          <span className="ml-auto font-mono text-caption text-text-3">
            Step {current + 1} of {steps.length}
          </span>
          {!last && (
            <Button
              size="lg"
              variant={edit ? "outline" : "default"}
              onClick={() => onStep(current + 1)}
              disabled={busy || (!edit && !canNext)}
            >
              Next
              <ArrowRight />
            </Button>
          )}
          {(last || edit) && finish}
        </>
      }
    >
      <WizardStepper
        label={label}
        steps={steps}
        current={current}
        mode={mode}
        onSelect={busy ? undefined : onStep}
      />
      <m.div
        key={step.id}
        variants={fadeUp}
        initial="hidden"
        animate="visible"
        className="flex min-w-0 flex-col gap-5 border-t border-border/60 pt-5"
      >
        {step.title && <StepIntro title={step.title} intro={step.intro} example={step.example} />}
        {children}
      </m.div>
    </SectionCard>
  );
}
