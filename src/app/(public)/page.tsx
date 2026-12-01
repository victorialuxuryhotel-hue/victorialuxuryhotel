import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Sparkles, Waves, Wifi, Zap } from "lucide-react";
import { BookingBar } from "@/components/public/booking-bar";
import { CtaBand } from "@/components/public/cta-band";
import { MapCard } from "@/components/public/map-card";
import { PageSkeleton } from "@/components/public/page-skeleton";
import { ScrollRail } from "@/components/public/scroll-rail";
import { Photo } from "@/components/public/photo";
import { PhotoSplit } from "@/components/public/photo-split";
import { Container, Eyebrow, Section, SectionHeading } from "@/components/public/section";
import { buttonStyles } from "@/components/ui/button";
import { hotel } from "@/config/hotel";
import { sitePhoto } from "@/components/public/site-photo";
import { facilities, home, onSite } from "@/content/site";
import { formatNaira } from "@/lib/format";
import { cn } from "@/lib/utils/cn";
import { getPublicCategories, getSitePhotos } from "@/server/queries/catalogue";

export const metadata: Metadata = {
  title: { absolute: "Victoria Luxury Hotel and Apartment, Akure | Hotel in Alagbaka GRA" },
  alternates: { canonical: "/" },
};

/** The four things guests ask about first, under the search. */
const keyFacts = [
  { icon: Zap, title: "24/7 power", text: "Uninterrupted, day and night" },
  { icon: Waves, title: "Indoor pool", text: "Reserved for our guests" },
  { icon: Sparkles, title: "In-house spa", text: "Heated room and body scrub" },
  { icon: Wifi, title: "Free Wi-Fi", text: "In every room" },
];

