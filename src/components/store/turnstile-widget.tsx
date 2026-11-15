"use client";

import { useEffect, useRef, useState } from "react";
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
  const siteKey = publicEnv.turnstileSiteKey;
  // Token lives in state (a controlled hidden input): an uncontrolled hidden input with
  // defaultValue is reset to "" by React on every parent re-render, which dropped the token.
  const [token, setToken] = useState(siteKey ? "" : LOCAL_PLACEHOLDER);

  useEffect(() => {
    if (!siteKey || !container.current) return;
    let widgetId: string | undefined;
    let cancelled = false;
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
      <input type="hidden" name="turnstileToken" value={token} readOnly />
      {/* The widget renders at 65px tall: reserve it so the form does not jump when it loads. */}
      {siteKey ? <div ref={container} className="min-h-[65px]" /> : null}
    </>
  );
}
