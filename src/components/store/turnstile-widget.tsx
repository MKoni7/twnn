"use client";

import { useEffect, useRef } from "react";
import { publicEnv } from "@/lib/client/public-env";

type TurnstileApi = {
  render: (el: HTMLElement, options: { sitekey: string; callback: (token: string) => void; "expired-callback": () => void; "error-callback": () => void }) => string;
  remove: (id: string) => void;
};
const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOCAL_PLACEHOLDER = "local-dev-no-turnstile";

function loadScript(): Promise<void> {
  if (api()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    const script = existing ?? Object.assign(document.createElement("script"), { src: SCRIPT_SRC, async: true });
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => reject(new Error("Turnstile failed to load")));
    if (!existing) document.head.appendChild(script);
  });
}

/**
 * Renders the Cloudflare Turnstile widget and mirrors its token into a hidden input named `turnstileToken`.
 * Tokens are single-use: remount with a new `key` after each submission attempt.
 * Without NEXT_PUBLIC_TURNSTILE_SITE_KEY (local only; the server enforces this) a placeholder is submitted.
 */
export function TurnstileWidget() {
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const siteKey = publicEnv.turnstileSiteKey;

  useEffect(() => {
    if (!siteKey || !container.current) return;
    let widgetId: string | undefined;
    let cancelled = false;
    const setToken = (t: string) => {
      if (input.current) input.current.value = t;
    };
    loadScript()
      .then(() => {
        const ts = api();
        if (cancelled || !ts || !container.current) return;
        widgetId = ts.render(container.current, {
          sitekey: siteKey,
          callback: setToken,
          "expired-callback": () => setToken(""),
          "error-callback": () => setToken(""),
        });
      })
      .catch(() => setToken(""));
    return () => {
      cancelled = true;
      const ts = api();
      if (widgetId && ts) ts.remove(widgetId);
    };
  }, [siteKey]);

  return (
    <>
      <input ref={input} type="hidden" name="turnstileToken" defaultValue={siteKey ? "" : LOCAL_PLACEHOLDER} />
      {siteKey ? <div ref={container} /> : null}
    </>
  );
}
