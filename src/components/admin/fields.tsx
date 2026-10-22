import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// Plain, server-renderable form controls for admin screens (dense, keyboard friendly).

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  // The control sits inside the <label>, so the text is its accessible name without ids.
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      {label ? <span className="text-xs font-medium">{label}</span> : null}
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

const control =
  "w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60";

export function TextField({ label, hint, className, ...props }: ComponentProps<typeof Input> & { label: string; hint?: string }) {
  return (
    <Field label={label} hint={hint} className={className}>
      <Input {...props} />
    </Field>
  );
}

export function TextAreaField({ label, hint, className, ...props }: ComponentProps<"textarea"> & { label: string; hint?: string }) {
  return (
    <Field label={label} hint={hint} className={className}>
      <textarea rows={3} {...props} className={control} />
    </Field>
  );
}

export function SelectField({
  label,
  hint,
  className,
  options,
  ...props
}: ComponentProps<"select"> & { label: string; hint?: string; options: { value: string; label: string }[] }) {
  return (
    <Field label={label} hint={hint} className={className}>
      <select {...props} className={control}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function CheckField({ label, hint, ...props }: ComponentProps<"input"> & { label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" {...props} className="mt-0.5 size-4 rounded border-input" />
      <span>
        {label}
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Marks screens/sections holding private data (supplier, cost, margin). */
export function InternalBadge() {
  return (
    <Badge variant="outline" className="border-amber-500/60 text-amber-700 dark:text-amber-400">
      Internal
    </Badge>
  );
}

export function Section({ title, internal, description, children, id }: { title: string; internal?: boolean; description?: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className={cn("rounded-xl border p-4", internal && "border-amber-500/40 bg-amber-500/5")}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {internal ? <InternalBadge /> : null}
      </div>
      {description ? <p className="mb-3 text-sm text-muted-foreground">{description}</p> : null}
      <div className="space-y-4">{children}</div>
    </section>
  );
}

const CHIP: Record<string, string> = {
  active: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  draft: "bg-muted text-muted-foreground",
  inactive: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  archived: "bg-red-500/10 text-red-700 dark:text-red-400",
  yes: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  no: "bg-red-500/10 text-red-700 dark:text-red-400",
  // Order statuses
  request_submitted: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  quote_confirmed: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
  awaiting_payment: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  paid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  ready: "bg-teal-500/15 text-teal-700 dark:text-teal-400",
  completed: "bg-muted text-foreground",
  cancelled: "bg-red-500/10 text-red-700 dark:text-red-400",
  quote_expired: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
  failed: "bg-red-500/10 text-red-700 dark:text-red-400",
  sent: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};

export function StatusChip({ value, label }: { value: string; label?: string }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", CHIP[value] ?? "bg-muted")}>{label ?? value}</span>;
}
