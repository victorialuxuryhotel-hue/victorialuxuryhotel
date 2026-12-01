import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowRight, Check, Clock, LogOut, ShieldCheck, Users } from "lucide-react";
import { BookingBar } from "@/components/public/booking-bar";
import { Photo } from "@/components/public/photo";
import { PhotoStrip } from "@/components/public/photo-strip";
import { RoomPriceBar } from "@/components/public/room-price-bar";
import { Container, Section } from "@/components/public/section";
import { hotel } from "@/config/hotel";
import { formatNaira } from "@/lib/format";
import { checkInWhen, checkOutWhen } from "@/lib/stay-times";
import { publicBookingRules } from "@/server/queries/booking";
import { getPublicCategories, getPublicCategory } from "@/server/queries/catalogue";

const included = ["Free Wi-Fi", "24/7 power", "Access to the indoor pool", "On-site parking", "Laundry service", "Airport shuttle on request"];

export async function generateMetadata({ params }: PageProps<"/rooms/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const c = await getPublicCategory(slug).catch(() => null);
  // Unknown room: say so in the tab and keep it out of search results.
  if (!c) return { title: "Page not found", robots: { index: false, follow: false } };
  return {
    title: `${c.name} room`,
    description: `${c.name} at ${hotel.name}, Alagbaka GRA, Akure. Sleeps ${c.maxOccupancy}, from ${formatNaira(c.fromRateKobo)} a night. Book direct online.`,
    alternates: { canonical: `/rooms/${slug}` },
  };
}

export default function RoomTypePage(props: PageProps<"/rooms/[slug]">) {
  return (
    <Suspense
      fallback={
        <Container className="py-12">
          <div className="aspect-[16/7] animate-pulse rounded-card bg-ivory-200" />
          <div className="mt-10 h-10 w-64 animate-pulse rounded bg-ivory-200" />
        </Container>
      }
    >
      <RoomType params={props.params} />
    </Suspense>
  );
}

