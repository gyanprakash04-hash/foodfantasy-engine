// Pure logic for the hyperlocal directory (/best/ hubs and /place/ profiles).
// No filesystem access here, so it is unit-tested directly; directory-data.ts loads the JSON.
import cuisineData from '../data/directory/cuisines.json';

export type OutletType = 'restaurant' | 'cafe' | 'fast_food' | 'dhaba' | 'cloud_kitchen' | 'sweet_shop';
export type DataSource = 'field_visit' | 'owner_submission' | 'licensed_dataset' | 'openstreetmap';

export interface Cuisine {
  slug: string;
  label: string;
  hub_label: string;
  nutrition_query: string | null;
}

/** Controlled cuisine vocabulary (src/data/directory/cuisines.json), keyed by slug. */
export const CUISINES: ReadonlyMap<string, Cuisine> = new Map(
  cuisineData.cuisines.map((c) => [c.slug, { slug: c.slug, label: c.label, hub_label: c.hub_label, nutrition_query: c.nutrition_query }])
);
export const cuisineLabel = (slug: string) => CUISINES.get(slug)?.label ?? slug;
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
  /** Null when the source (e.g. OpenStreetMap) records no street address. Never guessed. */
  address: string | null;
  lat: number;
  lng: number;
  phone: string | null;
  /** Null when unknown (OpenStreetMap has no prices). */
  price_for_two: number | null;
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
  data_source: DataSource;
  source_reference: string;
  /** Field visit / owner / licence: date last checked. OpenStreetMap: date the OSM element was last edited. */
  verified_at: string;
  /** OpenStreetMap: date FoodFantasy downloaded the data. */
  retrieved_at: string | null;
  cuisines: string[];
  /** Raw OSM opening_hours syntax, shown as recorded. */
  opening_hours: string | null;
  website: string | null;
  /** Factual yes/no attributes as recorded by the source (delivery, takeaway, diet_vegetarian ...). */
  amenities: Record<string, string>;
  nearby: NearbyLink[];
}

export const isOsm = (o: Pick<Outlet, 'data_source'>) => o.data_source === 'openstreetmap';

/**
 * A place page goes in the sitemap and the index only when it says something a searcher can use.
 * Curated records always qualify. An OSM record needs a street address plus opening hours, a phone
 * number or a website; thinner OSM records still get a (noindex) page so hubs can link to them.
 */
export const isIndexablePlace = (o: Pick<Outlet, 'data_source' | 'address' | 'opening_hours' | 'phone' | 'website'>) =>
  !isOsm(o) || (!!o.address && !!(o.opening_hours || o.phone || o.website));

export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const OSM_DATASET_PATH = '/data/openstreetmap-outlets.json';

export const AMENITY_LABEL: Record<string, string> = {
  delivery: 'Delivery',
  takeaway: 'Takeaway',
  outdoor_seating: 'Outdoor seating',
  wheelchair: 'Wheelchair access',
  air_conditioning: 'Air conditioning',
  diet_vegetarian: 'Vegetarian food',
  diet_vegan: 'Vegan food',
};

/** Thin-content gate: a hub exists only when at least this many published outlets match. */
export const MIN_HUB_OUTLETS = 3;

export const OUTLET_TYPE_LABEL: Record<OutletType, string> = {
  restaurant: 'Restaurant',
  cafe: 'Cafe',
  fast_food: 'Quick service',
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

export type HubKind = 'dish' | 'cuisine' | 'pure-veg-family' | 'rooftop-cafes' | 'late-night';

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
  /** Cuisine hubs only. */
  cuisine: Cuisine | null;
  /** False when no outlet on the list has a rating: the list is then alphabetical, not a ranking. */
  ranked: boolean;
  outlets: Outlet[];
}