async function HomePageContent() {
  const [categories, photos] = await Promise.all([getPublicCategories(), getSitePhotos()]);
  return (
    <>
      {/* Hero: the hotel photo, darkened from the left so the words stay readable on any photo. */}
      <section className="relative isolate overflow-hidden bg-navy-950 text-ivory-50">
        <Photo photo={sitePhoto(photos, "hero", home.hero)} tone="dark" priority sizes="100vw" className="absolute inset-0 -z-10" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-navy-950/90 via-navy-950/55 to-navy-950/10" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-navy-950/70 to-transparent" />
        <Container className="flex min-h-[30rem] flex-col justify-center pt-16 pb-20 sm:min-h-[38rem] sm:pb-32">
          <Eyebrow className="text-gold-300">{home.eyebrow}</Eyebrow>
          <h1 className="mt-5 max-w-3xl font-display text-[2.75rem] leading-[1.02] font-medium sm:text-[4.5rem]">{home.title}</h1>
          <p className="mt-5 max-w-[34rem] text-[17px] leading-relaxed text-ivory-100/90">
            <span className="sm:hidden">{home.facts}</span>
            <span className="hidden sm:inline">{home.intro}</span>
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/rooms" className={buttonStyles({ variant: "accent", size: "lg", className: "h-12 px-6" })}>
              Explore rooms
            </Link>
            <a href={`https://wa.me/${hotel.whatsapp}`} className={buttonStyles({ variant: "secondary", size: "lg", className: "h-12 px-6 guest:border-white/30 guest:bg-white/5 guest:text-white guest:hover:bg-white/15" })}>
              WhatsApp the front desk
            </a>
          </div>
        </Container>
      </section>

      <div className="border-b border-hairline bg-ivory-50 pt-4 pb-6 sm:pt-0 sm:pb-10">
        <Container className="relative z-10 sm:-mt-14">
          <BookingBar />
          <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 sm:mt-10 lg:grid-cols-4">
            {keyFacts.map((f) => (
              <li key={f.title} className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gold-400/15 text-gold-600">
                  <f.icon className="size-[18px]" aria-hidden />
                </span>
                <span>
                  <span className="block text-[15px] font-semibold text-navy-950">{f.title}</span>
                  <span className="block text-[13px] text-ink-500">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </Container>
      </div>

      <Section className="py-14 sm:py-20">
        <div className="flex items-end justify-between gap-4">
          <SectionHeading eyebrow="Stay" title="Rooms, suites & apartments" />
          <Link href="/rooms" className="hidden min-h-11 shrink-0 items-center gap-2 text-sm font-semibold text-navy-800 hover:text-gold-600 sm:inline-flex">
            Compare all rooms <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ScrollRail label="Room types" className="mt-9 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
          {categories.map((c) => (
              <Link key={c.slug} href={`/rooms/${c.slug}`} className="group block h-full overflow-hidden rounded-card border border-hairline bg-white transition-shadow hover:shadow-lift">
                <div className="relative overflow-hidden">
                  <Photo photo={c.photos[0] ?? { alt: c.name }} className="aspect-[4/3] transition-transform duration-700 group-hover:scale-[1.04]" sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw" />
                  <span className="absolute bottom-3 left-3 rounded-full bg-navy-950/85 px-3 py-1 text-[13px] text-ivory-50 backdrop-blur">
                    from <span className="font-semibold tabular-nums">{formatNaira(c.fromRateKobo)}</span>/night
                  </span>
                </div>
                <div className="p-4">
                  <h3 className="font-display text-[1.625rem] leading-tight text-navy-950">{c.name}</h3>
                  <p className="mt-1 text-sm text-ink-600">Sleeps {c.maxOccupancy}</p>
                  <p className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-800 group-hover:text-gold-600">
                    View room <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </p>
                </div>
              </Link>
          ))}
        </ScrollRail>
        <Link href="/rooms" className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-navy-800 sm:hidden">
          Compare all rooms <ArrowRight className="size-4" aria-hidden />
        </Link>
      </Section>

      {/* On site: one row per place, photo and words taking turns left and right. */}
      <Section tone="ivory" className="py-14 sm:py-20">
        <SectionHeading eyebrow="On site" title="Unwind without leaving the hotel" />
        <div className="mt-10 space-y-12 sm:space-y-16">
          {onSite.map((h, i) => (
            <article key={h.slot} className="grid items-center gap-6 md:grid-cols-12 md:gap-10">
              <PhotoSplit
                photos={photos.all[h.slot] ?? []}
                fallback={{ alt: h.alt }}
                className={cn("aspect-[16/10] rounded-card md:col-span-7", i % 2 === 1 && "md:order-2")}
                sizes="(min-width: 768px) 58vw, 100vw"
              />
              <div className="md:col-span-5">
                <p className="font-display text-xl text-gold-600 tabular-nums">{String(i + 1).padStart(2, "0")}</p>
                <h3 className="mt-1 font-display text-[2rem] leading-tight text-navy-950">{h.title}</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-ink-600">{h.text}</p>
              </div>
            </article>
          ))}
        </div>
      </Section>

      <Section tone="navy" className="py-14 sm:py-20">
        <div className="flex items-end justify-between gap-4">
          <SectionHeading invert eyebrow="Facilities" title="Everything on site" />
          <Link href="/facilities" className="hidden min-h-11 shrink-0 items-center gap-2 text-sm font-semibold text-gold-300 hover:text-gold-200 sm:inline-flex">
            All facilities <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="mt-9 grid grid-cols-2 gap-x-6 sm:grid-cols-3 lg:grid-cols-4">
          {facilities.map((f) => (
            <li key={f.name} className="flex items-center gap-3 border-t border-white/12 py-5">
              <f.icon className="size-5 shrink-0 text-gold-400" aria-hidden />
              <span className="text-[15px] text-ivory-100">{f.name}</span>
            </li>
          ))}
        </ul>
        <Link href="/facilities" className="mt-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-gold-300 sm:hidden">
          All facilities <ArrowRight className="size-4" aria-hidden />
        </Link>
      </Section>

      <Section className="py-14 sm:py-20">
        <div className="grid overflow-hidden rounded-card bg-white shadow-card lg:grid-cols-2">
          <div className="p-6 sm:p-11">
            <SectionHeading eyebrow="Location" title="Alagbaka GRA, Akure" />
            <p className="mt-4 text-[15px] text-ink-700">
              {hotel.address.line1}, {hotel.address.city}, {hotel.address.state}
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <a href={hotel.mapsUrl} className={buttonStyles()}>Get directions</a>
              <a href={`https://wa.me/${hotel.whatsapp}`} className={buttonStyles({ variant: "secondary" })}>WhatsApp us</a>
              <a href={`tel:${hotel.phone}`} className={buttonStyles({ variant: "secondary", className: "sm:hidden" })}>Call</a>
            </div>
          </div>
          <div className="px-4 pb-4 sm:px-11 sm:pb-11 lg:contents">
            <MapCard embedClassName="lg:h-full lg:min-h-80" />
          </div>
        </div>
      </Section>

      <CtaBand />
    </>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HomePageContent />
    </Suspense>
  );
}
