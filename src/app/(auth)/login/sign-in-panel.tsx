"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignOutButton, useClerk, useSignIn, useUser } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, Input } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/password-input";

function safeNext(next: string | undefined) {
  return next && /^\/app(\/[\w\-/]*)?$/.test(next) ? next : "/app";
}

type ClerkFailure = { code?: string; longMessage?: string; errors?: ReadonlyArray<{ code?: string; longMessage?: string }> };

/** Clerk API failures carry the specific code on `errors[0]`; the top-level code is generic. */
const codeOf = (error: ClerkFailure) => error.errors?.[0]?.code ?? error.code;

function friendly(error: ClerkFailure): string {
  const detail = error.errors?.[0];
  const code = codeOf(error);
  const fallback = detail?.longMessage ?? error.longMessage;
  switch (code) {
    case "form_identifier_not_found":
    case "form_password_incorrect":
    case "form_password_or_identifier_incorrect":
      return "That username or password isn't right. Check them and try again.";
    case "form_code_incorrect":
      return "That code isn't right. Check it and try again.";
    case "verification_expired":
      return "That code has expired. Send a new one.";
    case "session_exists":
      // Someone signed in on this device in another tab meanwhile: the page now offers to switch.
      return "Someone is already signed in on this device. Tap Sign in as someone else.";
    case "too_many_requests":
    case "user_locked":
      return "Too many tries. Wait a few minutes, then try again.";
    default:
      return fallback ?? "Something went wrong. Please try again.";
  }
}

const RETURN_KEY = "vl-auto-return";
let leavingFor: string | null = null;
const mayReturnNow = () => {
  try {
    return Date.now() - (Number(window.sessionStorage.getItem(RETURN_KEY)) || 0) >= 30_000;
  } catch {
    return false; // storage blocked: they tap Continue
  }
};

