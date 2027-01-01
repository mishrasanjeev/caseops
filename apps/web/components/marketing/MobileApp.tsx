import { QRCodeSVG } from "qrcode.react";

import { Container } from "@/components/ui/Container";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import { GOOGLE_PLAY_BADGE_SRC } from "@/lib/google-play-badge";
import { siteConfig } from "@/lib/site";

// The website mark from Logo.tsx on the app icon's #0b1220 tile, so the QR
// centre matches the icon people see on the Play Store listing.
const CASEOPS_MARK_DATA_URI = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<rect width="24" height="24" rx="5" fill="#0b1220"/>' +
    '<g transform="translate(3 2.625) scale(.75)" fill="none" stroke="#fff" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round">' +
    '<path d="M4 6.5C4 5.67 4.67 5 5.5 5H14l6 6v7.5c0 .83-.67 1.5-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12Z"/>' +
    '<path d="M14 5v5.5c0 .28.22.5.5.5H20"/><path d="M8 13h8M8 16h5"/></g></svg>',
)}`;

export const GOOGLE_PLAY_QR_LABEL = "QR code for CaseOps on Google Play";

const capabilities = [
  {
    title: "Today and Calendar",
    body: "Hearings, deadlines and tasks for the day and the week ahead.",
  },
  {
    title: "Matters",
    body: "Find a matter by matter code or a supported case identifier. Open it for status, activity and notes, and add a note when your role allows it.",
  },
  {
    title: "Tasks and drafts",
    body: "Your task queue, and saved drafts to read away from the desk.",
  },
  {
    title: "Files",
    body: "Upload supported files to an active matter when you have permission. Read PDF, image and text attachments in the app.",
  },
];

export function GooglePlayBadge({ className }: { className?: string }) {
  // The badge is an image of text, so the shared Tooltip names the link with
  // the badge's own words and shows them on hover and keyboard focus.
  return (
    <Tooltip label="Get it on Google Play">
      <a
        href={siteConfig.mobileApp.googlePlayUrl}
        className={cn(
          "inline-block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-700)]",
          className,
        )}
      >
        <img
          src={GOOGLE_PLAY_BADGE_SRC}
          alt="Get it on Google Play"
          width={646}
          height={250}
          className="h-[60px] w-auto"
        />
      </a>
    </Tooltip>
  );
}

export function MobileApp() {
  return (
    // Focusable so the hero's #mobile link hands keyboard focus here, not
    // just the scroll position (the same contract as the skip link's <main>).
    <section
      id="mobile"
      tabIndex={-1}
      aria-labelledby="mobile-heading"
      className="scroll-mt-20 border-t border-[var(--color-line-2)] py-20 focus:outline-none md:py-28"
    >
      <Container>
        <div className="grid gap-12 md:grid-cols-[minmax(0,1fr)_16rem] md:items-start lg:gap-20">
          <div>
            <p className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
              Android app · on Google Play
            </p>
            <h2
              id="mobile-heading"
              className="font-display mt-3.5 max-w-[20ch] text-balance text-[clamp(2rem,1.2rem+2.6vw,3.25rem)] font-normal leading-[1.05] tracking-[-0.024em] text-[var(--color-ink)]"
            >
              Your matters, between court and chambers.
            </h2>
            <p className="mt-3.5 max-w-[56ch] text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
              Sign in with your existing CaseOps account. Available records and actions depend
              on your workspace and role, exactly as they do on the web.
            </p>

            <dl className="mt-8 grid max-w-3xl gap-x-10 border-t border-[var(--color-line)] sm:grid-cols-2">
              {capabilities.map((item) => (
                <div key={item.title} className="border-b border-[var(--color-line)] py-4">
                  <dt className="text-[0.9375rem] font-medium text-[var(--color-ink)]">{item.title}</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-[var(--color-mute)]">
                    {item.body}
                  </dd>
                </div>
              ))}
            </dl>

            <p className="mt-6 max-w-[65ch] text-sm leading-relaxed text-[var(--color-mute)]">
              The iOS app is not yet in the App Store. On iPhone and iPad, use the web app in
              the browser.
            </p>

            <GooglePlayBadge className="-ml-2 mt-6 md:hidden" />
          </div>

          <figure className="hidden flex-col items-center rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 md:flex">
            <QRCodeSVG
              value={siteConfig.mobileApp.googlePlayUrl}
              size={176}
              // Q keeps the URL at version 6, which has no alignment pattern
              // under the centre mark; H would need version 7 and cover one.
              level="Q"
              marginSize={2}
              bgColor="#ffffff"
              fgColor="#0b1220"
              title={GOOGLE_PLAY_QR_LABEL}
              role="img"
              aria-label={GOOGLE_PLAY_QR_LABEL}
              imageSettings={{
                src: CASEOPS_MARK_DATA_URI,
                width: 36,
                height: 36,
                excavate: true,
              }}
            />
            <figcaption className="mt-4 text-center text-sm leading-snug text-[var(--color-ink-2)]">
              Scan with your Android phone&rsquo;s camera to open the listing.
            </figcaption>
            <GooglePlayBadge className="mt-3" />
          </figure>
        </div>
      </Container>
    </section>
  );
}
