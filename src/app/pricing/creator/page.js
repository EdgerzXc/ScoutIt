"use client";

import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ConnectsExplainer from "@/components/pricing/ConnectsExplainer";
import PilotPaymentControls, { PilotPaymentNotice } from "@/components/pricing/PilotPaymentControls";
import Link from "next/link";
import { Check } from "lucide-react";
import styles from "@/components/pricing/PricingDetail.module.css";
import {
  MONETIZATION_PHASES,
  PIONEER_ACCESS_BADGE_TEXT,
  resolveMonetizationPhase,
} from "@/lib/monetizationGate";

const TIERS = [
  {
    name: "Starry Lens",
    price: "₱0",
    period: "free",
    description: "Start contributing and verifying platform intelligence.",
    connects: "1 Connect / month + earn per submission",
    features: [
      "Up to 5 portfolio photos / 2 active jobs",
      "Access basic bounty tasks",
      "Earn Connects per verified submission",
      "Basic roster placement"
    ],
    highlight: false,
    buttonText: "Current Plan"
  },
  {
    name: "Solar Shooter",
    price: "₱199",
    period: "monthly",
    description: "Build your client base with a verified identity.",
    connects: "5 Connects / month + earn per submission",
    features: [
      "Up to 30 portfolio photos / 10 active jobs",
      "Priority Bounty Task Access",
      "Verified portfolio profile badge",
      "Pitch directly to owner listings"
    ],
    highlight: false,
    buttonText: "Upgrade to Solar"
  },
  {
    name: "Cluster Architect",
    price: "₱599",
    period: "monthly",
    description: "For serious visual professionals & data officers.",
    connects: "12 Connects / month + earn per submission",
    features: [
      "Up to 100 portfolio photos / 30 active jobs",
      "Managed portfolio media hosting",
      "Priority Roster Placement",
      "Full Job Analytics Dashboard",
      "Read access to Deep Intel (for research)"
    ],
    highlight: true,
    buttonText: "Upgrade to Cluster"
  },
  {
    name: "Universe Visual",
    price: "₱1,499",
    period: "monthly",
    description: "The backbone of ScoutIt intelligence & visuals.",
    connects: "25 Connects / month + earn per submission",
    features: [
      "Unlimited portfolio photos / active jobs",
      "Video & 360 Virtual Tour support",
      "Editorial feature consideration",
      "Qualified project routing eligibility",
      "Bounty creation rights"
    ],
    highlight: false,
    buttonText: "Contact Sales"
  }
];

export default function CreatorPricingPage() {
  const phase = resolveMonetizationPhase();
  const isZeroPaywall = phase === MONETIZATION_PHASES.PILOT_ZERO_PAYWALL;

  return (
    <div className="pricing-layout">
      <Header />
      <main className="pricing-main relative overflow-hidden pb-36 sm:pb-24">
        
        <div className={`${styles.ambient} pricing-detail-ambient absolute top-[-10%] left-[20%] w-[500px] h-[500px] bg-gold-accent/10 rounded-full blur-[120px] pointer-events-none`}></div>
        <div className={`${styles.ambient} absolute bottom-[-10%] right-[10%] w-[600px] h-[600px] bg-surface-alt/20 rounded-full blur-[100px] pointer-events-none`}></div>

        <header className="pricing-header z-10 relative text-center">
          <div className="text-center mb-4 max-w-7xl mx-auto px-4">
            <Link href="/pricing" className="text-gold-accent font-mono text-xs uppercase tracking-wider hover:text-on-surface transition-colors inline-flex min-h-11 items-center">
              ← Back to Personas
            </Link>
          </div>
          <span className="vector-label text-gold-accent tracking-[0.12em] uppercase text-xs font-bold mb-3 block drop-shadow-md px-4">
            COMMERCIAL ARCHITECTURE // SPECIALIST PLANS
          </span>
          <h1 className="page-title text-2xl sm:text-4xl md:text-5xl font-display-md text-text-primary mb-3 sm:mb-6 drop-shadow-lg px-4 max-w-3xl mx-auto">
            Present Your <span className="text-gold-accent">Spatial Work</span>
          </h1>
          <p className="page-subtitle text-xs sm:text-base md:text-lg text-text-secondary max-w-2xl mx-auto leading-relaxed mb-6 px-4">
            Photographers, researchers, and event specialists bring spaces to life. Higher tiers add portfolio hosting, verified identity credentials, and project routing eligibility.
          </p>
        </header>

        <PilotPaymentNotice />
        <p className="text-center text-xs font-mono text-text-muted max-w-2xl mx-auto px-4 mb-8">
          Planned monthly launch rates and post-pilot tier features, paused during pilot and subject to change before billing opens.
        </p>

        <div className="pricing-grid z-10 relative w-full max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 px-4">
          {TIERS.map((tier) => (
            <div 
              key={tier.name} 
              className={`flex flex-col rounded-2xl p-6 relative overflow-hidden cursor-default backdrop-blur-md ${styles.card} ${tier.highlight ? styles.featuredCard : ""}`}
              style={tier.highlight ? { "--pricing-detail-tint": "var(--amethyst-dim)" } : undefined}
            >
              {tier.highlight && (
                <>
                  <div className={`${styles.accentBar} absolute top-0 left-0 w-full h-1`}></div>
                  <div className={`${styles.ambient} absolute -bottom-24 -right-24 w-48 h-48 bg-gold-accent/10 rounded-full blur-3xl`}></div>
                </>
              )}

              <div className="mb-6">
                <h2 className={`text-2xl font-working-title mb-3 ${tier.highlight ? 'text-gold-accent drop-shadow-sm' : 'text-on-surface'}`}>
                  {tier.name}
                </h2>
                <div className="flex flex-col gap-1 mb-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-display-md text-text-primary">{tier.price}</span>
                    {tier.price !== "₱0" && <span className="text-xs font-mono text-text-muted uppercase tracking-wider">/ {tier.period}</span>}
                  </div>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed min-h-[2.5rem]">
                  {tier.description}
                </p>
              </div>

              <div className={`flex items-center gap-2 mb-5 px-3 py-2 rounded-lg ${styles.connects} ${tier.highlight ? styles.connectsFeatured : ""}`}>
                <span className="text-gold-accent font-mono font-bold text-sm">◈</span>
                <span className={`text-xs font-mono font-semibold ${tier.highlight ? 'text-gold-accent' : 'text-text-secondary'}`}>{tier.connects}</span>
              </div>

              <ul className="flex flex-col gap-3 flex-1 mb-8">
                {tier.features.map((feature, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Check className={`mt-0.5 flex-shrink-0 ${tier.highlight ? 'text-gold-accent' : 'text-text-secondary'}`} size={14} strokeWidth={3} />
                    <span className="text-xs text-on-surface leading-snug">{feature}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-auto">
                <PilotPaymentControls role="photographer" tier={tier.name} source="pricing-creator" />
              </div>
            </div>
          ))}
        </div>
        <ConnectsExplainer />
      </main>
      <Footer />

      <style jsx>{`
        .pricing-layout {
          min-height: 100vh;
          min-height: 100dvh;
          display: flex;
          flex-direction: column;
          background: var(--bg);
        }

        .pricing-main {
          flex: 1;
          padding: 60px 0 120px 0;
          display: flex;
          flex-direction: column;
          align-items: center;
        }

        .pricing-header {
          text-align: center;
          margin-bottom: 60px;
        }
      `}</style>
    </div>
  );
}
