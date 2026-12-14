import PasswordRecoveryForm from "./PasswordRecoveryForm";
import { normalizePrivateReturnPath } from "@/lib/authReturnPath";

export const metadata = {
  title: "Reset your password",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ResetPasswordPage({ searchParams }) {
  const params = await searchParams;
  const next = Array.isArray(params?.next) ? params.next[0] : params?.next;
  const signInHref = next ? `/onboarding?next=${encodeURIComponent(normalizePrivateReturnPath(next))}` : "/onboarding";
  return <PasswordRecoveryForm enterCode={params?.step === "code"} signInHref={signInHref} />;
}
