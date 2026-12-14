import Link from "next/link";
import AtmosphereBackground from "@/components/ui/AtmosphereBackground";

export default function PublicRegistryUnavailable({
  retryHref = "/property",
  title = "Space Registry Refreshing",
  description = "Our connection to the public property registry is temporarily updating. Please refresh to load this page.",
  ctaLabel = "Reload Page",
}) {
  return (
    <div className="relative min-h-screen bg-background text-text-primary flex items-center justify-center px-6">
      <AtmosphereBackground variant="stratosphere" />
      <div
        role="alert"
        className="relative z-10 max-w-md w-full text-center p-6 sm:p-8 rounded-2xl bg-surface/80 backdrop-blur-xl border border-surface-variant shadow-2xl"
      >
        <p className="font-label-caps text-[12px] uppercase tracking-widest text-gold-accent mb-2">
          Signal Interrupted
        </p>
        <h1 className="font-headline-editorial text-2xl md:text-3xl text-on-surface mb-3">
          {title}
        </h1>
        <p className="text-text-secondary text-sm leading-relaxed mb-6">
          {description}
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a
            href={retryHref}
            className="min-h-11 inline-flex items-center justify-center bg-gold-accent hover:bg-gold-bright text-background font-working-title text-sm font-bold px-6 py-3 rounded-full transition-colors duration-200"
          >
            {ctaLabel}
          </a>
          <Link
            href="/property"
            className="min-h-11 inline-flex items-center justify-center border border-surface-variant hover:border-gold-accent/50 text-text-secondary hover:text-text-primary font-working-title text-sm px-6 py-3 rounded-full transition-colors duration-200"
          >
            Browse Directory
          </Link>
        </div>
      </div>
    </div>
  );
}
