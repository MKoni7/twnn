import type { Page } from "@playwright/test";

// Cloudflare's always-pass TEST widget throttles under repeated loads (seen as tokens never
// arriving in repeated/full runs). Tests swap the widget script for a stub that issues the same
// dummy token the test widget issues; the server still verifies it with Cloudflare's always-pass
// TEST secret, so the server-side check is exercised for real.
export const TURNSTILE_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

const STUB = `window.turnstile = {
  render: function (el, opts) {
    var host = typeof el === "string" ? document.querySelector(el) : el;
    if (host) { var i = document.createElement("input"); i.type = "hidden"; i.name = "cf-turnstile-response"; i.value = ${JSON.stringify(TURNSTILE_TEST_TOKEN)}; host.appendChild(i); }
    setTimeout(function () { opts && opts.callback && opts.callback(${JSON.stringify(TURNSTILE_TEST_TOKEN)}); }, 50);
    return "stub-" + Math.random().toString(36).slice(2);
  },
  remove: function () {}, reset: function () {}, getResponse: function () { return ${JSON.stringify(TURNSTILE_TEST_TOKEN)}; }
};`;

export async function stubTurnstile(page: Page): Promise<void> {
  await page.route(/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/, (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: STUB }),
  );
}
