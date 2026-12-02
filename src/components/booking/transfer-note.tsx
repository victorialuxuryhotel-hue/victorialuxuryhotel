import { Landmark } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Paystack's "Pay with Transfer" only matches a transfer of exactly the amount it shows, sent in one go. Shown wherever
 * a guest pays online (check and pay, the pay-link page) and, worded for after the fact, while we wait for the transfer.
 */
export function TransferNote({ after = false, className }: { after?: boolean; className?: string }) {
  return (
    <div className={cn("flex gap-3 rounded-lg border border-gold-300/60 bg-gold-50 px-4 py-3 text-left text-[13px] leading-relaxed text-ink-700", className)}>
      <Landmark className="mt-0.5 size-4 shrink-0 text-gold-600" aria-hidden />
      {after ? (
        <p>
          <b className="text-ink-900">Sent the exact amount Paystack showed?</b> Then there&apos;s nothing more to do. If you sent a different amount, or
          split it into more than one transfer, it can&apos;t be matched to your booking: message us on WhatsApp with your booking reference and
          we&apos;ll sort it out.
        </p>
      ) : (
        <p>
          <b className="text-ink-900">Paying by bank transfer?</b> Send the <b className="text-ink-900">exact amount</b> Paystack shows, in one transfer,
          to the account it gives you. A different amount, or the amount split into more than one transfer, can&apos;t be matched to your booking.
        </p>
      )}
    </div>
  );
}
