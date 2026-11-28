import { CalendarClock, CalendarX2, Globe, KeyRound, ListChecks, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { ApiKeyBody } from "@/api/gatewayTypes";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { ChoiceCards } from "@/components/common/wizard/ChoiceCards";
import { WizardShell, type WizardShellStep } from "@/components/common/wizard/WizardShell";
import { Input } from "@/components/ui/input";
import { useWizard } from "@/hooks/useWizard";
import { cn } from "@/lib/utils";
import {
  KEY_STEPS,
  emptyKeyForm,
  expiryDays,
  keyStepErrors,
  type KeyExpiry,
  type KeyFormValues,
  type KeyStepId,
} from "@/lib/gateway";

const STEPS: (WizardShellStep & { id: KeyStepId })[] = [
  {
    id: "name",
    label: "Name",
    description: "Who uses it",
    title: "Who will use this key?",
    intro: "Name it after the app or partner that calls the API, so you know which key to revoke later.",
    example: <span>“mobile app”, “zendesk integration”, “staging”</span>,
  },
  {
    id: "access",
    label: "Access",
    description: "What it may call",
    title: "What may it call?",
    intro: "Give a key only the endpoints it needs: a leaked key then exposes less.",
  },
  {
    id: "expiry",
    label: "Expiry",
    description: "How long it lasts",
    title: "When should it stop working?",
    intro: "Keys that expire limit the damage of a leak. You can revoke any key at any time.",
  },
];

interface ApiKeyWizardProps {
  endpoints: { id: string; slug: string }[];
  onSubmit: (body: ApiKeyBody) => void;
  submitting?: boolean;
  error?: unknown;
}

/** Presentational: issue an API key in three short steps. */
export function ApiKeyWizard({ endpoints, onSubmit, submitting, error }: ApiKeyWizardProps) {
  const [values, setValues] = useState<KeyFormValues>(emptyKeyForm);
  const wizard = useWizard(KEY_STEPS, (id) => Object.keys(keyStepErrors(id, values)).length === 0);
  const set = <K extends keyof KeyFormValues>(key: K, value: KeyFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const toggle = (id: string) =>
    set("scopes", values.scopes.includes(id) ? values.scopes.filter((s) => s !== id) : [...values.scopes, id]);

  const submit = () => {
    const body: ApiKeyBody = { name: values.name.trim() };
    if (values.access === "some") body.scopes = values.scopes;
    const days = expiryDays(values.expiry);
    if (days !== undefined) body.expires_in_days = days;
    onSubmit(body);
  };

  return (
    <WizardShell
      label="API key steps"
      steps={STEPS}
      current={wizard.index}
      onStep={(i) => (i === wizard.index + 1 ? wizard.next() : wizard.goTo(i))}
      canNext={wizard.canNext}
      canFinish={wizard.allValid}
      finalLabel={submitting ? "Creating..." : "Create key"}
      finalIcon={KeyRound}
      onFinish={submit}
      busy={submitting}
    >
      {wizard.stepId === "name" && (
        <Field label="Name" className="max-w-md" error={values.name.length > 100 ? "Use at most 100 characters." : undefined}>
          <Input value={values.name} onChange={(e) => set("name", e.target.value)} placeholder="mobile app" autoFocus />
        </Field>
      )}

      {wizard.stepId === "access" && (
        <>
          <ChoiceCards
            label="Access"
            options={[
              {
                value: "all",
                title: "All endpoints",
                description: "Every endpoint of this project, including ones you publish later.",
                icon: Globe,
              },
              {
                value: "some",
                title: "Only some endpoints",
                description: "Pick exactly what it may call.",
                icon: ListChecks,
                recommended: true,
              },
            ]}
            value={values.access}
            onChange={(access) => set("access", access as KeyFormValues["access"])}
          />
          {values.access === "some" && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-[13px] font-medium text-muted-foreground">Endpoints</legend>
              {endpoints.length === 0 && (
                <p className="text-caption text-text-3">No endpoints yet. Publish one first, or allow all endpoints.</p>
              )}
              {endpoints.map((endpoint) => {
                const checked = values.scopes.includes(endpoint.id);
                return (
                  <label
                    key={endpoint.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl p-3 ring-1",
                      checked ? "bg-foreground/[0.06] ring-2 ring-foreground/40" : "bg-surface-low ring-border/60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(endpoint.id)}
                      className="size-4 shrink-0 accent-primary"
                    />
                    <span className="font-mono text-body text-foreground">{endpoint.slug}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
        </>
      )}

      {wizard.stepId === "expiry" && (
        <ChoiceCards<KeyExpiry>
          label="Expiry"
          options={[
            { value: "30", title: "30 days", description: "For tests and short projects.", icon: CalendarClock },
            {
              value: "90",
              title: "90 days",
              description: "A good default: rotate it each quarter.",
              icon: ShieldCheck,
              recommended: true,
            },
            { value: "never", title: "Never", description: "Until you revoke it.", icon: CalendarX2 },
          ]}
          value={values.expiry}
          onChange={(expiry) => set("expiry", expiry)}
        />
      )}

      <ErrorAlert error={error} />
    </WizardShell>
  );
}
