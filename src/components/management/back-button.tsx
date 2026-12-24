"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { buttonStyles } from "@/components/ui/button";

/**
 * Back, on every screen that is a step inside another (take payment, new booking, a receipt…): returns to the screen
 * the person came from, with what was on it. Opened directly (a link, a new tab), it goes to `fallback`.
 */
export function BackButton({ fallback, label = "Back" }: { fallback: string; label?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        // The first page of a tab (a link opened directly) has nothing behind it.
        if (window.history.length > 1) router.back();
        else router.push(fallback);
      }}
      className={buttonStyles({ variant: "secondary", size: "sm", className: "shrink-0" })}
    >
      <ArrowLeft className="size-4" aria-hidden /> {label}
    </button>
  );
}
