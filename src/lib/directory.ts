// Pure logic for the hyperlocal directory (/best/ hubs and /place/ profiles).
// No filesystem access here, so it is unit-tested directly; directory-data.ts loads the JSON.

export type OutletType = 'restaurant' | 'cafe' | 'dhaba' | 'cloud_kitchen' | 'sweet_shop';
export type RatingSource = 'none' | 'foodfantasy_field_visit' | 'foodfantasy_user_ratings' | 'licensed_third_party';

export interface MustTryDish {
  dish_name: string;
  dish_slug: string;
  mention_count: number;
  estimated_kcal_note: string | null;
}

export interface NearbyLink {
  slug: string;
  name: string;
  locality: string;
  outlet_type: OutletType;
  distance_km: number;
}

export interface Outlet {
  id: string;
  slug: string;
  name: string;
  outlet_type: OutletType;
  city: string;
  city_slug: string;
  locality: string;
  locality_slug: string;
  state: string;
  address: string;
  lat: number;
  lng: number;
  phone: string | null;
  price_for_two: number;
  is_pure_veg: boolean;
  rating: number | null;
  review_count: number;
  rating_source: RatingSource;
  bayesian_score: number;
  must_try_dishes: MustTryDish[];
  tags: {
    family_friendly: boolean;
    parking_available: boolean;
    late_night: boolean;
    rooftop: boolean;
    avg_wait_time?: string;
    hygiene_note?: string;
  };
  editorial_summary: string;
  pros: string[];
  cons: string[];
  faqs: { question: string; answer: string }[];
  is_claimed: boolean;
  status: 'published';
  published_at: string;
  data_source: 'field_visit' | 'owner_submission' | 'licensed_dataset';
  source_reference: string;
  verified_at: string;
  nearby: NearbyLink[];
}

/** Thin-content gate: a hub exists only when at least this many published outlets match. */
export const MIN_HUB_OUTLETS = 3;

export const OUTLET_TYPE_LABEL: Record<OutletType, string> = {
  restaurant: 'Restaurant',
  cafe: 'Cafe',
  dhaba: 'Dhaba',
  cloud_kitchen: 'Cloud kitchen',
  sweet_shop: 'Sweet shop',
};

export const RATING_SOURCE_LABEL: Record<RatingSource, string> = {
  none: 'Not yet rated',
  foodfantasy_field_visit: 'FoodFantasy field visits',
  foodfantasy_user_ratings: 'FoodFantasy reader ratings',
  licensed_third_party: 'Licensed third-party data',
};

/**
 * Only ratings FoodFantasy.in collected itself may be marked up as AggregateRating or shown on
 * the "Rated on FoodFantasy.in" badge. Google's review-snippet rules exclude ratings aggregated
 * from other sites, and a badge claiming someone else's rating as ours would be false.
 */
export const isFirstPartyRating = (o: Pick<Outlet, 'rating' | 'review_count' | 'rating_source'>) =>
  o.rating !== null && o.review_count > 0 && o.rating_source.startsWith('foodfantasy_');

export const placePath = (o: Pick<Outlet, 'slug'>) => `/place/${o.slug}/`;

export type HubKind = 'dish' | 'pure-veg-family' | 'rooftop-cafes' | 'late-night';

export interface Hub {
  slug: string;
  kind: HubKind;
  h1: string;
  title: string;
  description: string;
  city: string;
  citySlug: string;
  locality: string | null;
  /** Dish hubs only. */
  dish: { name: string; slug: string } | null;
  outlets: Outlet[];
}

export const hubPath = (h: Pick<Hub, 'slug'>) => `/best/${h.slug}/`;

const SILO_PREFIXES = ['pure-veg-family-restaurants', 'rooftop-cafes', 'late-night-food'] as const;

const dishMentions = (o: Outlet, dishSlug: string) => o.must_try_dishes.find((d) => d.dish_slug === dishSlug)?.mention_count ?? 0;

/** Deterministic: score, then (for dish hubs) how often the dish is recommended there, then volume, then name. */
export function rankOutlets(outlets: Outlet[], dishSlug?: string): Outlet[] {
  return [...outlets].sort(
    (a, b) =>
      b.bayesian_score - a.bayesian_score ||
      (dishSlug ? dishMentions(b, dishSlug) - dishMentions(a, dishSlug) : 0) ||
      b.review_count - a.review_count ||
      a.name.localeCompare(b.name) ||
      a.slug.localeCompare(b.slug)
  );
}

/**
 * Locality slugs repeat across cities ("civil-lines"). A locality key is the bare slug when it
 * is unique in the dataset, otherwise `{locality}-{city}`, so hub URLs never collide.
 */
