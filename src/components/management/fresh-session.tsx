"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect } from "react";

/** How long a save or screen change waits for a fresh sign-in token before going ahead anyway (slow Wi-Fi). */
const WAIT_MS = 4000;

/**
 * Keeps the Clerk sign-in token fresh before every save and every screen change in the staff app.
 *
 * Clerk's token lasts about a minute and the browser renews it in the background. On a tablet that has slept, or on
 * slow Wi-Fi, a save (server action) or screen change (RSC fetch) can go out with an expired token. Clerk can only
 * renew a token on a full page load, so for these requests it reports "signed out": the app jumped to the sign-in
 * page and the walk-in form was lost, then a moment later everything worked again (the "glitch").
 *
 * getToken() returns the cached token while it is still good and renews it (and its cookie) when it is about to
 * expire, so the request that follows carries a valid one. Station PIN sessions don't use Clerk: nothing to do.
 */
export function FreshSession() {
  const { getToken, isSignedIn } = useAuth();

  useEffect(() => {
    if (!isSignedIn) return;
    let pending: Promise<unknown> | null = null;
    const fresh = () => (pending ??= getToken().catch(() => null).finally(() => { pending = null; }));
    const original = window.fetch;

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const sameSite = url.startsWith("/") || url.startsWith(window.location.origin);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      // Next's server actions carry Next-Action; its screen changes carry RSC.
      if (sameSite && (headers.has("next-action") || headers.has("rsc"))) {
        await Promise.race([fresh(), new Promise((r) => setTimeout(r, WAIT_MS))]);
      }
      return original(input, init);
    };

    // A tablet waking up, or someone coming back to the tab: renew straight away.
    const onVisible = () => {
      if (document.visibilityState === "visible") void fresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      window.fetch = original;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [getToken, isSignedIn]);

  return null;
}
