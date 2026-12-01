// Single source of truth for site identity. Review every TODO before launch:
// trust pages and schema.org Organization markup read from here.
export const SITE = {
  name: 'FoodFantasy',
  url: 'https://foodfantasy.in',
  tagline: 'Verified nutrition facts for Indian packaged foods and restaurant menus',
  // TODO(owner): create this mailbox (or replace it) before launch. The Contact page shows it.
  contactEmail: 'contact@foodfantasy.in',
  // TODO(owner): legal name of the person or company that runs the site (shown on About/Terms).
  operator: 'FoodFantasy',
  // TODO(owner): jurisdiction for Terms of Use.
  jurisdiction: 'India',
  locale: 'en_IN',
  lang: 'en-IN',
} as const;

export const absoluteUrl = (pathname: string) => new URL(pathname, SITE.url).href;
