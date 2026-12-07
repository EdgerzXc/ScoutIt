"use client";

import Link from "next/link";
import ScoutItWordmark from "@/components/brand/ScoutItWordmark";
import ScoutItMark from "@/components/brand/ScoutItMark";
import { CookieSettings } from "@/components/analytics/CookieConsent";

// ═══════════════════════════════════════════════════════════════
// SOCIAL LINKS — icons kept, URLs deliberately empty.
//
// Removed 2026-08-08. The footer previously linked to
// linkedin.com/company/scoutit, twitter.com/scoutit_ph and
// instagram.com/scoutit_ph — none of which are confirmed to be ours.
// ═══════════════════════════════════════════════════════════════
const SOCIAL_LINKS = [
  {
    name: "LinkedIn",
    url: null,
    icon: (
      <>
        <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
        <rect x="2" y="9" width="4" height="12" />
        <circle cx="4" cy="4" r="2" />
      </>
    ),
  },
  {
    name: "Twitter",
    url: null,
    icon: (
      <path d="M23 3a10.9 10.9 0 0 1-3.14 1.53 4.48 4.48 0 0 0-7.86 3v1A10.66 10.66 0 0 1 3 4s-4 9 5 13a11.64 11.64 0 0 1-7 2c9 5 20 0 20-11.5a4.5 4.5 0 0 0-.08-.83A7.72 7.72 0 0 0 23 3z" />
    ),
  },
  {
    name: "Instagram",
    url: null,
    icon: (
      <>
        <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
      </>
    ),
  },
];

const FOOTER_SECTIONS = [
  {
    title: "Browse Spaces",
    links: [
      { label: "All Spaces", href: "/property" },
      { label: "Offices & Commercial", href: "/property?type=Commercial" },
      { label: "Homes & Condos", href: "/property?type=Residential" },
      { label: "Restaurants & Retail", href: "/property?type=Restaurants" },
      { label: "Event Venues", href: "/property?type=Venues" },
      { label: "Short-Term Stays", href: "/property?type=STR" },
      { label: "Hotels & Resorts", href: "/property?type=Hospitality" },
    ],
  },
  {
    title: "Market & Posts",
    links: [
      { label: "Market Feed", href: "/stratosphere", tooltip: "Live local market activity and updates" },
      { label: "Live Requests", href: "/stratosphere?view=radar", tooltip: "See what buyers and tenants are looking for" },
      { label: "Post a Request", href: "/stratosphere?action=post", tooltip: "Share a space need or listing update" },
      { label: "Market Articles", href: "/intel", tooltip: "Property briefings and district guides" },
      { label: "Explore by Layer", href: "/descent", tooltip: "Step through ScoutIt's 6 platform layers" },
      { label: "Saved Spaces", href: "/wishlist", tooltip: "Your bookmarked spaces and comparisons" },
    ],
  },
  {
    title: "Trusted Pros",
    links: [
      { label: "Licensed Brokers", href: "/brokers" },
      { label: "Photographers", href: "/photographers", tooltip: "Space and 3D tour photographers" },
      { label: "Market Researchers", href: "/researchers" },
      { label: "Event Planners", href: "/event-planners" },
      { label: "Verified Badges", href: "/badges", tooltip: "How ScoutIt badges and credentials work" },
      { label: "Plans & Pricing", href: "/pricing", tooltip: "Subscriptions and Connects pricing" },
    ],
  },
  {
    title: "Company & Help",
    links: [
      { label: "About ScoutIt", href: "/about" },
      { label: "How It Works", href: "/platform-tour", tooltip: "Guided walkthrough of ScoutIt" },
      { label: "How to List a Space", href: "/tutorials/owner-publish", tooltip: "Step-by-step guide for property owners" },
      { label: "Enterprise", href: "/enterprise", tooltip: "Tools for multi-property teams" },
      { label: "Your Workspace", href: "/dashboard", tooltip: "Manage listings, messages, and saved spaces" },
      { label: "Contact & Help", href: "/contact?topic=support", tooltip: "Reach ScoutIt support" },
    ],
  },
];

