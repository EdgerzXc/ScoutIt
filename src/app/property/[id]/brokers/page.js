import BrokersClient from "./BrokersClient";
import { notFound } from "next/navigation";

import { loadPublicProperty, PublicCmsUnavailableError } from "@/lib/publicPropertyRouteData";
import PublicRegistryUnavailable from "@/components/property/PublicRegistryUnavailable";
import { siteUrl } from "@/lib/siteUrl";

export async function generateMetadata({ params }) {
  const resolvedParams = await params;
  let property;
  try {
    property = await loadPublicProperty(resolvedParams.id);
  } catch (err) {
    if (err instanceof PublicCmsUnavailableError) {
      return {
        title: `Authorized Brokers · ${resolvedParams.id} | ScoutIt`,
        robots: { index: false, follow: false },
      };
    }
    throw err;
  }
  if (!property) notFound();

  const slug = property.slug || resolvedParams.id;
  return {
    title: `Authorized Brokers · ${property.title || slug} | ScoutIt`,
    description: "Verified Philippine real estate brokers authorized for this asset.",
    // Declare our own canonical, otherwise src/app/property/layout.js's
    // "/property" canonical is inherited here too.
    alternates: { canonical: siteUrl(`/property/${slug}/brokers`) },
  };
}

export default async function BrokersRoute({ params }) {
  const resolvedParams = await params;
  let property;
  try {
    property = await loadPublicProperty(resolvedParams.id);
  } catch (err) {
    if (err instanceof PublicCmsUnavailableError) {
      return (
        <PublicRegistryUnavailable
          retryHref={`/property/${encodeURIComponent(resolvedParams.id)}/brokers`}
          description="Our connection to the public property registry is temporarily updating. Please refresh to load the broker roster."
          ctaLabel="Reload Roster"
        />
      );
    }
    throw err;
  }
  if (!property) notFound();

  return <BrokersClient slug={property.slug || resolvedParams.id} />;
}
