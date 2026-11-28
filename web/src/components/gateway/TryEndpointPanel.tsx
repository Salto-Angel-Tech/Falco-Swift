import { Play } from "lucide-react";
import { useState } from "react";
import type { EndpointMode, TryResult } from "@/api/gatewayTypes";
import { CodeFigure } from "@/components/brand/CodeFigure";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { Field } from "@/components/common/Field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EXAMPLE_BODIES, formatLatency } from "@/lib/gateway";

interface TryEndpointPanelProps {
  mode: EndpointMode;
  onTry: (payload: unknown) => void;
  result?: TryResult;
  error?: unknown;
  running?: boolean;
}

/** Presentational: send one JSON body to an endpoint from the studio and show its answer. */
export function TryEndpointPanel({ mode, onTry, result, error, running }: TryEndpointPanelProps) {
  const [text, setText] = useState(() => JSON.stringify(EXAMPLE_BODIES[mode], null, 2));
  let parsed: unknown = null;
  let invalid: string | undefined;
  try {
    parsed = JSON.parse(text);
  } catch {
    invalid = "This is not valid JSON.";
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field label="Request body" hint="The same JSON a client sends. Studio calls show in the log as Studio." error={invalid}>
        <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-code-sm" />
      </Field>
      <div>
        <Button onClick={() => onTry(parsed)} disabled={running || invalid !== undefined}>
          <Play />
          {running ? "Running..." : "Send"}
        </Button>
      </div>
      <ErrorAlert error={error} title="The call failed" />
      {result && !error && (
        <CodeFigure caption="Response" meta={formatLatency(result.latency_ms)} label="Response" preClassName="max-h-80 whitespace-pre-wrap break-all">
          {JSON.stringify(result.result, null, 2)}
        </CodeFigure>
      )}
    </div>
  );
}
