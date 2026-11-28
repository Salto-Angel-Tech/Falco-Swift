import { AnimatedBar } from "@/components/motion/AnimatedBar";
import { percent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** One labelled horizontal bar for a probability in [0, 1]. */
export function BarRow({
  label,
  value,
  selected = false,
}: {
  label: string;
  value: number;
  selected?: boolean;
}) {
  return (
    <div
      className="grid grid-cols-[minmax(0,7.5rem)_1fr_3.5rem] items-center gap-3 text-body"
      title={`${label}: ${percent(value)}`}
    >
      <span className={cn("truncate", selected ? "font-semibold text-foreground" : "text-muted-foreground")}>
        {label}
      </span>
      <AnimatedBar value={value} fillClassName={selected ? "bg-primary" : "bg-secondary-tone/60"} />
      <span className="text-right font-mono text-code-sm text-muted-foreground">{percent(value)}</span>
    </div>
  );
}

export function DistributionBars({
  distribution,
  selected,
}: {
  distribution: Record<string, number>;
  selected?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {Object.entries(distribution).map(([label, value]) => (
        <BarRow key={label} label={label} value={value} selected={label === selected} />
      ))}
    </div>
  );
}