export function localityKeys(outlets: Outlet[]): Map<string, string> {
  const cities = new Map<string, Set<string>>();
  for (const o of outlets) {
    const s = cities.get(o.locality_slug) ?? new Set<string>();
    s.add(o.city_slug);
    cities.set(o.locality_slug, s);
  }
  const out = new Map<string, string>();
  for (const o of outlets) {
    const key = `${o.city_slug}|${o.locality_slug}`;
    out.set(key, cities.get(o.locality_slug)!.size > 1 ? `${o.locality_slug}-${o.city_slug}` : o.locality_slug);
  }
  return out;
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    m.set(k, [...(m.get(k) ?? []), it]);
  }
  return m;
}

export function buildHubs(outlets: Outlet[], min = MIN_HUB_OUTLETS): Hub[] {
  const hubs: Hub[] = [];
  const locKey = localityKeys(outlets);
  const byLocality = groupBy(outlets, (o) => `${o.city_slug}|${o.locality_slug}`);

  for (const [key, locOutlets] of byLocality) {
    const placeSlug = locKey.get(key)!;
    const { locality, city, city_slug: citySlug } = locOutlets[0];
    const where = `${locality}, ${city}`;

    // Dish × locality
    const dishSlugs = [...new Set(locOutlets.flatMap((o) => o.must_try_dishes.map((d) => d.dish_slug)))].sort();
    for (const dishSlug of dishSlugs) {
      if (!dishSlug || SILO_PREFIXES.some((p) => dishSlug === p)) continue;
      const matching = locOutlets.filter((o) => o.must_try_dishes.some((d) => d.dish_slug === dishSlug));
      if (matching.length < min) continue;
      const name = mostCommon(matching.flatMap((o) => o.must_try_dishes.filter((d) => d.dish_slug === dishSlug).map((d) => d.dish_name)));
      hubs.push({
        slug: `${dishSlug}-in-${placeSlug}`,
        kind: 'dish',
        h1: `Best ${name} in ${where}`,
        title: `Best ${name} in ${locality}, ${city}: ${matching.length} Places Ranked`,
        description: `${matching.length} places in ${where} where ${name} is a must-try, ranked by a transparent Bayesian score, with price for two, pros and cons.`,
        city,
        citySlug,
        locality,
        dish: { name, slug: dishSlug },
        outlets: rankOutlets(matching, dishSlug),
      });
    }

    const rooftop = locOutlets.filter((o) => o.outlet_type === 'cafe' && o.tags.rooftop);
    if (rooftop.length >= min) {
      hubs.push({
        slug: `rooftop-cafes-in-${placeSlug}`,
        kind: 'rooftop-cafes',
        h1: `Rooftop Cafes in ${where}`,
        title: `Rooftop Cafes in ${locality}, ${city}: ${rooftop.length} Places Ranked`,
        description: `${rooftop.length} rooftop cafes in ${where}, ranked, with price for two, must-try dishes, pros and cons.`,
        city,
        citySlug,
        locality,
        dish: null,
        outlets: rankOutlets(rooftop),
      });
    }

    const lateNight = locOutlets.filter((o) => o.tags.late_night);
    if (lateNight.length >= min) {
      hubs.push({
        slug: `late-night-food-in-${placeSlug}`,
        kind: 'late-night',
        h1: `Late-Night Food in ${where}`,
        title: `Late-Night Food in ${locality}, ${city}: ${lateNight.length} Places`,
        description: `${lateNight.length} places in ${where} that serve late at night, ranked, with must-try dishes and price for two.`,
        city,
        citySlug,
        locality,
        dish: null,
        outlets: rankOutlets(lateNight),
      });
    }
  }

  // City-level silo
  for (const [citySlug, cityOutlets] of groupBy(outlets, (o) => o.city_slug)) {
    const pv = cityOutlets.filter(
      (o) => o.is_pure_veg && o.tags.family_friendly && (o.outlet_type === 'restaurant' || o.outlet_type === 'dhaba')
    );
    if (pv.length < min) continue;
    const city = cityOutlets[0].city;
    hubs.push({
      slug: `pure-veg-family-restaurants-in-${citySlug}`,
      kind: 'pure-veg-family',
      h1: `Pure Veg Family Restaurants in ${city}`,
      title: `Pure Veg Family Restaurants in ${city}: ${pv.length} Places Ranked`,
      description: `${pv.length} pure vegetarian, family-friendly restaurants in ${city}, ranked, with price for two, must-try dishes, pros and cons.`,
      city,
      citySlug,
      locality: null,
      dish: null,
      outlets: rankOutlets(pv),
    });
  }

  hubs.sort((a, b) => a.slug.localeCompare(b.slug));
  const seen = new Set<string>();
  for (const h of hubs) {
    if (seen.has(h.slug)) throw new Error(`[directory] two hubs resolve to /best/${h.slug}/`);
    seen.add(h.slug);
  }
  return hubs;
}

export const hubsForOutlet = (hubs: Hub[], o: Pick<Outlet, 'id'>) => hubs.filter((h) => h.outlets.some((x) => x.id === o.id));

