import type { Metadata } from "next";
import { headers } from "next/headers";

import { Footer } from "@/components/marketing/Footer";
import { Nav } from "@/components/marketing/Nav";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SkipLink } from "@/components/ui/SkipLink";
import {
  DELHI_NCR_ANCHOR,
  DELHI_NCR_CITIES,
  HIGH_COURT_RESOURCE_PATH,
  HIGH_COURTS,
  LISTED_CITIES,
  LOCATION_KIND_LABEL,
  highCourtById,
  seatInCity,
  type HighCourt,
  type ListedCity,
} from "@/lib/seo/location-keywords";
import { siteConfig } from "@/lib/site";

const path = HIGH_COURT_RESOURCE_PATH;
const title = "Legal software for lawyers near India's High Courts";
const description =
  "All 25 Indian High Courts with their seats, benches and the cities they cover, and practical guidance on CNRs, bench-aware matter records and hearing sources.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: {
    type: "article",
    url: `${siteConfig.url}${path}`,
    title,
    description,
  },
};

const articleJsonLd = {
  "@context": "https://schema.org",
  "@type": "Article",
  headline: title,
  description,
  mainEntityOfPage: `${siteConfig.url}${path}`,
  inLanguage: "en-IN",
  articleSection: "Practice operations",
  author: { "@type": "Organization", name: siteConfig.ownership.legalOwner },
  publisher: {
    "@type": "Organization",
    name: siteConfig.ownership.legalOwner,
    url: siteConfig.url,
  },
};

const breadcrumbJsonLd = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: siteConfig.name, item: siteConfig.url },
    { "@type": "ListItem", position: 2, name: title, item: `${siteConfig.url}${path}` },
  ],
};

const sections = [
  { id: "availability", label: "Availability" },
  { id: "practice", label: "What to record" },
  { id: "caseops", label: "CaseOps and its limits" },
  { id: DELHI_NCR_ANCHOR, label: "Delhi NCR" },
  { id: "directory", label: "High Court directory" },
  { id: "questions", label: "Questions" },
] as const;

const practiceSteps = [
  {
    title: "Keep the CNR, case number and matter code separate",
    body: "A CNR identifies the case in the court's records. The case type, number and year identify it in cause lists and orders. Your matter code is the firm's own reference. Store all three and never substitute one for another; a missing CNR should stay visibly missing rather than be filled with a guess.",
  },
  {
    title: "Record the seat or bench",
    body: "Several High Courts sit at more than one place: Bombay at Mumbai, Nagpur, Chhatrapati Sambhajinagar, Goa (Porvorim) and the Kolhapur circuit bench; Madras at Chennai and Madurai; Karnataka at Bengaluru, Dharwad and Kalaburagi. Record which seat or bench a matter is before, because filing, listing and the cause list follow it.",
  },
  {
    title: "Treat cause lists and next dates as sourced evidence",
    body: "Note where each listing or next date came from (the court's cause list, an order, a provider update or a colleague) and when. Recheck it against the court's own record before the hearing, and resolve conflicting dates by review rather than by overwriting.",
  },
  {
    title: "Tie compliance dates to the order that set them",
    body: "Attach the order or judgment that gives a direction, link reply and compliance dates to it, and give each date an owner. Mark ambiguous directions for review instead of guessing a deadline.",
  },
  {
    title: "Restrict access matter by matter",
    body: "Where conflicts or confidentiality require it, matter-level restrictions should override broad team access, and every access change should leave an audit trail.",
  },
] as const;

const linkClass = "font-medium underline underline-offset-4";

function citiesFor(court: HighCourt): ListedCity[] {
  return [...DELHI_NCR_CITIES, ...LISTED_CITIES].filter((listed) => listed.highCourtId === court.id);
}

function CityName({ listed }: { listed: ListedCity }) {
  const seat = seatInCity(listed);
  return (
    <>
      {listed.name}
      {listed.aliases.length > 0 ? ` (${listed.aliases.join(", ")})` : null}
      {seat ? (
        <span className="text-[var(--color-mute)]">
          {" "}
          · {listed.seatLocation ? `${seat.name} ` : ""}
          {LOCATION_KIND_LABEL[seat.kind]}
        </span>
      ) : null}
    </>
  );
}

