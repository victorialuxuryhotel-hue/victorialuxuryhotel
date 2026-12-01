import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Check, Users } from "lucide-react";
import { BookingBar } from "@/components/public/booking-bar";
import { PageSkeleton } from "@/components/public/page-skeleton";
import { Photo } from "@/components/public/photo";
import { Container, Eyebrow } from "@/components/public/section";
import { buttonStyles } from "@/components/ui/button";
import { formatNaira } from "@/lib/format";
import { getPublicCategories } from "@/server/queries/catalogue";

export const metadata: Metadata = {
  title: "Rooms & apartments",
  description: "Rooms, suites and apartments at Victoria Luxury Hotel, Alagbaka GRA, Akure.",
  alternates: { canonical: "/rooms" },
};

const included = ["Free Wi-Fi", "24/7 power", "Indoor pool", "On-site parking"];

async function RoomsPageContent() {
  const categories = await getPublicCategories();
  return (
    <>
      <section className="relative isolate overflow-hidden bg-navy-950 text-ivory-50">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgb(4_48_160/0.6),transparent_55%)]" />
        <Container className="pt-12 pb-20 sm:pt-20 sm:pb-28">
          <Eyebrow className="text-gold-300">Accommodation</Eyebrow>
          <h1 className="mt-4 font-display text-[2.375rem] leading-[1.05] font-medium sm:text-6xl">Rooms, suites &amp; apartments</h1>
          <p className="mt-4 max-w-[35rem] text-base leading-relaxed text-ivory-100/90 sm:text-lg">
            Choose the space that suits your stay. Check your dates for live availability and the exact total.
          </p>
        </Container>
      </section>

      <Container className="relative z-10 -mt-12 sm:-mt-14">
        <BookingBar />
      </Container>

      <Container className="pt-10 pb-18 sm:pt-12">
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-600">
          <li className="font-semibold text-navy-950">Every stay includes</li>
          {included.map((i) => (
            <li key={i} className="flex items-center gap-2"><Check className="size-4 text-gold-600" aria-hidden /> {i}</li>
          ))}
        </ul>
        <ul className="mt-7 space-y-5">
          {categories.map((c) => (
            <li key={c.slug} id={c.slug} className="group flex scroll-mt-28 flex-col overflow-hidden rounded-card border border-hairline bg-white transition-shadow hover:shadow-lift md:flex-row">
              <Link href={`/rooms/${c.slug}`} tabIndex={-1} aria-hidden className="block overflow-hidden md:w-[22rem] md:shrink-0">
                <Photo photo={c.photos[0] ?? { alt: c.name }} className="aspect-[16/10] transition-transform duration-700 group-hover:scale-[1.03] md:aspect-auto md:h-full md:min-h-[220px]" sizes="(min-width: 768px) 22rem, 100vw" />
              </Link>
              <div className="flex flex-1 flex-col gap-5 p-5 sm:p-7 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <h2 className="font-display text-[2rem] leading-tight text-navy-950">{c.name}</h2>
                  {c.summary ? <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-ink-600">{c.summary}</p> : null}
                  <ul className="mt-4 flex flex-wrap gap-2">
                    <li className="flex items-center gap-1.5 rounded-full bg-ivory-100 px-3 py-1 text-[13px] text-ink-700">
                      <Users className="size-3.5 text-gold-600" aria-hidden /> Sleeps up to {c.maxOccupancy}
                    </li>
                    {c.amenities.slice(0, 3).map((a) => (
                      <li key={a} className="rounded-full bg-ivory-100 px-3 py-1 text-[13px] text-ink-700">{a}</li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-end justify-between gap-4 border-t border-hairline pt-4 lg:flex-col lg:items-end lg:border-0 lg:pt-0">
                  <p className="leading-tight lg:text-right">
                    <span className="block text-xs text-ink-500">from</span>
                    <span className="block text-[1.75rem] font-semibold text-navy-950 tabular-nums">{formatNaira(c.fromRateKobo)}</span>
                    <span className="block text-xs text-ink-500">per night</span>
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Link href={`/rooms/${c.slug}`} className={buttonStyles({ variant: "secondary", className: "px-4 whitespace-nowrap" })}>
                      View room <span className="sr-only">{c.name}</span>
                    </Link>
                    <Link href="/book" className={buttonStyles({ variant: "accent", className: "px-4 whitespace-nowrap" })}>
                      Check dates <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </>
  );
}

export default function RoomsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RoomsPageContent />
    </Suspense>
  );
}