async function RoomType({ params }: { params: Promise<{ slug: string }> }) {
  const c = await getPublicCategory((await params).slug);
  if (!c) notFound();
  const [all, rules] = await Promise.all([getPublicCategories(), publicBookingRules()]);
  const others = all.filter((o) => o.slug !== c.slug);
  const [cover, ...rest] = c.photos;

  const amenities = [...new Set([...c.amenities, ...included])];

  return (
    <>
      <Container className="pt-6">
        <Link href="/rooms" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-ink-500 hover:text-navy-800">
          <ArrowLeft className="size-4" aria-hidden /> All rooms
        </Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div>
            <h1 className="font-display text-[2.5rem] leading-[1.05] text-navy-950 sm:text-5xl">{c.name}</h1>
            <p className="mt-2 flex items-center gap-2 text-sm text-ink-600">
              <Users className="size-4 text-gold-600" aria-hidden /> Sleeps up to {c.maxOccupancy}
            </p>
          </div>
          <p className="text-sm text-ink-600">
            from <span className="text-2xl font-semibold text-navy-950 tabular-nums">{formatNaira(c.fromRateKobo)}</span> / night
          </p>
        </div>
        <div className="mt-5 sm:hidden">
          <PhotoStrip label={`Photos of ${c.name}`}>
            {(c.photos.length ? c.photos : [{ alt: c.name }]).map((p, i) => (
              <Photo key={i} photo={p} priority={i === 0} sizes="88vw" className="aspect-[4/3] rounded-card" />
            ))}
          </PhotoStrip>
        </div>
        {/* Up to 5 frames: the cover, and up to 4 more beside it in two columns (only photos the room type has). */}
        <div className={`mt-6 hidden gap-2.5 overflow-hidden rounded-card sm:grid ${rest.length > 1 ? "grid-cols-4" : rest.length ? "grid-cols-[2fr_1fr]" : ""}`} style={rest.length > 1 ? { gridTemplateRows: "repeat(2, minmax(0, 1fr))" } : undefined}>
          <Photo photo={cover ?? { alt: c.name }} priority sizes="50vw" className={`aspect-[4/3] ${rest.length > 1 ? "col-span-2 row-span-2" : ""}`} />
          {rest.slice(0, 4).map((p, i) => (
            <Photo key={i} photo={p} sizes="25vw" className={`h-full min-h-0 ${rest.length === 2 ? "col-span-2" : rest.length === 3 && i === 2 ? "col-span-2" : ""}`} />
          ))}
        </div>
      </Container>

      <Section className="pt-6 pb-16 sm:pt-9 sm:pb-16">
        <div className="flex flex-col gap-10 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            {c.summary ? <p className="text-xl leading-relaxed text-ink-700">{c.summary}</p> : null}
            {c.description ? <div className="mt-4 space-y-4 leading-relaxed whitespace-pre-line text-ink-600">{c.description}</div> : null}

            <section className="mt-9">
              <h2 className="font-display text-[1.625rem] text-navy-950">What&apos;s included</h2>
              <ul className="mt-4 grid gap-x-6 gap-y-3 text-[15px] sm:grid-cols-2">
                {amenities.map((a) => (
                  <li key={a} className="flex items-center gap-3 text-ink-700">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-gold-400/15"><Check className="size-3.5 text-gold-600" aria-hidden /></span>
                    {a}
                  </li>
                ))}
              </ul>
            </section>

            <section className="mt-10 rounded-card border border-hairline bg-ivory-100 p-5 sm:p-6">
              <h2 className="font-display text-[1.625rem] text-navy-950">Good to know</h2>
              <dl className="mt-4 grid gap-4 text-[15px] sm:grid-cols-2">
                <div className="flex gap-3">
                  <Clock className="mt-0.5 size-5 shrink-0 text-gold-600" aria-hidden />
                  <div><dt className="font-semibold text-navy-950">Check-in</dt><dd className="text-ink-600 first-letter:uppercase">{checkInWhen(rules.checkInTime)}</dd></div>
                </div>
                <div className="flex gap-3">
                  <LogOut className="mt-0.5 size-5 shrink-0 text-gold-600" aria-hidden />
                  <div><dt className="font-semibold text-navy-950">Check-out</dt><dd className="text-ink-600 first-letter:uppercase">{checkOutWhen(rules.checkOutTime)}</dd></div>
                </div>
                {rules.cancellationPolicy ? (
                  <div className="flex gap-3 sm:col-span-2">
                    <ShieldCheck className="mt-0.5 size-5 shrink-0 text-gold-600" aria-hidden />
                    <div><dt className="font-semibold text-navy-950">Cancellation</dt><dd className="text-ink-600">{rules.cancellationPolicy}</dd></div>
                  </div>
                ) : null}
              </dl>
            </section>
          </div>

          <aside className="lg:w-[380px] lg:shrink-0">
            <div id="availability" className="scroll-mt-28 overflow-hidden rounded-card border border-hairline bg-white shadow-card lg:sticky lg:top-28">
              <div className="bg-navy-950 px-5 py-4 text-ivory-50">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-300">Book direct</p>
                <p className="mt-1 text-[13px] text-ivory-200/80"><span className="text-[1.625rem] font-semibold text-ivory-50 tabular-nums">{formatNaira(c.fromRateKobo)}</span> / night</p>
              </div>
              <div className="p-5">
                <BookingBar variant="stacked" nightlyKobo={c.fromRateKobo} />
                <p className="mt-3 text-xs text-ink-500">Check availability to confirm your total. Instant confirmation once paid. Secure payment by Paystack.</p>
              </div>
            </div>
          </aside>
        </div>
      </Section>

      {others.length ? (
        <Section tone="ivory" className="py-14 sm:py-14">
          <h2 className="font-display text-[2rem] font-medium text-navy-950">Other ways to stay</h2>
          <ul className="mt-6 grid gap-5 sm:grid-cols-3">
            {others.map((o) => (
              <li key={o.slug}>
                <Link href={`/rooms/${o.slug}`} className="group block overflow-hidden rounded-card border border-hairline bg-white transition-shadow hover:shadow-lift">
                  <Photo photo={o.photos[0] ?? { alt: o.name }} sizes="(min-width: 640px) 33vw, 100vw" className="aspect-[16/10] [&>span]:hidden" />
                  <span className="flex items-end justify-between gap-3 p-4">
                    <span>
                      <span className="block font-display text-2xl text-navy-950">{o.name}</span>
                      <span className="block text-[13px] text-ink-500">Sleeps {o.maxOccupancy} · from {formatNaira(o.fromRateKobo)}/night</span>
                    </span>
                    <ArrowRight className="mb-1 size-4 shrink-0 text-navy-800 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <RoomPriceBar price={formatNaira(c.fromRateKobo)} targetId="availability" />
    </>
  );
}