function HighCourtEntry({ court }: { court: HighCourt }) {
  const cities = citiesFor(court);
  return (
    <section
      id={court.id}
      data-high-court={court.id}
      className="min-w-0 scroll-mt-24 border-t border-[var(--color-line)] pt-5"
    >
      <h3 className="font-medium text-[var(--color-ink)]">{court.name}</h3>
      <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm leading-relaxed sm:grid-cols-[8.5rem_minmax(0,1fr)]">
        <dt className="font-medium text-[var(--color-ink)]">Seat and benches</dt>
        <dd>
          {court.locations
            .map((location) => `${location.name} (${LOCATION_KIND_LABEL[location.kind]})`)
            .join(" · ")}
        </dd>
        <dt className="font-medium text-[var(--color-ink)]">States and UTs</dt>
        <dd>{court.jurisdiction.join(", ")}</dd>
        <dt className="font-medium text-[var(--color-ink)]">Cities listed</dt>
        <dd>
          {cities.length > 0 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {cities.map((listed) => (
                <li key={listed.name} data-city={listed.name}>
                  <CityName listed={listed} />
                </li>
              ))}
            </ul>
          ) : (
            "No city from this directory's list; see the seat above."
          )}
        </dd>
        <dt className="font-medium text-[var(--color-ink)]">In CaseOps</dt>
        <dd>
          {court.courtSync
            ? "Listed for court sync. Suggested hearing dates arrive with their source for a lawyer to accept or reject; confirm your bench and case type with a sample matter first."
            : "Not in court sync. Use eCourts case tracking where the case identity is eligible and the provider is enabled for your workspace, or record hearings manually."}
        </dd>
      </dl>
    </section>
  );
}

const ncrGroups = [
  { courtId: "delhi-high-court", state: "Delhi" },
  { courtId: "allahabad-high-court", state: "Uttar Pradesh" },
  { courtId: "punjab-and-haryana-high-court", state: "Haryana" },
] as const;

