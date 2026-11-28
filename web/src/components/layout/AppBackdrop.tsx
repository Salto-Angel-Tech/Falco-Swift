/**
 * Presentational: the flat page surface behind the console. Kept as its own fixed layer so the
 * glass header, sidebar and overlays have a stable surface to sit on. No gradients, by design.
 */
export function AppBackdrop() {
  return (
    <div
      aria-hidden="true"
      data-slot="app-backdrop"
      className="pointer-events-none fixed inset-0 -z-10 bg-background"
    />
  );
}
