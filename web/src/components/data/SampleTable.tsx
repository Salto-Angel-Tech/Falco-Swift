import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SampleAnswer, SampleTable as SampleTableData } from "@/lib/datasetSample";
import { cn } from "@/lib/utils";

/** Below this probability the teacher's top answer is shown muted. */
export const LOW_CONFIDENCE = 0.6;

function AnswerCell({ answer }: { answer?: SampleAnswer }) {
  if (!answer) return null;
  const low = answer.p < LOW_CONFIDENCE;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className={cn(low ? "text-text-3" : "text-foreground")}>{answer.label}</span>
      <span className="font-mono text-caption text-text-3">{`${Math.round(answer.p * 100)}%`}</span>
    </span>
  );
}

/** Presentational: dataset sample rows as one row per state and one column per question. */
export function SampleTable({ table }: { table: SampleTableData }) {
  return (
    <div className="min-w-0 rounded-lg border border-surface-high">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>State</TableHead>
            {table.questions.map((question) => (
              <TableHead key={question}>{question}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((row) => (
            <TableRow key={row.state}>
              <TableCell className="min-w-48 max-w-80 whitespace-normal">
                <span title={row.state} className="line-clamp-2 break-words">
                  {row.state}
                </span>
              </TableCell>
              {table.questions.map((question) => (
                <TableCell key={question}>
                  <AnswerCell answer={row.answers[question]} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
