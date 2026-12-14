"use client";

import { use, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Script from "next/script";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import { BadgeCheck, Building2, Search } from "lucide-react";
import {
  getSession,
  getUser,
  signInWithOtp,
  signInWithPassword,
  resendSignupConfirmation,
  signOut,
  signUp,
  verifyOtp,
} from "@/lib/authClient";
import { normalizePrivateReturnPath } from "@/lib/authReturnPath";
import { supabase } from "@/lib/supabaseClient";
import AtmosphereBackground from "@/components/ui/AtmosphereBackground";
import TurnstileGate from "@/components/ui/TurnstileGate";
import { sanitizeError } from "@/lib/sanitizeError";
import { trackEvent, GA_EVENTS } from "@/lib/analytics";
import { CURRENT_TERMS_VERSION } from "@/lib/legalVersions";
import {
  isOnboardingComplete,
  isPrcLicenseFormatValid,
  onboardingActiveModes,
  onboardingPrimaryMode,
} from "@/lib/onboardingProfile";
import { statusFromDateOfBirth } from "@/lib/adultEligibility";

// Google OAuth client IDs are public identifiers by design. Keeping a fallback
// prevents a missing Vercel env value from silently removing social login; the
// value is already exposed by every Google sign-in request.
const GOOGLE_CLIENT_ID =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
  "626088890600-iavfh4001lirqsrn2kjdl4i5049s7i0p.apps.googleusercontent.com";

function createGoogleNonce() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value) {
  const digest = await window.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const PRIMARY_ROLES = [
  {
    id: "buyer",
    icon: Search,
    title: "Buyer / Seeker",
    description: "Discover, save, and compare spaces with deeper location intelligence.",
  },
  {
    id: "owner",
    icon: Building2,
    title: "Property Owner",
    description: "Create private drafts, publish listings, and manage your assets.",
  },
  {
    id: "broker",
    icon: BadgeCheck,
    title: "Licensed Broker",
    description: "Build a verified presence, represent listings, and manage opportunities.",
  },
];

function localSessionFromProfile(userId, profile) {
  const primaryMode = onboardingPrimaryMode(profile);
  const tags = onboardingActiveModes(profile);
  if (!primaryMode || tags.length === 0) return null;

  return {
    id: userId,
    name: profile.display_name || "ScoutIt User",
    tags,
    primaryMode,
    prcLicense: profile.prc_license || undefined,
  };
}

export default function OnboardingPage({ searchParams }) {
  const router = useRouter();
  const { next } = use(searchParams);
  const recoveryReturnPath = normalizePrivateReturnPath(Array.isArray(next) ? next[0] : next);
  const recoveryHref = next ? `/reset-password?next=${encodeURIComponent(recoveryReturnPath)}` : "/reset-password";
  const turnstileRef = useRef(null);
  const googleButtonRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const codeRef = useRef(null);
  const toastTimerRef = useRef(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [googleStatus, setGoogleStatus] = useState("loading");
  const [step, setStep] = useState(1);
  const [useOtp, setUseOtp] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [authIntent, setAuthIntent] = useState("signin");
  const [emailConfirmationSent, setEmailConfirmationSent] = useState(false);
  const [confirmationBusy, setConfirmationBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    dateOfBirth: "",
    email: "",
    password: "",
    primaryMode: "buyer",
    locationFocus: "",
    prcLicense: "",
    acceptedTerms: false,
  });

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = (message, type = "error") => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  };
  const privateReturnPath = () => normalizePrivateReturnPath(
    new URLSearchParams(window.location.search).get("next"),
  );

  const onboardingReturnUrl = () => `${window.location.origin}/onboarding?next=${encodeURIComponent(privateReturnPath())}`;


  const resetCaptcha = () => turnstileRef.current?.reset();

  const continueAuthenticatedUser = async (user) => {
    try {
      const { data: profile, error: profileError } = await supabase
        .from("user_profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      if (isOnboardingComplete(profile)) {
        router.replace(privateReturnPath());
        return;
      }

      setFormData((current) => ({
        ...current,
        name: profile?.display_name || user.user_metadata?.full_name || current.name,
        email: user.email || current.email,
        dateOfBirth: profile?.date_of_birth || current.dateOfBirth,
        primaryMode: onboardingPrimaryMode(profile) || current.primaryMode || "buyer",
        locationFocus: profile?.location_focus || current.locationFocus,
        prcLicense: profile?.prc_license || current.prcLicense,
      }));
      setStep(2);
    } catch (error) {
      showToast(sanitizeError(error, "We could not load your profile. Please try again."));
    }
  };

  const handleBack = async () => {
    if (step === 1) {
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
      } else {
        router.push("/");
      }
      return;
    }
    if (step === 2) {
      setAuthBusy(true);
      try {
        await signOut("local");
      } finally {
        setAuthBusy(false);
        setStep(1);
        setOtpSent(false);
        setOtpCode("");
        setEmailConfirmationSent(false);
        resetCaptcha();
        showToast("Signed out. You can use another account.", "success");
      }
      return;
    }
    setStep((current) => Math.max(1, current - 1));
  };

  useEffect(() => {
    let active = true;
    const checkSession = async () => {
      try {
        const { data: { user } } = await getUser();
        if (active && user) await continueAuthenticatedUser(user);
      } catch (error) {
        if (active) showToast(sanitizeError(error, "Could not verify your session."));
      }
    };
    checkSession();
    return () => { active = false; };
    // Authentication return is checked once when this page mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A-146: onboarding step drops were unwired — every abandonment looked like
  // never arriving. One effect, not per-button calls, so a new step cannot be
  // added without measurement.
  useEffect(() => {
    trackEvent(GA_EVENTS.ONBOARDING_STEP, { step });
  }, [step]);

  const clearCode = () => {
    setOtpSent(false);
    setOtpCode("");
    setToast(null);
    if (otpSent) resetCaptcha();
  };

  const changeMethod = (code, intent = "signin") => {
    clearCode();
    setUseOtp(code);
    setAuthIntent(intent);
    setEmailConfirmationSent(false);
    if (intent !== authIntent) {
      setFormData((current) => ({ ...current, password: "" }));
      resetCaptcha();
    }
    requestAnimationFrame(() => {
      const field = code || !formData.email ? emailRef : passwordRef;
      field.current?.focus();
    });
  };

  const setEmail = (email) => {
    if (otpSent) clearCode();
    setEmailConfirmationSent(false);
    setFormData((current) => ({ ...current, email }));
  };

  const canSubmit = !authBusy && !confirmationBusy && !!captchaToken && formData.email.includes("@")
    && (useOtp ? !otpSent || otpCode.length === 6 : formData.password.length >= 8);

  const handleAuth = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setAuthBusy(true);
    try {
      if (useOtp) {
        if (!otpSent) {
          const { error } = await signInWithOtp(formData.email, captchaToken);
          if (error) throw error;
          setOtpSent(true);
          requestAnimationFrame(() => codeRef.current?.focus());
          showToast("Check your email for the secure sign-in code.", "success");
          return;
        }

        const { data, error } = await verifyOtp(formData.email, otpCode);
        if (error || !data?.user) throw error || new Error("Invalid code.");
        await continueAuthenticatedUser(data.user);
        return;
      }

      if (authIntent === "signin") {
        const { data: signInData, error: signInError } = await signInWithPassword(
          formData.email,
          formData.password,
          captchaToken,
        );
        if (!signInError && signInData?.user) {
          await continueAuthenticatedUser(signInData.user);
          return;
        }

        if (signInError?.message?.toLowerCase().includes("email not confirmed")) {
          setEmailConfirmationSent(true);
          resetCaptcha();
          return;
        }

        throw signInError || new Error("The email or password is incorrect.");
      }

      const { data: signUpData, error: signUpError } = await signUp(
        formData.email,
        formData.password,
        null,
        captchaToken,
        onboardingReturnUrl(),
      );
      if (signUpError) throw signUpError;

      if (signUpData?.session?.user) {
        await continueAuthenticatedUser(signUpData.session.user);
      } else {
        setEmailConfirmationSent(true);

        resetCaptcha();
      }
    } catch (error) {
      resetCaptcha();
      if (useOtp && otpSent) {
        requestAnimationFrame(() => codeRef.current?.select());
      }
      showToast(error?.code === "otp_expired" && useOtp && otpSent
        ? "This sign-in code is invalid or expired. Request a new code."
        : sanitizeError(error, "Authentication failed."));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResendConfirmation = async () => {
    setConfirmationBusy(true);
    try {
      const { error } = await resendSignupConfirmation(
        formData.email,
        captchaToken,
        onboardingReturnUrl(),
      );
      if (error) throw error;
      showToast("A fresh confirmation email is on its way.", "success");
    } catch (error) {
      showToast(sanitizeError(error, "We could not resend the confirmation email."));
    } finally {
      resetCaptcha();
      setConfirmationBusy(false);
    }
  };

  const handleDifferentEmail = () => {
    setEmailConfirmationSent(false);
    setAuthIntent("signin");
    setOtpSent(false);
    setOtpCode("");
    setFormData((current) => ({ ...current, email: "", password: "" }));
    emailRef.current?.focus();
    resetCaptcha();
  };

  const initializeGoogleAuth = async () => {
    const googleIdentity = window.google?.accounts?.id;
    const button = googleButtonRef.current;
    if (!googleIdentity || !button) {
      setGoogleStatus("unavailable");
      return;
    }

    try {
      const nonce = createGoogleNonce();
      const hashedNonce = await sha256Hex(nonce);

      googleIdentity.initialize({
        client_id: GOOGLE_CLIENT_ID,
        nonce: hashedNonce,
        use_fedcm_for_button: true,
        callback: async (response) => {
          try {
            if (!response?.credential) {
              throw new Error("Google did not return a sign-in credential.");
            }

            const { data, error } = await supabase.auth.signInWithIdToken({
              provider: "google",
              token: response.credential,
              nonce,
            });
            if (error) throw error;
            if (!data?.user) throw new Error("Google sign-in did not create a session.");

            await continueAuthenticatedUser(data.user);
          } catch (error) {
            showToast(sanitizeError(error, "Google sign-in is temporarily unavailable."));
          }
        },
      });

      button.replaceChildren();
      googleIdentity.renderButton(button, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        shape: "rectangular",
        text: "continue_with",
        logo_alignment: "left",
        width: Math.min(400, Math.max(240, button.clientWidth || 400)),
      });
      setGoogleStatus("ready");
    } catch (error) {
      setGoogleStatus("unavailable");
      showToast(sanitizeError(error, "Google sign-in is temporarily unavailable."));
    }
  };

  const completeOnboarding = async ({ openOwnerWizard = false } = {}) => {
    setSaving(true);
    try {
      const { data: { session } } = await getSession();
      if (!session?.user) throw new Error("Session lost. Please sign in again.");

      const response = await fetch("/api/auth/complete-onboarding", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify({
          name: formData.name,
          role: formData.primaryMode,
          dateOfBirth: formData.dateOfBirth,
          locationFocus: formData.locationFocus,
          prcLicense: formData.prcLicense,
          termsVersion: formData.acceptedTerms ? CURRENT_TERMS_VERSION : null,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to save profile.");

      // The verified Supabase session and profile remain the identity source;
      // authentication/profile data is never copied into browser storage.
      if (openOwnerWizard) localStorage.setItem("scoutit_open_wizard", "1");
      trackEvent(GA_EVENTS.SIGNUP_COMPLETED, { role: formData.primaryMode, opened_owner_wizard: Boolean(openOwnerWizard) });
      router.replace(privateReturnPath());
    } catch (error) {
      console.error("Profile save error:", error);
      showToast(error instanceof Error ? error.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  };

  const renderAuth = () => (
    <div className="flex flex-col animate-[fadeIn_0.5s_ease-out]">
      <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-4">Step 1 of 4 · Sign in</span>
      <h1 className="font-headline-editorial text-4xl md:text-5xl text-on-surface mb-2">Sign in or create an account</h1>
      <aside className="mb-6 rounded-lg border border-gold-accent/30 bg-gold-accent/5 p-4" aria-label="Invited human-testing notice">
        <p className="font-label-caps text-[12px] uppercase tracking-widest text-gold-accent">Invited human-testing pilot</p>
        <p className="mt-2 text-sm leading-6 text-text-secondary">
          Invited testers should use a testing email they control. Your ScoutIt
          testing account is temporary and will be deleted at the real public
          launch; the external email account remains yours.
        </p>
        <p className="mt-2 text-xs leading-5 text-text-muted">
          Use sample phone, profile, listing, and public contact details. Payments,
          subscriptions, upgrades, and Connect purchases are not active.
        </p>
      </aside>

      <form method="post" onSubmit={handleAuth} aria-busy={authBusy}>
        <div className="flex flex-col gap-5 mb-6">
          <label className="flex flex-col gap-2 text-sm font-bold text-on-surface">
            Email address
            <input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent" ref={emailRef} type="email" required readOnly={authBusy || confirmationBusy} autoComplete="email" value={formData.email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="flex flex-col gap-2 text-sm font-bold text-on-surface">
              {useOtp ? (otpSent ? "Verification code" : "Email sign-in") : "Password"}
            {!useOtp ? (
              <input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent" ref={passwordRef} type="password" required readOnly={authBusy} autoComplete={authIntent === "signup" ? "new-password" : "current-password"} minLength={8} value={formData.password} onChange={(event) => setFormData({ ...formData, password: event.target.value })} />
            ) : otpSent ? (
              <input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface text-center tracking-[0.12em] font-mono focus:outline-none focus:border-gold-accent" ref={codeRef} autoComplete="one-time-code" inputMode="numeric" required readOnly={authBusy} maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ""))} />
            ) : (
              <span className="font-normal text-text-secondary">We will email a secure code and sign-in link.</span>
            )}
          </label>
        </div>

        {authIntent === "signup" && !emailConfirmationSent && (
          <p className="mb-4 text-sm text-text-secondary">You’ll need to confirm this email before setting up your profile.</p>
        )}

        {emailConfirmationSent && (
          <div className="mb-4 rounded border border-success/40 bg-success/5 p-4" role="status">
            <p className="font-label-caps text-[12px] tracking-widest text-success uppercase mb-2">Confirm your email</p>
            <p className="text-sm text-text-secondary">Open the link sent to <strong className="text-on-surface break-all">{formData.email}</strong>, then finish your profile here.</p>
            <div className="flex flex-wrap gap-3 mt-4">
              <button type="button" className="min-h-11 px-4 rounded border border-success/40 text-success text-xs font-bold disabled:opacity-50" disabled={authBusy || confirmationBusy || !captchaToken} onClick={handleResendConfirmation}>
                {confirmationBusy ? "Sending…" : "Resend confirmation email"}
              </button>
              {!captchaToken && <p className="text-xs text-text-muted leading-relaxed mt-3">Complete the security check to resend.</p>}
              <button type="button" className="min-h-11 px-4 rounded border border-surface-variant text-on-surface text-xs font-bold" disabled={authBusy || confirmationBusy} onClick={handleDifferentEmail}>
                Use a different email
              </button>
            </div>
          </div>
        )}

        <div className="mb-4 flex justify-center">
          <TurnstileGate ref={turnstileRef} onToken={setCaptchaToken} onError={showToast} />
        </div>
        <button type="submit" className="w-full min-h-11 bg-gold-accent text-background font-working-title font-bold py-4 px-6 rounded disabled:opacity-50 mb-3" disabled={!canSubmit}>
          {authBusy ? (useOtp && !otpSent ? "Sending code…" : "Checking…")
            : useOtp ? (otpSent ? "Verify and continue →" : "Send verification code →")
            : authIntent === "signup" ? "Create my account →" : "Sign in with email →"}
        </button>
      </form>
      {otpSent && (
        <button type="button" className="w-full min-h-11 text-text-secondary text-sm font-bold hover:text-gold-accent mb-3" disabled={authBusy} onClick={() => changeMethod(true)}>
          Request a new code
        </button>
      )}
      <button type="button" className="w-full min-h-11 text-text-secondary text-sm font-bold hover:text-gold-accent mb-3" disabled={authBusy || confirmationBusy} onClick={() => changeMethod(!useOtp)}>
        {useOtp ? "Sign in with a password" : "Sign in with a code"}
      </button>
      {!useOtp && authIntent === "signin" && (
        <a href={recoveryHref} className="flex min-h-11 items-center justify-center font-mono text-xs uppercase tracking-wider text-gold-accent underline hover:text-gold-bright">
          Forgot password?
        </a>
      )}
      {!useOtp && (
        <button type="button" className="w-full min-h-11 text-text-secondary text-sm font-bold hover:text-gold-accent mb-6" disabled={authBusy || confirmationBusy} onClick={() => changeMethod(false, authIntent === "signin" ? "signup" : "signin")}>
          {authIntent === "signin" ? "Create a new ScoutIt account" : "I already have an account"}
        </button>
      )}
      <div className="flex items-center text-text-secondary text-sm my-5 gap-4"><div className="flex-1 h-px bg-surface-variant" /><span className="uppercase tracking-widest text-[12px]">Or</span><div className="flex-1 h-px bg-surface-variant" /></div>
      <Script
        id="google-identity-services"
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={initializeGoogleAuth}
        onError={() => {
          setGoogleStatus("unavailable");
          showToast("Google sign-in is temporarily unavailable.");
        }}
      />
      <div
        ref={googleButtonRef}
        className="flex min-h-11 w-full items-center justify-center"
        role="group"
        aria-label="Continue with Google"
      />
      {googleStatus === "unavailable" && (
        <span className="mt-1 block text-center text-xs text-text-secondary" role="status">
          Google sign-in is temporarily unavailable. Use email or a secure code instead.
        </span>
      )}
      {googleStatus === "loading" && (
        <span className="mt-1 block text-center text-xs text-text-muted">
          Loading secure Google sign-in…
        </span>
      )}
      <PrivacyNotice />
    </div>
  );

  const renderProfile = () => {
    const trimmedName = formData.name.trim();
    const nameTooShort = trimmedName.length > 0 && trimmedName.length < 2;
    const dobCheck = formData.dateOfBirth ? statusFromDateOfBirth(formData.dateOfBirth) : null;
    const profileValid = trimmedName.length >= 2 && Boolean(dobCheck?.ok);

    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (profileValid) setStep(3);
        }}
        className="flex flex-col animate-[fadeIn_0.5s_ease-out]"
      >
        <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-4">Step 2 of 4 · Your profile</span>
        <h1 className="font-headline-editorial text-4xl md:text-5xl text-on-surface mb-2">Tell us who you are</h1>
        <p className="text-text-secondary font-body-md mb-8">Your birth date is used only for the 18+ eligibility check and is never shown publicly.</p>
        <div className="flex flex-col gap-5 mb-8">
          <label className="flex flex-col gap-2 text-sm font-bold text-on-surface">
            Full name
            <input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent" autoComplete="name" maxLength={120} value={formData.name} onChange={(event) => setFormData({ ...formData, name: event.target.value })} />
            {nameTooShort && (
              <p role="alert" className="font-normal text-xs text-error">
                Enter at least 2 characters for your full name.
              </p>
            )}
          </label>
          <label className="flex flex-col gap-2 text-sm font-bold text-on-surface">
            Date of birth
            <input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent" type="date" max={new Date().toISOString().slice(0, 10)} value={formData.dateOfBirth} onChange={(event) => setFormData({ ...formData, dateOfBirth: event.target.value })} />
            {dobCheck && !dobCheck.ok ? (
              <p role="alert" className="font-normal text-xs text-error">
                {dobCheck.error}
              </p>
            ) : (
              <span className="font-normal text-[12px] text-text-muted">Required. ScoutIt is for adults 18 and over.</span>
            )}
          </label>
        </div>
        <button type="submit" className="w-full min-h-11 bg-gold-accent text-background font-working-title font-bold py-4 px-6 rounded disabled:opacity-50" disabled={!profileValid}>Choose my role</button>
      </form>
    );
  };

  const renderRole = () => (
    <div className="flex flex-col animate-[fadeIn_0.5s_ease-out]">
      <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-4">Step 3 of 4 · Primary role</span>
      <h1 className="font-headline-editorial text-4xl md:text-5xl text-on-surface mb-2">How will you start?</h1>
      <p className="text-text-secondary font-body-md mb-8">Choose one primary role now. You can request additional roles later.</p>
      <div className="grid grid-cols-1 gap-4 mb-8">
        {PRIMARY_ROLES.map(({ id, icon: Icon, title, description }) => {
          const selected = formData.primaryMode === id;
          return (
            <button key={id} type="button" aria-pressed={selected} className={"p-5 rounded border text-left transition-all flex items-start gap-4 " + (selected ? "bg-surface-container-low border-gold-accent" : "bg-surface border-surface-variant hover:border-text-secondary")} onClick={() => setFormData({ ...formData, primaryMode: id })}>
              <Icon className="text-gold-accent mt-1 shrink-0" size={26} strokeWidth={1.5} />
              <span><strong className="font-working-title text-lg text-on-surface block mb-1">{title}</strong><span className="text-text-secondary text-sm leading-snug">{description}</span></span>
            </button>
          );
        })}
      </div>
      <div className="p-4 rounded border border-surface-variant bg-surface/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs mb-8">
        <div>
          <span className="font-working-title text-on-surface block mb-0.5">Space Photographer, Site Researcher, or Event Designer?</span>
          <span className="text-text-secondary leading-snug">Photographers, site researchers, and event designers can apply to join our founding specialist network.</span>
        </div>
        <button
          type="button"
          className="min-h-11 shrink-0 text-gold-accent hover:text-gold-bright underline font-mono uppercase tracking-wider text-left sm:text-right transition cursor-pointer"
          onClick={() => window.dispatchEvent(new CustomEvent("scoutit:open-waitlist", { detail: { role: "photographer", source: "onboarding-role-select" } }))}
        >
          Apply to Founding Cohort →
        </button>
      </div>
      <button type="button" className="w-full min-h-11 bg-gold-accent text-background font-working-title font-bold py-4 px-6 rounded disabled:opacity-50" onClick={() => setStep(4)} disabled={!formData.primaryMode}>Continue setup</button>
    </div>
  );

  const renderCalibration = () => {
    const mode = formData.primaryMode;
    const brokerInvalid = mode === "broker" && !isPrcLicenseFormatValid(formData.prcLicense);

    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (mode === "owner") return;
          if (!saving && formData.acceptedTerms && !brokerInvalid) {
            completeOnboarding();
          }
        }}
        className="flex flex-col animate-[fadeIn_0.5s_ease-out]"
      >
        <span className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-4">Step 4 of 4 · Finish setup</span>
        <h1 className="font-headline-editorial text-4xl md:text-5xl text-on-surface mb-8">Finish setup</h1>
        <div className="bg-surface-alt border border-surface-variant rounded-lg p-6 md:p-8 mb-8">
          {mode === "buyer" && <><h2 className="font-working-title text-xl text-on-surface mb-2">Where are you scouting?</h2><p className="text-text-secondary text-sm mb-6">Optional and private. This helps personalize your discovery feed.</p><input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent w-full" maxLength={160} placeholder="e.g. BGC, Makati, Siargao" value={formData.locationFocus} onChange={(event) => setFormData({ ...formData, locationFocus: event.target.value })} /></>}
          {mode === "owner" && <><h2 className="font-working-title text-xl text-on-surface mb-2">Ready to list a property?</h2><p className="text-text-secondary text-sm">You can open the listing builder immediately after your account setup succeeds, or explore the dashboard first.</p></>}
          {mode === "broker" && <><h2 className="font-working-title text-xl text-on-surface mb-2">Broker license</h2><p className="text-text-secondary text-sm mb-3">Enter your PRC Real Estate Broker license number. This records your claim; public verification remains a separate review.</p><p className="text-text-secondary text-sm mb-6">ScoutIt lists <span className="text-on-surface">licensed real estate brokers</span>. A salesperson accreditation is a different credential and cannot be entered here. If that is what you hold, ask your supervising broker to register.</p><input className="bg-surface border border-surface-variant rounded px-4 py-3 text-base md:text-sm text-on-surface focus:outline-none focus:border-gold-accent w-full uppercase" maxLength={80} placeholder="PRC-REB-XXXXXXX" value={formData.prcLicense} onChange={(event) => setFormData({ ...formData, prcLicense: event.target.value })} />{formData.prcLicense && !isPrcLicenseFormatValid(formData.prcLicense) && <p className="text-error text-sm mt-3">Enter a 7- or 8-digit PRC license number.</p>}</>}
        </div>
        <label className="mb-6 flex min-h-11 cursor-pointer items-start gap-3 rounded border border-surface-variant bg-surface p-4 text-sm text-text-secondary">
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0 accent-[var(--accent-bright)]"
            checked={formData.acceptedTerms}
            onChange={(event) => setFormData({ ...formData, acceptedTerms: event.target.checked })}
          />
          <span>
            I accept the current <Link className="text-gold-accent underline" href="/terms" target="_blank">Terms of Service</Link>
            {" "}and acknowledge the <Link className="text-gold-accent underline" href="/privacy" target="_blank">Privacy Policy</Link>.
            My acceptance will be recorded with version {CURRENT_TERMS_VERSION}.
          </span>
        </label>
        {mode === "owner" ? (
          <div className="flex flex-col gap-3"><button type="button" className="w-full min-h-11 bg-gold-accent text-background font-working-title font-bold py-4 px-6 rounded disabled:opacity-50" disabled={saving || !formData.acceptedTerms} onClick={() => completeOnboarding({ openOwnerWizard: true })}>Create my first listing</button><button type="button" className="w-full min-h-11 bg-surface border border-surface-variant text-on-surface font-working-title font-bold py-4 px-6 rounded disabled:opacity-50" disabled={saving || !formData.acceptedTerms} onClick={() => completeOnboarding()}>Explore dashboard first</button></div>
        ) : (
          <button type="submit" className="w-full min-h-11 bg-gold-accent text-background font-working-title font-bold py-4 px-6 rounded disabled:opacity-50" disabled={saving || !formData.acceptedTerms || brokerInvalid}>{saving ? "Securing profile…" : "Enter my dashboard"}</button>
        )}
      </form>
    );
  };

  return (
    <div className="relative min-h-screen bg-background text-text-primary flex flex-col">
      <AtmosphereBackground variant="hero" />
      {toast && <div role="status" aria-live="polite" className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] bg-surface border border-gold-accent/50 text-on-surface px-6 py-3 rounded-full shadow-2xl"><span className="text-sm font-working-title">{toast.message}</span></div>}
      <header className="relative z-40 px-4 py-4 md:p-8 flex items-center justify-between gap-2 sticky top-0 bg-background/90 backdrop-blur-md border-b border-surface-variant">
        <button type="button" disabled={authBusy || saving} onClick={handleBack} className="min-h-11 inline-flex items-center text-text-secondary hover:text-gold-accent text-xs sm:text-sm font-bold tracking-wider sm:tracking-widest uppercase disabled:opacity-50 shrink-0">{step === 2 ? "← Use another account" : "← Back"}</button>
        <Link href="/" className="shrink-0 font-display-md text-xl sm:text-2xl text-gold-accent tracking-tighter">S<span className="text-on-surface">cout</span>IT</Link>
        <div className="flex gap-1.5 sm:gap-2 shrink-0">{[1, 2, 3, 4].map((phase) => <div key={phase} className={"h-1.5 rounded-full transition-all " + (step >= phase ? "w-5 sm:w-6 bg-gold-accent" : "w-2 bg-surface-variant")} />)}</div>
      </header>
      <main className="relative z-10 flex-1 flex flex-col justify-center max-w-[600px] mx-auto w-full p-6 md:p-8 py-12">
        {step === 1 && renderAuth()}
        {step === 2 && renderProfile()}
        {step === 3 && renderRole()}
        {step === 4 && renderCalibration()}
      </main>
    </div>
  );
}