export default async function LegalSoftwareIndianHighCourtsPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <script
        id="high-courts-article-jsonld"
        nonce={nonce}
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />
      <script
        id="high-courts-breadcrumb-jsonld"
        nonce={nonce}
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <SkipLink />
      <Nav />
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <header className="border-b border-[var(--color-line)] bg-[var(--color-bg-2)] py-12 md:py-16">
          <Container>
            <p className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
              Practice operations / High Courts
            </p>
            <h1 className="font-display mt-3.5 max-w-[24ch] text-balance text-[clamp(2.25rem,1.3rem+3vw,3.5rem)] font-normal leading-[1.05] tracking-[-0.024em] text-[var(--color-ink)]">
              {title}
            </h1>
            <p className="mt-5 max-w-[70ch] text-lg leading-relaxed text-[var(--color-ink-2)]">
              {description}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button href="#directory" variant="primary">Browse the directory</Button>
              <Button href="/demo/resource" variant="outline">Request a demo</Button>
            </div>
          </Container>
        </header>

        <Container className="py-10 md:py-14">
          <nav aria-label="On this page" className="border-b border-[var(--color-line)] pb-6">
            <ul className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-[var(--color-ink-2)]">
              {sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="underline underline-offset-4">
                    {section.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <article className="mt-10 min-w-0 space-y-14 text-[var(--color-ink-2)]">
            <section id="availability" className="max-w-[70ch] scroll-mt-24">
              <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                Offered online across India
              </h2>
              <p className="mt-4 leading-relaxed">
                CaseOps is web software that legal teams use online, wherever they practise in
                India. The courts and cities on this page describe court geography so that a
                matter record names the right forum. Listing a place here is not a claim that
                CaseOps has a physical presence, staff or existing customers there, and CaseOps is
                not affiliated with any court.
              </p>
            </section>

            <section id="practice" className="max-w-[70ch] scroll-mt-24">
              <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                Running High Court matters: what to record
              </h2>
              <p className="mt-4 leading-relaxed">
                Whatever software an advocate or firm uses, these five records decide whether a
                High Court matter can be prepared and audited without rebuilding it from memory.
              </p>
              <ol className="mt-7 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
                {practiceSteps.map((step, index) => (
                  <li key={step.title} className="grid gap-3 py-6 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
                    <span className="tabular text-sm font-medium text-[var(--color-mute)]">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <h3 className="font-medium text-[var(--color-ink)]">{step.title}</h3>
                      <p className="mt-2 leading-relaxed">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section id="caseops" className="max-w-[70ch] scroll-mt-24">
              <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                What CaseOps does for High Court practice, and its limits
              </h2>
              <p className="mt-4 leading-relaxed">
                CaseOps links intake, matter workspaces, hearings, notices, documents,
                review-first drafting and matter billing for Indian legal teams. Matter access and
                lifecycle changes are governed and audited.
              </p>
              <p className="mt-4 leading-relaxed">
                Court sync is listed for the Supreme Court of India and the Delhi, Bombay,
                Karnataka, Madras and Telangana High Courts. Suggested hearing dates arrive with
                their source for a lawyer to accept or reject. Other courts use eCourts case
                tracking or manual entry.
              </p>
              <p className="mt-4 leading-relaxed">
                eCourts case tracking needs an eligible case identity and a provider that is
                enabled for the workspace under its current terms, credentials and budget. A
                listed court is not a guarantee that every bench, case type or listing returns a
                record. When tracking is unavailable, hearings are recorded manually with their
                source noted.
              </p>
              <p className="mt-4 leading-relaxed">
                Read more for{" "}
                <a className={linkClass} href="/law-firms">law firms</a>,{" "}
                <a className={linkClass} href="/general-counsels">general counsels and in-house teams</a>{" "}
                and <a className={linkClass} href="/solo-lawyers">solo advocates</a>, use the{" "}
                <a className={linkClass} href="/resources/legal-matter-management-india">
                  matter management checklist
                </a>{" "}
                in a demo, or review <a className={linkClass} href="/pricing">current plans</a>.
              </p>
            </section>

            <section id={DELHI_NCR_ANCHOR} className="max-w-[70ch] scroll-mt-24">
              <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                Delhi NCR: one market, three High Courts
              </h2>
              <p className="mt-4 leading-relaxed">
                Delhi NCR is one commercial market but not one jurisdiction. A firm or corporate
                legal team working across it usually has matters before more than one High Court,
                so record the forum on each matter rather than assuming one court for the region.
              </p>
              <dl className="mt-6 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
                {ncrGroups.map((group) => {
                  const court = highCourtById(group.courtId);
                  const cities = DELHI_NCR_CITIES.filter((listed) => listed.highCourtId === group.courtId);
                  return (
                    <div key={group.courtId} className="grid gap-2 py-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
                      <dt className="font-medium text-[var(--color-ink)]">
                        <a className="underline underline-offset-4" href={`#${court.id}`}>{court.name}</a>
                      </dt>
                      <dd className="leading-relaxed">
                        {cities.map((listed) => listed.aliases.length > 0
                          ? `${listed.name} (${listed.aliases.join(", ")})`
                          : listed.name).join(", ")}{" "}
                        <span className="text-[var(--color-mute)]">({group.state})</span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
              <p className="mt-6 leading-relaxed">
                Court sync is listed for the Delhi High Court. Allahabad High Court and Punjab and
                Haryana High Court matters use eCourts case tracking where eligible, or manual
                entry. In-house teams tracking litigation and contracts across these forums can
                keep them in one portfolio; see{" "}
                <a className={linkClass} href="/general-counsels">CaseOps for general counsels</a>.
              </p>
            </section>

            <section id="directory" tabIndex={-1} className="scroll-mt-24 focus:outline-none">
              <div className="max-w-[70ch]">
                <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                  High Court directory: seats, benches and cities
                </h2>
                <p className="mt-4 leading-relaxed">
                  All 25 High Courts, the states and union territories each covers, and the cities
                  in this directory that fall within each. Bench allocation by district follows
                  notifications and can change; where a city is not itself a seat or bench, only
                  the High Court is named. Verify against the court&apos;s own notifications before
                  filing.
                </p>
              </div>
              <nav aria-label="High Courts" className="mt-6">
                <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                  {HIGH_COURTS.map((court) => (
                    <li key={court.id}>
                      <a className="underline underline-offset-4" href={`#${court.id}`}>
                        {court.name.replace(/ High Court$/, "")}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="mt-8 grid gap-x-10 gap-y-8 lg:grid-cols-2">
                {HIGH_COURTS.map((court) => (
                  <HighCourtEntry key={court.id} court={court} />
                ))}
              </div>
            </section>

            <section id="questions" className="max-w-[70ch] scroll-mt-24">
              <h2 className="font-display text-[1.625rem] leading-tight tracking-[-0.018em] text-[var(--color-ink)] md:text-[2rem]">
                Common questions
              </h2>
              <dl className="mt-5 space-y-6">
                <div>
                  <dt className="font-medium text-[var(--color-ink)]">Does CaseOps claim a local presence near my High Court?</dt>
                  <dd className="mt-2 leading-relaxed">No. CaseOps is offered online, and the same product is available whichever High Court you practise before. What varies by court is data access: court sync is listed for six courts, and other courts rely on eCourts case tracking where eligible, or manual entry.</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-ink)]">Is a CNR enough to track a High Court case?</dt>
                  <dd className="mt-2 leading-relaxed">A CNR, or an exact case number with its court, can make a tracked-case lookup possible. It does not guarantee that a provider has every bench, record or current date, so keep the source and timestamp visible and verify before a hearing.</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-ink)]">Why do some cities appear with two names?</dt>
                  <dd className="mt-2 leading-relaxed">Several cities are known by more than one name or spelling, such as Gurugram and Gurgaon, Bengaluru and Bangalore, or Prayagraj and Allahabad. Each appears once, with the other spellings in brackets.</dd>
                </div>
                <div>
                  <dt className="font-medium text-[var(--color-ink)]">Is this directory legal advice on jurisdiction?</dt>
                  <dd className="mt-2 leading-relaxed">No. Territorial jurisdiction and bench allocation depend on statute, notifications and the facts of a matter. Check the High Court&apos;s own notifications before filing.</dd>
                </div>
              </dl>
            </section>
          </article>
        </Container>
      </main>
      <Footer />
    </>
  );
}
