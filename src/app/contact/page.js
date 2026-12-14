import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import Link from "next/link";
import ContactClient from "./ContactClient";
import "./contact.css";

export const metadata = {
  alternates: { canonical: "/contact" },
  title: "Contact · ScoutIt",
  description:
    "Reach the ScoutIt team. Questions about a listing, joining as a broker or provider, or anything else about the platform.",
};

// The contact surface.
//
// Deliberately does NOT publish a phone number, office address, or support
// mailbox. The architecture note in the master plan lists those as future
// placeholder modules, `scoutit.space` currently has no MX records, and
// Standing Rule 3 forbids rendering what cannot be sourced. Publishing a
// channel nobody answers is the bug this page exists to fix, not a decoration
// to keep.

export default async function ContactPage({ searchParams }) {
  const params = await searchParams;
  const rawTopic = Array.isArray(params?.topic) ? params.topic[0] : params?.topic;
  const rawType = Array.isArray(params?.type) ? params.type[0] : params?.type;
  const initialTopic = rawTopic || rawType || "general";
  const rawVertical = Array.isArray(params?.vertical) ? params.vertical[0] : params?.vertical;
  const initialVertical = typeof rawVertical === "string" ? rawVertical : "";

  const isSupport = initialTopic === "support" || initialTopic === "vip_support";
  const isEnterprise = initialTopic === "enterprise";

  return (
    <>
      <Header />
      <main className="contact-page">
        <div className="contact-shell">
          <div className="contact-nav-back">
            <Link href="/property" className="contact-back-link">
              ← Back to Directory
            </Link>
          </div>
          <header className="contact-header">
            <h1 className="contact-title">
              {isEnterprise ? "Enterprise Preview" : isSupport ? "Support" : "Contact"}
            </h1>
            <p className="contact-lede">
              {isEnterprise
                ? "Enterprise registration is not open yet. You can explore an interactive preview of the workspace on the Enterprise page, or send a general platform question below."
                : isSupport
                ? "Get help with your account, a technical issue, or Pioneer support."
                : "Send a question to the ScoutIt team."}
            </p>
          </header>

          <ContactClient initialTopic={initialTopic} initialVertical={initialVertical} />

          <aside className="contact-aside">
            <h2 className="contact-aside-title">Faster routes</h2>
            <ul className="contact-aside-list">
              <li><Link href="/property">Find a listing to enquire about</Link></li>
              <li><Link href="/dashboard/inbox">Open your Inbox</Link></li>
            </ul>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}
