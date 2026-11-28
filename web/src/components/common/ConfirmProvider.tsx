import { type ReactNode, useCallback, useRef, useState } from "react";
import { ConfirmContext, type ConfirmOptions } from "@/hooks/confirm";
import { ConfirmDialog } from "./ConfirmDialog";

interface DialogState {
  open: boolean;
  /** Kept after closing, so the text does not vanish during the exit animation. */
  options: ConfirmOptions;
}

const CLOSED: DialogState = { open: false, options: { title: "" } };

/**
 * Owns the app's single confirm dialog and hands out `confirm()` through useConfirm.
 * One request at a time: a new request resolves the one still open as cancelled.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogState>(CLOSED);
  // The open request's resolver; a ref so back-to-back requests see each other at once.
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setDialog((current) => ({ ...current, open: false }));
    resolve?.(confirmed);
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    resolveRef.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
      setDialog({ open: true, options });
    });
  }, []);

  const { open, options } = dialog;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={open}
        title={options.title}
        description={options.description}
        confirmLabel={options.confirmLabel}
        cancelLabel={options.cancelLabel}
        destructive={options.destructive}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    </ConfirmContext.Provider>
  );
}
