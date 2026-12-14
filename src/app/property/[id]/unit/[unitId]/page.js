import UnitMasterPage from "@/components/property/UnitMasterPage";
import { notFound } from "next/navigation";

import { loadPublicProperty, PublicCmsUnavailableError, resolvePublicChildSpace } from "@/lib/publicPropertyRouteData";
import PublicRegistryUnavailable from "@/components/property/PublicRegistryUnavailable";
import { stripPremiumFields } from "@/lib/premiumFields";
import { siteUrl } from "@/lib/siteUrl";
import { childSpaceDisplayName, getPropertyHierarchy } from "@/lib/propertyHierarchy";

// ═══════════════════════════════════════════════════════════════
// ONE CACHED LOAD FOR BOTH generateMetadata AND THE PAGE.
//
// 🔴 WAS `fetchProperties(apiKey, baseId)` — a RAW, UNCACHED Airtable table
// scan, run on every single request, purely to build a <title>.
//
// That slowness had a visible SEO cost. Next streams metadata it cannot
// resolve quickly: the deployed unit page was emitting only three <meta> tags
// in <head> and pushing title/description/og to the END OF THE BODY. The
// parent /property/[id] page, which is not doing an uncached scan, had its
// full head intact. Same framework, same metadata shape — the difference was
// how long generateMetadata took to return.
//
// `getCmsBundle()` is memory-cached for 60s and Redis-cached for 12 hours, and
// Next dedupes it across generateMetadata and the page render — so this route
// went from THREE data loads per request (metadata scan + page load + the
// client's own /api/cms fetch) to one shared, cached read.
// ═══════════════════════════════════════════════════════════════
export async function generateMetadata({ params }) {
  const resolvedParams = await params;
  let match;
  try {
    match = await loadPublicProperty(resolvedParams.id);
  } catch (err) {
    if (err instanceof PublicCmsUnavailableError) {
      return {
        title: `Space Registry Refreshing · ${resolvedParams.id} | ScoutIt`,
        robots: { index: false, follow: false },
      };
    }
    throw err;
  }
  if (!match) notFound();
  const unit = resolvePublicChildSpace(match, resolvedParams.unitId);
  if (!unit) notFound();

  // A-118: this was `/og-default.jpg`, a file that does not exist in `public/`.
  // Every share card that fell back to it pointed at a 404 — and for units that
  // is the COMMON path, not the edge one, because the fallback survives whenever
  // a unit has no photo of its own. `/api/og` is the branded card this codebase
  // already builds and maintains (same wordmark as the root OG image), needs no
  // parameters, and cannot drift from the brand the way a checked-in jpg would.
  let imageUrl = siteUrl("/api/og");
  const isSample = Boolean(match.is_sample);
  const unitIndex = match.units_inventory.indexOf(unit);
  const hierarchy = getPropertyHierarchy(match);
  const displayName = childSpaceDisplayName(unit.name, unitIndex, match);
  const seoTitle = `${displayName} · ${match.title} | ScoutIt`;
  const seoDescription = `${hierarchy.childLabel} at ${match.title}${unit.size ? `, ${unit.size} sqm` : ""}. Explore its floor plan, layout, and listing context on ScoutIt.`;
  const url = siteUrl(`/property/${match.slug || resolvedParams.id}/unit/${resolvedParams.unitId}`);
  const photo = Array.isArray(unit.photos) && unit.photos.length > 0
    ? unit.photos.find(Boolean)
    : (unit.image || unit.photo);

  if (photo) {
    imageUrl = photo;
  } else {
    const propPhoto = Array.isArray(match.photos) ? match.photos.find(Boolean) : (match.photo || match.image);
    if (propPhoto) imageUrl = propPhoto;
  }

  return {
    title: seoTitle,
    description: seoDescription,
    // Pre-human testing lock (A-413): keep all unit detail pages noindex while
    // testing data is live; restore `isSample ? ...` at launch.
    robots: { index: false, follow: true },
    alternates: { canonical: url },
    ...(isSample ? {} : {
      openGraph: {
        title: seoTitle,
        description: seoDescription,
        url,
        siteName: "ScoutIt",
        images: [{ url: imageUrl, width: 1200, height: 630, alt: seoTitle }],
        locale: "en_US",
        type: "website",
      },
      twitter: {
        card: "summary_large_image",
        title: seoTitle,
        description: seoDescription,
        images: [imageUrl],
      },
    }),
  };
}

// ── SERVER-RENDER THE UNIT BODY (2026-08-08 · ACTION 01_NOW D2) ─────
// This body used to be "Loading Unit Intelligence…" for anyone without JS,
// while generateMetadata above produced a perfectly good <title> around it.
// Unit pages are the largest unrealised SEO asset on ScoutIt — each child Space
// is genuinely distinct content — so an empty body here was the original SEO
// thesis going unbanked.
//
// Uses the SAME `findProperty` as generateMetadata, so Next serves both from
// one cached read instead of scanning Airtable twice per request.
//
// ⚠️ PUBLIC, ANONYMOUS SURFACE. Server components serialise props into the
// HTML, so the record is stripped to the `starry` (public) tier before it
// reaches the client — same guard as /property and /hubs/[slug] (§45).
export default async function UnitRoute({ params }) {
  const resolvedParams = await params;
  let match;
  try {
    match = await loadPublicProperty(resolvedParams.id);
  } catch (err) {
    if (err instanceof PublicCmsUnavailableError) {
      return (
        <PublicRegistryUnavailable
          retryHref={`/property/${encodeURIComponent(resolvedParams.id)}/unit/${encodeURIComponent(resolvedParams.unitId)}`}
          description="Our connection to the public property registry is temporarily updating. Please refresh to load this space."
          ctaLabel="Reload Space"
        />
      );
    }
    throw err;
  }
  if (!match || !resolvePublicChildSpace(match, resolvedParams.unitId)) notFound();
  const initialProperty = stripPremiumFields(match, "starry");

  return (
    <UnitMasterPage
      slug={resolvedParams.id}
      unitId={resolvedParams.unitId}
      initialProperty={initialProperty}
    />
  );
}
