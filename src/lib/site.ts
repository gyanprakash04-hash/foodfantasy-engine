// Single source of truth for site identity. Trust pages and schema.org Organization markup
// read from here. Fields set to null are rendered ONLY when filled in, so the site never
// shows a placeholder name. `npm run prelaunch` fails until the required ones are set.

export interface Editor {
  /** Real full name, exactly as the person wants it published. */
  name: string;
  /** e.g. "Founder & Editor", "Data reviewer". */
  role: string;
  /** One or two factual sentences about relevant background. No invented credentials. */
  bio: string;
  /** Formal qualification, if any, e.g. "Registered Dietitian (IDA)". Leave out if none. */
  credential?: string;
  /** Public profile (LinkedIn, personal site) that confirms the person exists. */
  profileUrl?: string;
}

function resolveGaId(): string | null {
  const fromVite = (import.meta as { env?: Record<string, string | undefined> }).env?.PUBLIC_GA_MEASUREMENT_ID;
  const fromNode = typeof process !== 'undefined' ? process.env?.PUBLIC_GA_MEASUREMENT_ID : undefined;
  const raw = (fromVite ?? fromNode ?? 'G-M3Q0ZSYBE5').trim();
  return /^G-[A-Z0-9]{4,}$/.test(raw) ? raw : null;
}

export const SITE = {
  name: 'FoodFantasy',
  url: 'https://foodfantasy.in',
  tagline: 'Verified nutrition facts for Indian packaged foods and restaurant menus',
  locale: 'en_IN',
  lang: 'en-IN',

  // ---- OWNER INPUT REQUIRED (see docs/LAUNCH-CHECKLIST.md) ----
  contactEmail: 'contact@foodfantasy.in',
  /** Set to true only after a test email to contactEmail has actually arrived in an inbox. */
  contactEmailVerified: true,
  publisher: {
    /** 'Organization' for a company/firm, 'Person' for an individual publisher. */
    type: 'Organization' as 'Organization' | 'Person',
    /** Registered business name or the individual's full name. null = not yet provided. */
    legalName: 'Azzure Media Private Limited' as string | null,
    /** City. Shown on Contact and in Organization markup. */
    locality: 'Noida' as string | null,
    region: 'Uttar Pradesh' as string | null,
    country: 'India',
    /** Year the publication started. */
    foundingYear: 2026 as number | null,
  },
  /** People accountable for the content. Only real, named people. */
  editors: [
    {
      name: 'Gyan Prakash Kumar',
      role: 'Founder & Editorial Lead',
      bio: 'Digital media and data systems operator managing structured consumer information platforms, specializing in verified nutrition label and QSR menu data aggregation.',
      profileUrl: 'https://www.linkedin.com/in/gyanprakashkumar',
    },
  ] as Editor[],
  jurisdiction: 'India',
  /**
   * Google Analytics 4, read from PUBLIC_GA_MEASUREMENT_ID at build time (Cloudflare Workers Builds
   * variable or .env). Unset falls back to the production ID; set it to an empty string to build
   * without the tag. Anything that isn't a G-XXXX ID is ignored. Privacy policy describes it.
   */
  ga4MeasurementId: resolveGaId(),
} as const;

export const publisherName = () => SITE.publisher.legalName ?? SITE.name;

/** "Noida, Uttar Pradesh" (or null when not set). */
export const publisherPlace = () =>
  SITE.publisher.locality ? [SITE.publisher.locality, SITE.publisher.region].filter(Boolean).join(', ') : null;

export const absoluteUrl = (pathname: string) => new URL(pathname, SITE.url).href;

export function organizationJsonLd(): Record<string, unknown> {
  const p = SITE.publisher;
  return JSON.parse(
    JSON.stringify({
      '@type': 'Organization',
      '@id': `${SITE.url}/#org`,
      name: SITE.name,
      legalName: p.legalName ?? undefined,
      url: `${SITE.url}/`,
      logo: `${SITE.url}/favicon.svg`,
      email: SITE.contactEmailVerified ? SITE.contactEmail : undefined,
      foundingDate: p.foundingYear ? String(p.foundingYear) : undefined,
      address: p.locality
        ? { '@type': 'PostalAddress', addressLocality: p.locality, addressRegion: p.region ?? undefined, addressCountry: 'IN' }
        : undefined,
      publishingPrinciples: `${SITE.url}/editorial-policy/`,
      employee: SITE.editors.length
        ? SITE.editors.map((e) => ({ '@type': 'Person', name: e.name, jobTitle: e.role, url: e.profileUrl }))
        : undefined,
    })
  );
}
