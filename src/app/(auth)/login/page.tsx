import type { Metadata } from "next";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { auth } from "@clerk/nextjs/server";
import { AccessDenied, SignInPanel } from "./sign-in-panel";
import { BrowserBanner } from "@/components/management/browser-check";
import { Photo } from "@/components/public/photo";
import { sitePhoto } from "@/components/public/site-photo";
import { home } from "@/content/site";
import { publicEnv } from "@/lib/env";
import { getSitePhotos } from "@/server/queries/catalogue";

export const metadata: Metadata = { title: "Staff sign-in", robots: { index: false, follow: false } };

async function FormWithNext({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  if (params.denied && (await auth()).userId) return <AccessDenied />;
  return <SignInPanel next={typeof params.next === "string" ? params.next : undefined} />;
}

async function LoginPhoto() {
  const photos = await getSitePhotos();
  return <Photo photo={sitePhoto(photos, "hero", home.hero)} tone="dark" priority sizes="100vw" className="absolute inset-0 -z-20" />;
}

/**
 * Staff sign-in: the hotel photo full screen under navy, and one white card with the logo and the form.
 * "Back to the website" goes to the guest site's own address: on the staff address (app.…) "/" opens the staff app.
 */
export default function LoginPage(props: PageProps<"/login">) {
  const website = publicEnv().NEXT_PUBLIC_SITE_URL;
  return (
    <>
      <BrowserBanner />
      <main className="relative isolate flex min-h-screen flex-1 flex-col items-center justify-center overflow-hidden bg-navy-950 px-4 py-10">
        <Suspense fallback={null}><LoginPhoto /></Suspense>
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-navy-950/80 via-navy-950/70 to-navy-950/90" />
        <div className="w-full max-w-[420px]">
          <div className="rounded-2xl bg-white px-6 py-8 shadow-float sm:px-10 sm:py-10">
            <div className="flex flex-col items-center text-center">
              <Logo className="w-24" priority />
              <p className="mt-4 text-[11px] font-semibold tracking-[0.25em] text-gold-600">MANAGEMENT</p>
              <h1 className="mt-1.5 text-[26px] font-bold text-ink-900">Staff sign in</h1>
              <p className="mt-1.5 text-[15px] text-ink-600">Sign in with the account for your role.</p>
            </div>
            <div className="mt-7 border-t border-hairline pt-7">
              <Suspense fallback={<div className="h-56" />}>
                <FormWithNext searchParams={props.searchParams} />
              </Suspense>
            </div>
          </div>
          <p className="mt-6 text-center">
            <a href={website} className="inline-flex min-h-11 items-center gap-2 text-sm text-ivory-100/85 hover:text-white">
              <ArrowLeft className="size-4" aria-hidden /> Back to the website
            </a>
          </p>
          <p className="mt-1 text-center text-xs text-ivory-100/50">Victoria Luxury Hotel and Apartment · Alagbaka GRA, Akure</p>
        </div>
      </main>
    </>
  );
}
