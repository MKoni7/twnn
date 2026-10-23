"use client";

import { useEffect, useRef, useState } from "react";
import { publicEnv } from "@/lib/client/public-env";

type TurnstileApi = {
  render: (el: HTMLElement, options: { sitekey: string; callback: (token: string) => void; "expired-callback": () => void; "error-callback": () => void }) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOCAL_PLACEHOLDER = "local-dev-no-turnstile";

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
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
 * Without NEXT_PUBLIC_TURNSTILE_SITE_KEY (local only; the server enforces this) it submits a placeholder.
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
        if (cancelled || !window.turnstile || !container.current) return;
        widgetId = window.turnstile.render(container.current, {
          sitekey: siteKey,
          callback: setToken,
          "expired-callback": () => setToken(""),
          "error-callback": () => setToken(""),
        });
      })
      .catch(() => setToken(""));
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey]);

  return (
    <>
      <input type="hidden" name="turnstileToken" value={token} readOnly />
      {siteKey ? <div ref={container} /> : null}
    </>
  );
}
