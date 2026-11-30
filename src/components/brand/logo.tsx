import Image from "next/image";
import { hotel } from "@/config/hotel";
import { cn } from "@/lib/utils/cn";
import fullLogo from "../../../public/brand/logo-full.png";
import mark from "../../../public/brand/logo-mark.png";

/**
 * The hotel logo: the full logo (the V with "Victoria Luxury · Hotel and Apartment") by default, or just the V with
 * `variant="mark"`. `className` sets the width. On navy or photo backgrounds pass `onDark`: the logo then sits on a white
 * tile, because its navy lettering and blue swash disappear against the navy.
 */
export function Logo({ variant = "full", className, priority, onDark, decorative }: { variant?: "full" | "mark"; className?: string; priority?: boolean; onDark?: boolean; decorative?: boolean }) {
  const img = (
    <Image
      src={variant === "full" ? fullLogo : mark}
      alt={decorative ? "" : hotel.name}
      className={cn("h-auto", onDark ? "w-full" : className)}
      priority={priority}
    />
  );
  return onDark ? <span className={cn("inline-flex shrink-0 rounded-lg bg-white p-1", className)}>{img}</span> : img;
}
