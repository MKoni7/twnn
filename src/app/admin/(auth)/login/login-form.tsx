"use client";

import { useActionState, useState } from "react";
import type { ActionResult } from "@/contracts/results";
import { TurnstileWidget } from "@/components/admin/turnstile-widget";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Action = (prev: ActionResult<null> | null, formData: FormData) => Promise<ActionResult<null>>;

export function LoginForm({ action, next }: { action: Action; next?: string }) {
  // Turnstile tokens are single-use and React resets the form after each action: remount the widget per attempt.
  const [attempt, setAttempt] = useState(0);
  const [state, formAction, pending] = useActionState<ActionResult<null> | null, FormData>(async (prev, fd) => {
    const result = await action(prev, fd);
    setAttempt((a) => a + 1);
    return result;
  }, null);

  return (
    <form action={formAction} className="grid gap-4">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required maxLength={254} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required maxLength={256} />
      </div>
      <TurnstileWidget key={attempt} />
      {state && !state.ok ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.error.message}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
