import type { ReactNode } from "react";

// Same short content entrance as the (store) template; no lasting transform once the animation ends.
export default function OrderTemplate({ children }: { children: ReactNode }) {
  return <div className="animate-enter">{children}</div>;
}