const slugifyLabel = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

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
        cuisine: null,
        ranked: matching.some((o) => o.rating !== null),
        outlets: rankOutlets(matching, dishSlug),
      });
    }

    // Cuisine x locality (cuisine tags, e.g. from OpenStreetMap). A factual grouping, never a ranking claim by itself.
    const cuisineSlugs = [...new Set(locOutlets.flatMap((o) => o.cuisines ?? []))].sort();
    for (const cSlug of cuisineSlugs) {
      const cuisine = CUISINES.get(cSlug);
      if (!cuisine) continue;
      const matching = locOutlets.filter((o) => (o.cuisines ?? []).includes(cSlug));
      if (matching.length < min) continue;
      const ranked = matching.some((o) => o.rating !== null);
      hubs.push({
        slug: `${slugifyLabel(cuisine.hub_label)}-in-${placeSlug}`,
        kind: 'cuisine',
        h1: `${cuisine.hub_label} in ${where}`,
        title: `${cuisine.hub_label} in ${locality}, ${city}: ${matching.length} Places${ranked ? ' Ranked' : ', Addresses and Hours'}`,
        description: `${matching.length} places in ${where} serving ${cuisine.label.toLowerCase()}${ranked ? ', ranked by a transparent Bayesian score' : ''}, with addresses, opening hours where recorded, and calorie guides.`,
        city,
        citySlug,
        locality,
        dish: null,
        cuisine,
        ranked,
        outlets: rankOutlets(matching),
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
        cuisine: null,
        ranked: rooftop.some((o) => o.rating !== null),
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
        cuisine: null,
        ranked: lateNight.some((o) => o.rating !== null),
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
      cuisine: null,
      ranked: pv.some((o) => o.rating !== null),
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
  const subject = h.dish
    ? `${h.dish.name} in ${where}`
    : h.cuisine
      ? `${h.cuisine.label.toLowerCase()} in ${where}`
      : h.h1.replace(/^Best /, '').toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const top = h.outlets[0];
  const prices = h.outlets.map((o) => o.price_for_two).filter((p): p is number => p !== null);
  const veg = h.outlets.filter((o) => o.is_pure_veg);
  const withHours = h.outlets.filter((o) => o.opening_hours);
  const first = h.ranked
    ? {
        question: h.dish ? `Which place ranks first for ${subject}?` : `Which place ranks first on this list?`,
        answer: `${top.name} ranks first with a weighted score of ${top.bayesian_score.toFixed(2)} out of 5. The score blends each outlet's own rating with a site-wide average, so a place with only a handful of ratings cannot jump ahead of one with hundreds.`,
      }
    : h.dish
      ? {
          question: `Which place ranks first for ${subject}?`,
          answer: `None of these ${h.outlets.length} places has a rating yet, so they are listed by how often visitors recommend ${h.dish.name}. ${top.name} is listed first.`,
        }
      : {
          question: `How many places for ${subject} are listed?`,
          answer: `${h.outlets.length} places, listed alphabetically from ${h.outlets[0].name} to ${h.outlets[h.outlets.length - 1].name}. None has a FoodFantasy rating yet, so the order is not a ranking.`,
        };
  const second = prices.length
    ? {
        question: `What is the price for two at these places?`,
        answer:
          Math.min(...prices) === Math.max(...prices)
            ? `${prices.length === h.outlets.length ? `All ${h.outlets.length}` : `${prices.length} of the ${h.outlets.length}`} places list a price for two of about ${rupees(prices[0])}.`
            : `Across the ${prices.length} places with a known price, the price for two ranges from ${rupees(Math.min(...prices))} to ${rupees(Math.max(...prices))}. Prices are as verified on the date shown on each outlet's page.`,
      }
    : {
        question: `Which of these places list their opening hours?`,
        answer: withHours.length
          ? `${withHours.length} of the ${h.outlets.length} have opening hours recorded: ${withHours.map((o) => `${o.name} (${o.opening_hours})`).join('; ')}. Hours change, so check before you go.`
          : `None of the ${h.outlets.length} places has opening hours recorded yet. Check with the outlet before you go.`,
      };
  return [
    first,
    second,
    {
      question: `Are there pure vegetarian options in ${where}?`,
      answer: veg.length
        ? `${veg.length} of the ${h.outlets.length} places on this list ${veg.length === 1 ? 'is' : 'are'} pure veg: ${veg.map((o) => o.name).join(', ')}.`
        : `None of the ${h.outlets.length} places on this list is recorded as pure veg. Check each outlet's page for its vegetarian dishes.`,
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
  t === 'restaurant' || t === 'dhaba'
    ? 'Restaurant'
    : t === 'cafe'
      ? 'CafeOrCoffeeShop'
      : t === 'fast_food'
        ? 'FastFoodRestaurant'
        : 'FoodEstablishment';

export function placeJsonLd(o: Outlet, url: string): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify({
      '@type': schemaType(o.outlet_type),
      '@id': `${url}#place`,
      name: o.name,
      url,
      address: {
        '@type': 'PostalAddress',
        streetAddress: o.address ?? undefined,
        addressLocality: o.locality,
        addressRegion: o.state,
        addressCountry: 'IN',
      },
      geo: { '@type': 'GeoCoordinates', latitude: o.lat, longitude: o.lng },
      telephone: o.phone ?? undefined,
      priceRange: o.price_for_two !== null ? `${rupees(o.price_for_two)} for two` : undefined,
      servesCuisine: (() => {
        const c = [...(o.cuisines ?? []).map(cuisineLabel), ...(o.is_pure_veg ? ['Vegetarian'] : [])];
        return c.length ? c : undefined;
      })(),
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
