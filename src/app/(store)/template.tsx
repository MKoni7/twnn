import type { ReactNode } from "react";

// Remounts on each navigation between segments, so page content gets a short entrance (header/footer stay still).
// animate-enter leaves no transform behind once finished, so sticky/fixed descendants behave normally afterwards.
export default function StoreTemplate({ children }: { children: ReactNode }) {
  return <div className="animate-enter">{children}</div>;
}