const QUICK_LANES = [
  { label: "Spaces", href: "/property", tooltip: "Browse all properties and spaces" },
  { label: "Updates", href: "/stratosphere?view=radar", tooltip: "Live market posts and property requests" },
  { label: "Articles", href: "/intel", tooltip: "Market reports and district guides" },
  { label: "Brokers", href: "/brokers", tooltip: "Find licensed real estate brokers" },
  { label: "Saved", href: "/wishlist", tooltip: "View your saved spaces" },
  { label: "Workspace", href: "/dashboard", tooltip: "Open your personal dashboard" },
];

export default function Footer() {
  const activeSocials = SOCIAL_LINKS.filter((s) => s.url);
  return (
    <footer className="global-footer" role="contentinfo">
      <div className="footer-container">
        <div className="footer-branding">
          <ScoutItWordmark href="/" className="footer-brand" leading={<ScoutItMark />} />
          <p className="footer-tagline">
            Space intelligence for the Philippines. Clear property listings, local market updates, and direct connections.
          </p>

          {/* Quick links for 1-tap navigation on mobile and desktop */}
          <div className="footer-quick-bar" aria-label="Quick navigation links">
            <span className="quick-bar-label">QUICK LINKS</span>
            <div className="quick-bar-track">
              {QUICK_LANES.map((lane) => (
                <Link key={lane.label} href={lane.href} title={lane.tooltip} className="quick-bar-chip">
                  {lane.label}
                </Link>
              ))}
            </div>
          </div>

          {/* Renders nothing while every SOCIAL_LINKS url is null */}
          {activeSocials.length > 0 && (
            <div className="footer-socials">
              {activeSocials.map((s) => (
                <a
                  key={s.name}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.name}
                  className="social-link"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    {s.icon}
                  </svg>
                </a>
              ))}
            </div>
          )}
        </div>

        <nav className="footer-nav-cols" aria-label="Footer navigation">
          {FOOTER_SECTIONS.map((section) => (
            <div key={section.title} className="nav-col">
              <h2>{section.title}</h2>
              {section.links.map((link) =>
                link.isExternal ? (
                  <a key={link.label} href={link.href} title={link.tooltip}>
                    {link.label}
                  </a>
                ) : (
                  <Link key={link.label} href={link.href} title={link.tooltip}>
                    <span>{link.label}</span>
                  </Link>
                )
              )}
            </div>
          ))}
        </nav>
      </div>

      <div className="footer-bottom">
        <div className="footer-bottom-container">
          <p className="footer-legal">
            © {new Date().getFullYear()} ScoutIt. Space Intelligence Platform. Real-estate services facilitated through ScoutIt are subject to applicable Philippine law, including RA 9646 where relevant. All rights reserved.
          </p>
          <div className="footer-meta-links">
            <Link href="/terms">Terms of Service</Link>
            <span className="meta-separator">•</span>
            <Link href="/privacy">Privacy Policy</Link>
            <span className="meta-separator">•</span>
            <Link href="/contact">Contact</Link>
            <CookieSettings />
          </div>
        </div>
      </div>

      <style jsx global>{`
        .global-footer {
          background: var(--surface2);
          border-top: 1px solid var(--border);
          padding: 64px 24px calc(100px + env(safe-area-inset-bottom, 0px));
          font-family: var(--font-body, sans-serif);
          color: var(--text-secondary);
          position: relative;
          z-index: 10;
        }

        .footer-container {
          max-width: 1200px;
          margin: 0 auto;
          display: grid;
          grid-template-columns: 1.1fr 2.9fr;
          gap: 56px;
          margin-bottom: 40px;
        }

        .footer-branding {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .footer-brand {
          font-family: var(--font-display);
          font-weight: 400;
          font-size: 26px;
          letter-spacing: 0.12em;
          text-decoration: none;
          line-height: 1;
        }

        .footer-brand .brand-scout { color: var(--text-primary); }
        .footer-brand .brand-s,
        .footer-brand .brand-it { color: var(--accent); }

        .footer-tagline {
          font-size: 14px;
          line-height: 1.6;
          color: var(--text-secondary);
          max-width: 320px;
          margin: 0;
        }

        /* Fast lanes quick bar */
        .footer-quick-bar {
          display: flex;
          flex-direction: column;
          gap: 8px;
          margin-top: 8px;
          padding-top: 16px;
          border-top: 1px dashed var(--border);
        }

        .quick-bar-label {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--accent);
          letter-spacing: 0.1em;
          text-transform: uppercase;
        }

        .quick-bar-track {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }

        .quick-bar-chip {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--text-secondary);
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid var(--border);
          border-radius: 4px;
          padding: 5px 9px;
          min-height: 32px;
          display: inline-flex;
          align-items: center;
          text-decoration: none;
          transition: border-color 0.2s, color 0.2s, background 0.2s;
        }

        .quick-bar-chip:hover {
          border-color: var(--accent);
          color: var(--accent-bright);
          background: rgba(var(--accent-rgb), 0.08);
        }

        .footer-socials {
          display: flex;
          gap: 12px;
          margin-top: 8px;
        }

        .social-link {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 36px;
          height: 36px;
          border-radius: 50%;
          border: 1px solid rgba(var(--text-primary-rgb), 0.1);
          color: var(--text-secondary);
          transition: color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, transform 0.25s ease;
        }

        .social-link svg {
          width: 16px;
          height: 16px;
        }

        .social-link:hover {
          color: var(--accent);
          border-color: var(--accent);
          background: rgba(var(--accent-rgb), 0.08);
          transform: translateY(-2px);
        }

        .footer-nav-cols {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 28px;
        }

        .nav-col {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .nav-col h2 {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          font-weight: 600;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--accent);
          margin: 0 0 8px;
          padding-bottom: 6px;
          border-bottom: 1px solid rgba(var(--accent-rgb), 0.2);
        }

        .nav-col a {
          font-size: 13px;
          color: var(--text-secondary);
          text-decoration: none;
          line-height: 1.4;
          padding: 4px 0;
          min-height: 34px;
          display: inline-flex;
          align-items: center;
          transition: color 0.2s ease, transform 0.2s ease;
          width: fit-content;
        }

        .nav-col a:hover {
          color: var(--accent-bright);
          transform: translateX(2px);
        }

        .footer-support-link {
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .footer-live-badge {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: var(--accent-bright);
          background: rgba(var(--accent-rgb), 0.1);
          border: 1px solid rgba(var(--accent-rgb), 0.3);
          border-radius: 4px;
          padding: 1px 6px;
          line-height: 1.4;
          transition: border-color 0.2s, background 0.2s;
        }

        .live-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #10b981;
          box-shadow: 0 0 6px rgba(16, 185, 129, 0.6);
          display: inline-block;
        }

        .footer-bottom {
          border-top: 1px solid rgba(var(--text-primary-rgb), 0.08);
          padding-top: 24px;
        }

        .footer-bottom-container {
          max-width: 1200px;
          margin: 0 auto;
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 16px;
        }

        .footer-legal {
          font-family: var(--font-mono), monospace;
          font-size: 12px;
          color: var(--text-secondary);
          line-height: 1.5;
          margin: 0;
          max-width: 680px;
        }

        .footer-meta-links {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px;
          font-family: var(--font-mono), monospace;
          font-size: 12px;
        }

        .footer-meta-links a {
          color: var(--text-secondary);
          text-decoration: none;
          transition: color 0.2s ease;
        }

        .footer-meta-links a:hover {
          color: var(--accent-bright);
        }

        .cookie-settings-trigger,
        .cookie-settings-actions button {
          min-height: 44px;
          border: 1px solid var(--border-solid);
          border-radius: 6px;
          background: transparent;
          color: var(--text-primary);
          font: 12px var(--font-mono);
          letter-spacing: 0.05em;
          text-transform: uppercase;
          padding: 8px 12px;
          cursor: pointer;
        }

        .cookie-settings-trigger {
          border-color: transparent;
          color: var(--text-secondary);
        }

        .cookie-settings-trigger:hover,
        .cookie-settings-actions button:hover {
          color: var(--accent-bright);
        }

        .cookie-settings-trigger:focus-visible,
        .cookie-settings-actions button:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 2px;
        }

        .cookie-settings-panel {
          box-sizing: border-box;
          width: min(calc(100% - 32px), 440px);
          max-height: calc(100% - 32px);
          margin: auto;
          overflow: auto;
          padding: 20px;
          border: 1px solid var(--border-solid);
          border-radius: 8px;
          background: var(--surface);
          color: var(--text-primary);
        }

        .cookie-settings-panel::backdrop {
          background: rgba(var(--bg-rgb), 0.72);
        }

        .cookie-settings-panel h2 {
          margin: 0 0 8px;
          font: 700 16px var(--font-mono);
          letter-spacing: 0.05em;
          text-transform: uppercase;
        }

        .cookie-settings-panel p {
          margin: 0 0 16px;
          color: var(--text-secondary);
          font: 14px/1.5 var(--font-body);
        }

        .cookie-settings-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .meta-separator {
          color: var(--text-muted);
          font-size: 12px;
        }

        /* Responsive Mobile Ergonomics (Antislop & Mobile Design) */
        @media (max-width: 900px) {
          .footer-container {
            grid-template-columns: 1fr;
            gap: 36px;
          }
          .footer-nav-cols {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 28px 20px;
          }
        }

        @media (max-width: 768px) {
          .global-footer {
            padding: 44px 16px calc(100px + env(safe-area-inset-bottom, 0px));
          }

          .footer-container {
            grid-template-columns: 1fr;
            gap: 32px;
            margin-bottom: 28px;
          }

          .footer-tagline {
            max-width: 100%;
          }

          /* 2-Column Balanced Grid on Mobile: eliminates endless single-column scroll */
          .footer-nav-cols {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 24px 14px;
          }

          .quick-bar-chip {
            min-height: 44px;
            padding: 8px 12px;
          }

          .nav-col a {
            min-height: 44px;
            padding: 8px 0;
          }

          .footer-bottom-container {
            flex-direction: column;
            align-items: flex-start;
            gap: 12px;
          }
        }

        @media (max-width: 480px) {
          .global-footer {
            padding: 36px 12px calc(100px + env(safe-area-inset-bottom, 0px));
          }

          .footer-nav-cols {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 22px 10px;
          }

          .nav-col h2 {
            font-size: 12px;
          }

          .quick-bar-chip {
            min-height: 44px;
            padding: 8px 12px;
          }

          .nav-col a {
            font-size: 12px;
            min-height: 44px;
            padding: 8px 0;
          }
        }

        /* WHITE LENS support */
        :global(body.light-mode) .quick-bar-chip {
          background: var(--surface);
          border-color: var(--border-solid);
          color: var(--text-secondary);
        }
        :global(body.light-mode) .quick-bar-chip:hover {
          background: var(--accent-dim);
          border-color: var(--accent);
          color: var(--accent);
        }
        :global(body.light-mode) .nav-col h2 {
          color: var(--accent);
          border-bottom-color: var(--accent-muted);
        }
        :global(body.light-mode) .nav-col a {
          color: var(--text-secondary);
        }
        @media (hover: hover) and (pointer: fine) {
          :global(body.light-mode) .nav-col a:hover {
            color: var(--accent);
          }
        }
      `}</style>
    </footer>
  );
}