export function SignInPanel({ next }: { next?: string }) {
  const { signIn, fetchStatus } = useSignIn();
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const [switching, setSwitching] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const router = useRouter();
  // Sent here in the middle of work (a save or screen change went out with an expired sign-in token) while this
  // browser is still signed in: go straight back, at most once every 30 seconds so a real problem can't loop.
  const autoReturn = isLoaded && isSignedIn && Boolean(next) && !finishing && (leavingFor === next || mayReturnNow());
  useEffect(() => {
    if (!autoReturn || !next || leavingFor === next) return;
    leavingFor = next;
    try {
      window.sessionStorage.setItem(RETURN_KEY, String(Date.now()));
    } catch {
      /* storage blocked */
    }
    router.replace(safeNext(next));
  }, [autoReturn, next, router]);
  // Leaving this page clears the marker, so a second bounce within 30 seconds stops here instead of looping.
  useEffect(() => () => {
    leavingFor = null;
  }, []);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "code" | "app">("password");
  const [backup, setBackup] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const busy = fetchStatus === "fetching" || !signIn;

  const finish = async () => {
    if (!signIn) return;
    setFinishing(true); // signed in now: go on to the app without showing "is signed in on this device" first
    await signIn.finalize({
      navigate: ({ decorateUrl }) => {
        const url = decorateUrl(safeNext(next));
        if (url.startsWith("http")) window.location.href = url;
        else router.push(url);
      },
    });
  };

  const sendDeviceCode = async () => {
    if (!signIn) return false;
    const { error } = await signIn.mfa.sendEmailCode();
    if (error) {
      setMessage(friendly(error));
      return false;
    }
    return true;
  };

  const submitPassword = async () => {
    if (!signIn) return;
    setMessage(null);
    const { error } = await signIn.password({ identifier: identifier.trim(), password });
    if (error) {
      setMessage(friendly(error));
      return;
    }
    if (signIn.status === "complete") return finish();
    if (signIn.status === "needs_second_factor" && signIn.supportedSecondFactors.some((f) => f.strategy === "totp")) {
      setStep("app");
      return;
    }
    if (signIn.status === "needs_client_trust" || signIn.status === "needs_second_factor") {
      if (await sendDeviceCode()) setStep("code");
      return;
    }
    setMessage("This account needs a sign-in step the hotel doesn't use. Ask the owner to check it.");
  };

  const verifyCode = async () => {
    if (!signIn) return;
    setMessage(null);
    const { error } =
      step === "app"
        ? backup
          ? await signIn.mfa.verifyBackupCode({ code: code.trim() })
          : await signIn.mfa.verifyTOTP({ code: code.trim() })
        : await signIn.mfa.verifyEmailCode({ code: code.trim() });
    if (error) {
      setMessage(friendly(error));
      return;
    }
    if (signIn.status === "complete") return finish();
    setMessage("Something went wrong. Please try again.");
  };

  // A shared device where someone is still signed in (the last waiter at the till, say): carry on as them, or
  // sign them out here and sign in as yourself. Signing in on this device never signs anyone out elsewhere.
  if (autoReturn) {
    return <p className="text-center text-sm text-ink-600">Reconnecting…</p>;
  }

  if (isLoaded && isSignedIn && step === "password" && !finishing) {
    const name = user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress || "someone";
    return (
      <div className="space-y-4">
        <p className="text-center text-sm text-ink-600">
          <span className="font-semibold text-ink-900">{name}</span> is signed in on this device.
        </p>
        <Button size="lg" className="w-full" onClick={() => router.push(safeNext(next))}>Continue as {name}</Button>
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          pending={switching}
          onClick={() => {
            setSwitching(true);
            // Back to an empty sign-in form here (Clerk's default after signing out is the home page).
            void signOut({ redirectUrl: `/login${next ? `?next=${encodeURIComponent(next)}` : ""}` });
          }}
        >
          Sign in as someone else
        </Button>
      </div>
    );
  }

  if (step === "app") {
    return (
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void verifyCode();
        }}
      >
        <p className="text-sm text-ink-600">
          {backup ? "Enter one of the backup codes you saved when you set up the app." : "Open your authenticator app and enter the 6-digit code for Victoria Luxury Hotel."}
        </p>
        {message ? <FormMessage>{message}</FormMessage> : null}
        <Field label={backup ? "Backup code" : "Code"} htmlFor="code">
          <Input
            id="code"
            name="code"
            inputMode={backup ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={backup ? 20 : 6}
            value={code}
            onChange={(e) => setCode(backup ? e.target.value.trim() : e.target.value.replace(/\D/g, ""))}
            autoFocus
            required
            className="text-center text-xl tracking-[0.3em] tabular-nums"
          />
        </Field>
        <Button type="submit" size="lg" pending={busy} disabled={code.length < 6} className="w-full">Continue</Button>
        <button
          type="button"
          onClick={() => {
            setCode("");
            setMessage(null);
            setBackup((b) => !b);
          }}
          className="min-h-11 text-sm text-navy-800 underline-offset-2 hover:underline"
        >
          {backup ? "Use the app code instead" : "Lost your phone? Use a backup code"}
        </button>
      </form>
    );
  }

  if (step === "code") {
    return (
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void verifyCode();
        }}
      >
        <p className="text-sm text-ink-600">
          New device: we&apos;ve emailed a 6-digit code to the address on your account. Check spam or Promotions if it isn&apos;t there.
        </p>
        {message ? <FormMessage>{message}</FormMessage> : null}
        {resent && !message ? <FormMessage tone="success">New code sent.</FormMessage> : null}
        <Field label="Code" htmlFor="code">
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            autoFocus
            required
            className="text-center text-xl tracking-[0.5em] tabular-nums"
          />
        </Field>
        <Button type="submit" size="lg" pending={busy} disabled={code.length < 6} className="w-full">Continue</Button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setCode("");
            setResent(await sendDeviceCode());
          }}
          className="min-h-11 text-sm text-navy-800 underline-offset-2 hover:underline disabled:opacity-45"
        >
          Send a new code
        </button>
      </form>
    );
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submitPassword();
      }}
    >
      {message ? <FormMessage>{message}</FormMessage> : null}
      <Field label="Username or email" htmlFor="identifier">
        <Input id="identifier" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
      </Field>
      <Field label="Password" htmlFor="password">
        <PasswordInput id="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      <Button type="submit" size="lg" pending={busy} className="w-full">Sign in</Button>
    </form>
  );
}

export function AccessDenied() {
  return (
    <div className="space-y-5">
      <FormMessage>This account doesn&apos;t have access to hotel management. If you think it should, contact the hotel manager.</FormMessage>
      <SignOutButton redirectUrl="/login">
        <Button type="button" variant="secondary" size="lg" className="w-full">
          Sign out and use another account
        </Button>
      </SignOutButton>
    </div>
  );
}
