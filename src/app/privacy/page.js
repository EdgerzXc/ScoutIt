import LegalDoc from "@/components/legal/LegalDoc";
import { CONTACT_RETENTION_DAYS } from "@/lib/contactRetention";
import { CURRENT_TERMS_EFFECTIVE_DATE, CURRENT_TERMS_VERSION } from "@/lib/legalVersions";

export const metadata = {
  alternates: { canonical: "/privacy" },
  title: "Privacy Policy",
  description:
    "How ScoutIt currently collects, uses, retains, and protects data during the invited pilot.",
};

const SECTIONS = [
  {
    num: "01",
    title: "Our privacy-first architecture",
    body: `ScoutIt ("ScoutIt," "we," "us," or "our") is an independently operated platform committed to protecting personal data. This Privacy Policy describes the collection, processing, storage, disclosure, and protection of personal data during the invited pilot, with reference to Republic Act No. 10173 and applicable National Privacy Commission guidance. It is not a claim of completed registration or legal certification.

ScoutIt is engineered around principles of data minimization and privacy-by-default. We collect personal data only to the extent strictly necessary to deliver spatial intelligence, secure platform interactions, and maintain account integrity. Public discovery, spatial browsing, and personal wishlist curation stay locally on your device by default.`,
  },
  {
    num: "02",
    title: "Personal data we collect",
    body: `We collect personal data through voluntary submission, platform usage, and account interactions:
— Basic Users / Seekers: Full name, email address, password hash, selected role identity, and platform communication preferences.
— Licensed Brokers: Professional Regulation Commission (PRC) License Number, PRC ID expiration date, Accredited Integrated Professional Organization (AIPO) membership details, brokerage affiliation, and professional identity documents.
— Property Claimants & Ownership Verification: Government-issued identification (Philippine Passport, Driver's License, UMID, PhilID, or PRC License), Land Titles (Transfer Certificate of Title, Condominium Certificate of Title), Real Property Tax (RPT) Declarations, official amilyar tax receipts, developer Contracts to Sell (CTS), and notarized Special Powers of Attorney (SPA) or corporate Secretary's Certificates.
— Pioneer Charter & Badge Applicants: Professional credentials, agency affiliation, portfolio links, and attestation statements submitted for Pioneer Charter seats and honors.
— Service Providers (Photographers, Researchers, Event Planners): Portfolio media, verification credentials, professional bio, and service specialties.
— Submission and Telemetry Data: Property submission details, photos, spatial descriptions, geotagged bounty proofs, search filters, and interaction logs.

ScoutIt does not currently collect, process, or store payment-card or bank-account credentials. Subscription billing and Connect purchases are disabled during the invited pilot; no payment provider has been selected.`,
  },
  {
    num: "03",
    title: "On-device Ledger sovereignty",
    body: `Your private wishlist, tagged spaces, saved search categories, and collection boards ("The Ledger") are stored within your local web browser storage by default. ScoutIt servers do not inspect, extract, or log your Ledger until you voluntarily create an account and execute server synchronization.`,
  },
  {
    num: "04",
    title: "Ephemeral chat and retention rules",
    body: `Handshake Chat message contents are temporary. Closing a chat thread initiates a seven (7) day read-only operational retention window. Upon expiration of the 7-day window, message body text is permanently purged from active database storage, leaving non-message deal metadata (timestamps, participant IDs, status flags) for audit trails.

If a chat thread is flagged for harassment, fraudulent listing activity, or terms violations prior to purging, the message data is isolated under restricted access for Trust & Safety review until case resolution.`,
  },
  {
    num: "05",
    title: "Lawful bases for processing under DPA Section 12 & 13",
    body: `Pursuant to Section 12 and Section 13 of the DPA, ScoutIt processes personal data under the following lawful bases:
• Consent: You have given explicit consent upon account registration or voluntary submission.
• Contractual Necessity: Processing is required to execute the Terms of Service, manage account access, deliver Connects, and maintain platform features.
• Legitimate Interests: Processing is required to secure the Platform, detect fraudulent listings, prevent scrapers, and optimize spatial intelligence workflows.
• Legal Obligation: Processing is required to comply with Philippine statutory mandates, tax rules, or law enforcement orders.

We do not sell, rent, or trade your personal data to third parties for commercial marketing.`,
  },
  {
    num: "06",
    title: "Third-party service providers and cross-border data transfers",
    body: `To maintain edge infrastructure, mapping, database storage, error monitoring, bot protection, and listing document extraction, ScoutIt shares minimal required personal data with trusted third-party service providers:

1. Vercel Inc. · Application Hosting & Edge Routing (United States / Global Edge) · Enterprise DPA, TLS 1.3 Encryption. Serves pages and API routes; loads Speed Insights performance telemetry (cookieless) only after you allow optional analytics (see Section 14).
2. Supabase Inc. · Encrypted Cloud Database Infrastructure (AWS AP-Southeast Singapore) · AES-256 Encryption at Rest, PostgreSQL Row Level Security (RLS). Issues the session tokens described in Section 14.
3. Mapbox Inc. · Geospatial Mapping & Geocoding APIs (United States / Global) · Anonymized Coordinate Telemetry. Address lookups run through ScoutIt's server proxy so the browser never carries the access token.
4. Google LLC · Gemini Flash PDF Extraction AI Worker (United States / Global) · Transient API Data Processing Agreement. Also Google Analytics (GA4) measurement, only when enabled and only after cookie consent (see Section 14).
5. Sentry (Functional Software, Inc.) · Error Telemetry (United States / Global) · Crash reports and performance traces from the web application. Source maps are not shipped to browsers; Sentry resolves stack traces from its own uploaded copies.
6. Cloudflare, Inc. · Turnstile Bot Protection (United States / Global) · The human-verification challenge on public forms (contact, inquiry, waitlist, appeals). Receives only what is needed to tell people from bots.
7. CARTO (CartoDB, Inc.) · Basemap Tiles (United States / Global Edge) · The dark-matter map tiles behind property maps and the spatial canvas. Receives tile requests and approximate viewports, not account data.

Under Section 21 of the DPA (Accountability for Transfer) and NPC Circular 2023-06 (Security of Personal Data), ScoutIt enforces legal contracts with offshore processors ensuring data protection standards comparable to RA 10173.`,
  },
  {
    num: "07",
    title: "Security policies and sentinel defense",
    body: `ScoutIt implements technical, organizational, and physical security measures, including TLS 1.3 transit encryption, AES-256 storage encryption, database Row Level Security (RLS) policies, strict access controls, and rate-limiting sentinel security layers. While we maintain robust infrastructure controls, no electronic transmission is 100% secure; you share responsibility for safeguarding account login credentials.`,
  },
  {
    num: "08",
    title: "Data retention and PII-Detachment Purge rules",
    body: `Personal data is retained only for as long as necessary to fulfill account operations, satisfy legal obligations, or resolve active disputes.

Messages sent through the public Contact form are handled under their own rule, separate from Handshake Chat in Section 03. Once ScoutIt has answered and closed such a message, the sender's name and email address are retained for ${CONTACT_RETENTION_DAYS} days and are then cleared, together with the request's masked network identifier. The question and ScoutIt's answer are retained without them, so the support record remains auditable while the sender ceases to be identifiable from it.

Upon receiving a verified Data Subject Erasure Request under Section 09 of the DPA, ScoutIt executes a PII-Detachment Purge. Personally Identifiable Information (name, email, phone, PRC credentials) is permanently deleted from active account tables. To protect platform spatial history and ecosystem integrity, underlying non-personal spatial telemetry, derivative 3D Vault media, architectural intelligence, and historical transaction milestones are retained, with ownership attributed to an unlinked system archive.`,
  },
  {
    num: "09",
    title: "Your rights under the Philippine Data Privacy Act",
    body: `Under Chapter IV, Section 16 of RA 10173, you possess the following rights:
1. Right to be Informed: To know how your data is collected and processed.
2. Right to Access: To request reasonable access to personal data held by ScoutIt.
3. Right to Object: To withdraw consent to optional data processing.
4. Right to Rectification: To dispute and correct inaccurate or incomplete data.
5. Right to Erasure or Blocking: To request deletion or blocking of personal data upon lawful grounds.
6. Right to Data Portability: To obtain a copy of your personal data in a structured, electronic format.
7. Right to File a Complaint: To lodge a formal complaint with the National Privacy Commission (privacy.gov.ph) if your rights are violated.

To exercise any right, contact our Data Protection Officer as provided in Section 11.`,
  },
  {
    num: "10",
    title: "Minors protocol",
    body: `The Platform is strictly restricted to individuals aged 18 and older. ScoutIt does not knowingly collect personal data from minors. If we discover that personal data of a minor has been collected without verified parental consent under NPC Circular 2024-03, it will be deleted immediately.`,
  },
  {
    num: "11",
    title: "Data Protection Officer (DPO) contact details",
    body: `ScoutIt has not yet published a verified Data Protection Officer mailbox or office address. During the invited pilot, use the official Contact surface for privacy requests. The owner must designate the responsible person and verify the receiving channel before this section names one.`,
  },
  {
    num: "12",
    title: "NPC registration & compliance status",
    body: `ScoutIt does not represent that an NPC registration, Data Processing System registration, or Sworn Declaration and Undertaking has been completed. The owner and Philippine counsel must close the applicable filing and documentation gates before any such statement is published.`,
  },
  {
    num: "13",
    title: "Property verification documents and sensitive personal information (SPI)",
    body: `Pursuant to Chapter III, Section 13 of Republic Act No. 10173 (Data Privacy Act of 2012) and National Privacy Commission guidelines, ScoutIt enforces rigorous, purpose-bound safeguards over Sensitive Personal Information (SPI) collected during property ownership verification:

1. PURPOSE LIMITATION (DPA SECTION 11): Government-issued IDs, Land Titles (TCT/CCT), tax declarations, and notarized authorizations are collected strictly and exclusively for verifying legitimate property ownership and representation authority to prevent unlawful hijacking of listings. These documents are never processed for advertising, never sold or monetized, and never indexed in public search engines.
2. ZERO-PUBLIC-EXPOSURE VAULT: All verification enclosures are transmitted via TLS 1.3 encryption and stored in an isolated, private cloud storage bucket ("claim-documents") with AES-256 server-side encryption and PostgreSQL Row Level Security (RLS). Under no circumstances are verification documents rendered on the public website or made visible to seekers or other platform users.
3. RESTRICTED ROLE-BASED ACCESS (RBAC): Only authorized compliance officers (Operations Managers and Super Admins) holding Multi-Factor Authentication (AAL2) credentials may inspect submitted verification documents. Document previews are generated on-demand as temporary, single-use signed URLs with a maximum lifespan of one (1) hour (3,600 seconds), after which they expire permanently.
4. WATERMARKING RECOMMENDATION: Claimants are explicitly encouraged to apply digital or handwritten watermarks across uploaded documents (e.g., "FOR SCOUTIT VERIFICATION ONLY"). The presence of a protective watermark does not impair the validity of the verification document.
5. RETENTION & DATA SUBJECT ERASURE: Verification documents are retained for the active duration of the listing to preserve the chain of custody and defend against adverse third-party claims under Section 13(f) of the DPA. Upon verified property delisting or account deletion, verification documents are permanently purged in accordance with our PII-Detachment Purge protocol, unless a legal hold is mandated by active dispute proceedings or law enforcement order.`,
  },
  {
    num: "14",
    title: "Cookie schedule and device identifiers",
    body: `What ScoutIt stores in your browser, and why. Nothing here is advertising: ScoutIt serves no ads and sells no data.

ESSENTIAL (the product does not work without these):
• Supabase session tokens (session cookies when signed in): prove you are signed in. They expire with the session; clearing them signs you out.
• scoutit_cookie_consent (localStorage): records whether you allowed or declined optional analytics so the banner does not ask repeatedly.

FUNCTIONAL (remembers choices you made):
• scoutit_display_mode, scoutit_lite_mode, scoutit_simple_mode, scoutit_active_workspace_role (localStorage): your appearance, performance, detail, and workspace lens choices. scoutit_presentation_choice_seen_v1 and scoutit_help_seen_v1 remember that you completed or dismissed the first-visit prompts. The optional Interactive homepage simulator is temporary and resets on a new page load.
• The Ledger (scoutit_reactions in localStorage): your private wishlist and saved spaces, on your device by default per Section 03.

ANALYTICS (only with your consent):
• Google Analytics (GA4: _ga, _gid and related): measures visits when configured with a measurement id, with storage starting DENIED under Google Consent Mode v2 until you choose Accept.
• Vercel Speed Insights: cookieless performance telemetry loaded only after you allow optional analytics, with private workspace paths excluded.
• First-party route-category telemetry (/api/telemetry/device): sends coarse route categories classified on your device (never raw private slugs or URLs) only after you allow optional analytics, using a server-derived masked identifier with no device cookie.

Legacy scout_did notice: ScoutIt no longer creates or uses the legacy scout_did device identifier or cookie. Any older scout_did entry found in your browser is cleared automatically.

Managing them: the cookie banner and the Cookie settings link in the page footer let you turn optional analytics on or off at any time on any page. Declining or turning them off stops future measurement while the product works identically either way. Clearing site data removes every entry above and restores defaults; signing out clears session tokens.`,
  },
  {
    num: "15",
    title: "Privacy policy updates",
    body: `ScoutIt reserves the right to modify this Privacy Policy to reflect system updates, regulatory changes, or NPC circular amendments. Material updates will be announced via in-app banners or registered email notifications. The "Effective Date" at the top indicates the latest revision date.`,
  },
];

export default function PrivacyPage() {
  return (
    <LegalDoc
      eyebrow="SYSTEM DISCLOSURE // PLATFORM GOVERNANCE"
      title="Privacy Policy"
      meta={`Version ${CURRENT_TERMS_VERSION}  ·  Effective ${CURRENT_TERMS_EFFECTIVE_DATE}  ·  Invited pilot`}
      intro="This invited-pilot notice describes the data ScoutIt currently handles, the providers involved, and the controls available to users. Browsing and saved spaces stay on the device by default. Philippine counsel and the designated privacy lead must review the notice before public commercial launch."
      sections={SECTIONS}
      related={{ href: "/terms", label: "Terms of Service" }}
    />
  );
}
