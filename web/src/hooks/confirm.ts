import { createContext, type ReactNode, useContext } from "react";

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** The action destroys something: the confirm button takes the destructive style. */
  destructive?: boolean;
}

/** Opens the confirm dialog; resolves true on confirm, false on cancel or dismiss. */
export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn | null>(null);

/** The in-app replacement for window.confirm: `if (!(await confirm({...}))) return;`. */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return confirm;
}