/** The dish a hub card should spotlight: the hub's dish, else the outlet's most recommended one. */
export const spotlightDish = (o: Outlet, hub?: Pick<Hub, 'dish'>): MustTryDish | undefined =>
  (hub?.dish && o.must_try_dishes.find((d) => d.dish_slug === hub.dish!.slug)) || o.must_try_dishes[0];

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** FAQs for a hub, every answer derived from the published records (nothing invented). */
export function hubFaqs(h: Hub): { question: string; answer: string }[] {
  const where = h.locality ? `${h.locality}, ${h.city}` : h.city;
  const subject = h.dish ? `${h.dish.name} in ${where}` : h.h1.replace(/^Best /, '').toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const top = h.outlets[0];
  const rated = h.outlets.filter((o) => o.rating !== null);
  const prices = h.outlets.map((o) => o.price_for_two);
  const veg = h.outlets.filter((o) => o.is_pure_veg);
  return [
    {
      question: h.dish ? `Which place ranks first for ${subject}?` : `Which place ranks first on this list?`,
      answer: rated.length
        ? `${top.name} ranks first with a weighted score of ${top.bayesian_score.toFixed(2)} out of 5. The score blends each outlet's own rating with a site-wide average, so a place with only a handful of ratings cannot jump ahead of one with hundreds.`
        : `None of these ${h.outlets.length} places has a rating yet, so they are listed by how often visitors recommend ${h.dish ? h.dish.name : 'their signature dishes'}. ${top.name} is listed first.`,
    },
    {
      question: `What is the price for two at these places?`,
      answer:
        Math.min(...prices) === Math.max(...prices)
          ? `All ${h.outlets.length} places list a price for two of about ${rupees(prices[0])}.`
          : `Across the ${h.outlets.length} places listed, the price for two ranges from ${rupees(Math.min(...prices))} to ${rupees(Math.max(...prices))}. Prices are as verified on the date shown on each outlet's page.`,
    },
    {
      question: `Are there pure vegetarian options in ${where}?`,
      answer: veg.length
        ? `${veg.length} of the ${h.outlets.length} places on this list ${veg.length === 1 ? 'is' : 'are'} pure veg: ${veg.map((o) => o.name).join(', ')}.`
        : `None of the ${h.outlets.length} places on this list is pure veg. Check each outlet's page for its vegetarian dishes.`,
    },
  ];
}

export interface NutritionLink { label: string; href: string }

const STOP = new Set(['and', 'with', 'the', 'of', 'in', 'style', 'special', 'masala', 'fry']);

/**
 * Links a dish to FoodFantasy nutrition pages whose name contains every meaningful word of the
 * dish name, then always to the Thali Calculator. Deliberately strict: a wrong nutrition link is
 * worse than none.
 */
export function nutritionLinksForDish(
  dishName: string,
  products: { name: string; href: string }[],
  limit = 2
): NutritionLink[] {
  const tokens = dishName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
  const matches = tokens.length
    ? products
        .filter((p) => {
          const words = new Set(p.name.toLowerCase().split(/[^a-z0-9]+/));
          return tokens.every((t) => words.has(t) || words.has(`${t}s`));
        })
        .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
        .slice(0, limit)
        .map((p) => ({ label: `${p.name} nutrition facts`, href: p.href }))
    : [];
  return [...matches, { label: 'Build your plate in the Indian Thali Calculator', href: '/tools/indian-thali-calculator/' }];
}

/** schema.org type per outlet type. */
export const schemaType = (t: OutletType) =>
  t === 'restaurant' || t === 'dhaba' ? 'Restaurant' : t === 'cafe' ? 'CafeOrCoffeeShop' : 'FoodEstablishment';

export function placeJsonLd(o: Outlet, url: string): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify({
      '@type': schemaType(o.outlet_type),
      '@id': `${url}#place`,
      name: o.name,
      url,
      address: {
        '@type': 'PostalAddress',
        streetAddress: o.address,
        addressLocality: o.locality,
        addressRegion: o.state,
        addressCountry: 'IN',
      },
      geo: { '@type': 'GeoCoordinates', latitude: o.lat, longitude: o.lng },
      telephone: o.phone ?? undefined,
      priceRange: `${rupees(o.price_for_two)} for two`,
      servesCuisine: o.is_pure_veg ? 'Vegetarian' : undefined,
      aggregateRating: isFirstPartyRating(o)
        ? { '@type': 'AggregateRating', ratingValue: o.rating, reviewCount: o.review_count, bestRating: 5, worstRating: 1 }
        : undefined,
    })
  );
}

export function badgeHtml(o: Outlet, absoluteUrl: string): string {
  const label = isFirstPartyRating(o) ? `Rated ${o.rating!.toFixed(1)}★ on FoodFantasy.in` : 'Listed on FoodFantasy.in';
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return `<a href="${esc(absoluteUrl)}" target="_blank" rel="noopener" style="display:inline-block;padding:6px 12px;border:1px solid #0f5132;border-radius:999px;color:#0f5132;font:600 14px system-ui,sans-serif;text-decoration:none;background:#fff">${esc(label)}</a>`;
}

export const formatRupees = rupees;
