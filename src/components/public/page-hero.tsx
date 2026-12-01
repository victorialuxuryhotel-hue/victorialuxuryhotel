import type { Photo as PhotoData } from "@/content/site";
import { Photo } from "./photo";
import { Container, Eyebrow } from "./section";

/**
 * The top of an inner guest page, in the home hero's style: a hotel photo darkened from the left (when there is one),
 * or navy with the large gold V when there isn't.
 */
export function PageHero({ eyebrow, title, intro, photo }: { eyebrow: string; title: string; intro?: string; photo?: PhotoData }) {
  const withPhoto = Boolean(photo?.image);
  return (
    <section className="relative isolate overflow-hidden bg-navy-950 text-ivory-50">
      {withPhoto && photo ? (
        <>
          <Photo photo={photo} tone="dark" priority sizes="100vw" className="absolute inset-0 -z-10" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-navy-950/90 via-navy-950/60 to-navy-950/15" />
        </>
      ) : (
        <>
          <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgb(4_48_160/0.6),transparent_55%)]" />
          <div aria-hidden className="absolute -right-6 -bottom-14 -z-10 font-display text-[10rem] leading-none text-gold-400/10 select-none sm:-right-10 sm:-bottom-24 sm:text-[18rem]">
            V
          </div>
        </>
      )}
      <Container className="relative py-12 sm:py-24">
        <Eyebrow className="text-gold-300">{eyebrow}</Eyebrow>
        <h1 className="mt-4 max-w-3xl font-display text-[2.375rem] leading-[1.05] font-medium text-balance sm:text-6xl">{title}</h1>
        {intro ? <p className="mt-4 max-w-2xl text-base leading-relaxed text-ivory-100/90 sm:mt-5 sm:text-lg">{intro}</p> : null}
      </Container>
    </section>
  );
}
