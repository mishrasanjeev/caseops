import type { ComponentType, ReactNode } from "react";

import { Container } from "@/components/ui/Container";
import { cn } from "@/lib/cn";

export type SlideTone = "light" | "ink" | "brand";

/** One section of an audience page. An ink slide carries `surface-ink`, so
 * everything inside it reads the same tokens and comes out light on ink. */
export function Slide({
  id,
  index,
  eyebrow,
  title,
  description,
  tone,
  headingLevel = 2,
  className,
  children,
}: {
  id: string;
  index: string;
  eyebrow: string;
  title: string;
  description: string;
  tone: SlideTone;
  headingLevel?: 1 | 2;
  className?: string;
  children: ReactNode;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";

  return (
    <section
      id={id}
      data-slide-index={index}
      className={cn(
        "border-b border-[var(--color-line-2)]",
        tone === "light" && "bg-[var(--color-bg)]",
        tone === "ink" && "surface-ink",
        tone === "brand" && "bg-[var(--color-bg-2)]",
        className,
      )}
    >
      <Container className="grid gap-10 py-20 md:py-28">
        <div className="max-w-3xl">
          <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">{eyebrow}</div>
          <Heading
            className={cn(
              "font-display mt-3.5 text-balance font-normal text-[var(--color-ink)]",
              headingLevel === 1
                ? "max-w-[18ch] text-[clamp(2.5rem,1.2rem+3.6vw,4rem)] leading-[1.03] tracking-[-0.028em]"
                : "max-w-[20ch] text-[clamp(2rem,1.2rem+2.6vw,3.25rem)] leading-[1.05] tracking-[-0.024em]",
            )}
          >
            {title}
          </Heading>
          <p className="mt-4 max-w-[56ch] text-pretty text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
            {description}
          </p>
        </div>

        <div>{children}</div>
      </Container>
    </section>
  );
}

/** One entry of a ruled list: a hairline, a title with its icon, a paragraph. */
export function PitchCard({
  title,
  body,
  icon: Icon,
  className,
}: {
  title: string;
  body: string;
  icon?: ComponentType<{ className?: string }>;
  className?: string;
}) {
  return (
    <article className={cn("border-t border-[var(--color-line)] pb-6 pt-5", className)}>
      <h3 className="flex items-start gap-2.5 text-[1.0625rem] font-medium leading-snug tracking-[-0.012em] text-[var(--color-ink)]">
        {Icon ? <Icon className="mt-[0.2rem] h-4 w-4 shrink-0 text-[var(--color-ink-3)]" /> : null}
        {title}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">{body}</p>
    </article>
  );
}

export function ReviewRow({
  icon: Icon,
  title,
  body,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  body: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-[0.2rem] h-4 w-4 shrink-0 text-[var(--color-ink-3)]" />
      <div className="min-w-0 flex-1">
        <div className="text-[0.9375rem] font-medium text-[var(--color-ink)]">{title}</div>
        <p className="mt-1 text-sm leading-relaxed text-[var(--color-mute)]">{body}</p>
      </div>
    </div>
  );
}

export function MetricCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div data-testid="marketing-metric" className="min-w-0 border-t border-[var(--color-line)] pt-4">
      <div
        className={cn(
          "min-w-0 leading-tight text-[var(--color-ink)] [overflow-wrap:anywhere]",
          /[a-z]/i.test(value)
            ? "text-xl font-medium tracking-[-0.015em]"
            : "font-display tabular text-4xl font-normal",
        )}
      >
        {value}
      </div>
      <div className="mt-2 text-xs font-medium text-[var(--color-mute-2)]">{label}</div>
      {note ? (
        <div className="mt-1 text-[12.5px] leading-relaxed text-[var(--color-mute)]">{note}</div>
      ) : null}
    </div>
  );
}

export function PitchNav({
  persona,
  slides,
}: {
  persona: "Law firms" | "General counsels" | "Solo lawyers";
  slides: readonly { id: string; label: string }[];
  contactEmail: string;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--color-line)] bg-[var(--color-bg)]">
      <Container className="flex min-h-16 items-center justify-between gap-6 py-3">
        <a href="/" className="flex items-center gap-3 text-sm">
          <span className="font-display text-xl tracking-[-0.015em] text-[var(--color-ink)]">
            CaseOps
          </span>
          <span className="hidden text-[var(--color-mute-2)] md:inline">
            · for {persona.toLowerCase()}
          </span>
        </a>

        <nav aria-label="Pitch sections" className="hidden items-center gap-5 lg:flex">
          {slides.map((slide) => (
            <a
              key={slide.id}
              href={`#${slide.id}`}
              className="text-[13.5px] text-[var(--color-mute)] transition-colors hover:text-[var(--color-ink)]"
            >
              {slide.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href="/"
            className="hidden rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] md:inline-flex"
          >
            Home
          </a>
          <a
            href={`/demo/${persona === "Solo lawyers" ? "solo-lawyers" : persona === "Law firms" ? "law-firms" : "general-counsels"}`}
            className="inline-flex items-center rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 py-1.5 text-sm font-medium text-[var(--color-bg)] hover:bg-[var(--color-ink-2)]"
          >
            Talk to us
          </a>
        </div>
      </Container>
    </header>
  );
}

/** Links between the three audience pages, as a row of underlined tabs. */
export function PersonaSwitch({
  active,
}: {
  active: "firms" | "gcs" | "solos";
}) {
  const items: { id: typeof active; label: string; href: string }[] = [
    { id: "firms", label: "Law firms", href: "/law-firms" },
    { id: "gcs", label: "General counsels", href: "/general-counsels" },
    { id: "solos", label: "Solo lawyers", href: "/solo-lawyers" },
  ];
  return (
    <div className="flex flex-wrap gap-x-6 border-b border-[var(--color-line)] text-sm">
      {items.map((it) => (
        <a
          key={it.id}
          href={it.href}
          aria-current={active === it.id ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 py-2 font-medium transition-colors",
            active === it.id
              ? "border-[var(--color-ink)] text-[var(--color-ink)]"
              : "border-transparent text-[var(--color-mute)] hover:text-[var(--color-ink)]",
          )}
        >
          {it.label}
        </a>
      ))}
    </div>
  );
}
