// Synthetic test fixtures only ("Test Outlet …"). Never copy into src/data or pipeline/raw.
import { describe, expect, it } from 'vitest';
import {
  MIN_HUB_OUTLETS, badgeHtml, buildHubs, hubFaqs, isFirstPartyRating, isIndexablePlace, nutritionLinksForDish, placeJsonLd,
  rankOutlets, type Outlet,
} from '../directory';

let n = 0;
function outlet(over: Partial<Outlet> & { dishes?: string[] } = {}): Outlet {
  n += 1;
  const { dishes = ['Test Dish'], ...rest } = over;
  const slug = `test-outlet-${n}-test-nagar`;
  return {
    id: `t${n}`,
    slug,
    name: `Test Outlet ${n}`,
    outlet_type: 'restaurant',
    city: 'Test City',
    city_slug: 'test-city',
    locality: 'Test Nagar',
    locality_slug: 'test-nagar',
    state: 'Delhi',
    address: 'Fixture address',
    lat: 28.5,
    lng: 77.2,
    phone: null,
    price_for_two: 400,
    is_pure_veg: false,
    rating: null,
    review_count: 0,
    rating_source: 'none',
    bayesian_score: 3.8,
    must_try_dishes: dishes.map((d, i) => ({
      dish_name: d,
      dish_slug: d.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      mention_count: 10 - i,
      estimated_kcal_note: null,
    })),
    tags: { family_friendly: false, parking_available: false, late_night: false, rooftop: false },
    editorial_summary: 'x',
    pros: ['a', 'b', 'c'],
    cons: ['d', 'e'],
    faqs: [],
    is_claimed: false,
    status: 'published',
    published_at: '2026-12-01T00:00:00Z',
    data_source: 'field_visit',
    source_reference: 'test',
    verified_at: '2026-11-30',
    retrieved_at: null,
    cuisines: [],
    opening_hours: null,
    website: null,
    amenities: {},
    nearby: [],
    ...rest,
  };
}

const slugs = (outlets: Outlet[]) => buildHubs(outlets).map((h) => h.slug);

describe('thin-content gate', () => {
  it('needs at least 3 outlets for a dish × locality hub', () => {
    expect(MIN_HUB_OUTLETS).toBe(3);
    expect(slugs([outlet(), outlet()])).toEqual([]);
    expect(slugs([outlet(), outlet(), outlet()])).toEqual(['test-dish-in-test-nagar']);
  });

  it('counts per exact locality, not per city', () => {
    const other = { locality: 'Other Vihar', locality_slug: 'other-vihar' };
    expect(slugs([outlet(), outlet(), outlet(other)])).toEqual([]);
  });

  it('builds micro-silos only when 3 outlets qualify', () => {
    const pv = { is_pure_veg: true, tags: { family_friendly: true, parking_available: false, late_night: true, rooftop: false } };
    const roof = { outlet_type: 'cafe' as const, tags: { family_friendly: false, parking_available: false, late_night: false, rooftop: true } };
    const hubs = slugs([outlet(pv), outlet(pv), outlet(pv), outlet(roof), outlet(roof)]);
    expect(hubs).toContain('pure-veg-family-restaurants-in-test-city');
    expect(hubs).toContain('late-night-food-in-test-nagar');
    expect(hubs).not.toContain('rooftop-cafes-in-test-nagar');
    expect(slugs([outlet(roof), outlet(roof), outlet(roof)])).toContain('rooftop-cafes-in-test-nagar');
  });

  it('pure-veg silo excludes cafes and non-family outlets', () => {
    const pv = { is_pure_veg: true, tags: { family_friendly: true, parking_available: false, late_night: false, rooftop: false } };
    expect(slugs([outlet(pv), outlet(pv), outlet({ ...pv, outlet_type: 'cafe' })])).not.toContain('pure-veg-family-restaurants-in-test-city');
  });

  it('disambiguates a locality name shared by two cities', () => {
    const a = { locality: 'Civil Lines', locality_slug: 'civil-lines' };
    const b = { ...a, city: 'Other City', city_slug: 'other-city' };
    const hubs = slugs([outlet(a), outlet(a), outlet(a), outlet(b), outlet(b), outlet(b)]);
    expect(hubs).toEqual(['test-dish-in-civil-lines-other-city', 'test-dish-in-civil-lines-test-city']);
  });

  it('builds nothing from an empty dataset', () => {
    expect(buildHubs([])).toEqual([]);
  });
});

describe('ranking', () => {
  it('orders by Bayesian score, then dish mentions, then name', () => {
    const a = outlet({ bayesian_score: 4.1 });
    const b = outlet({ bayesian_score: 4.4 });
    const c = outlet({ bayesian_score: 4.1, dishes: ['Other', 'Test Dish'] });
    expect(rankOutlets([a, b, c], 'test-dish').map((o) => o.id)).toEqual([b.id, a.id, c.id]);
  });
});

describe('ratings and schema', () => {
  const rated = outlet({ rating: 4.5, review_count: 80, rating_source: 'foodfantasy_user_ratings', bayesian_score: 4.3, phone: '+91 99999 00001' });
  const licensed = outlet({ rating: 4.5, review_count: 80, rating_source: 'licensed_third_party' });

  it('marks up AggregateRating only for first-party ratings', () => {
    expect(isFirstPartyRating(rated)).toBe(true);
    expect(placeJsonLd(rated, 'https://x/place/a/').aggregateRating).toMatchObject({ ratingValue: 4.5, reviewCount: 80 });
    expect(isFirstPartyRating(licensed)).toBe(false);
    expect(placeJsonLd(licensed, 'https://x/').aggregateRating).toBeUndefined();
    expect(placeJsonLd(outlet(), 'https://x/').aggregateRating).toBeUndefined();
  });

  it('uses the right schema type and omits a missing phone', () => {
    expect(placeJsonLd(rated, 'u')['@type']).toBe('Restaurant');
    expect(placeJsonLd(outlet({ outlet_type: 'cafe' }), 'u')['@type']).toBe('CafeOrCoffeeShop');
    expect(placeJsonLd(outlet({ outlet_type: 'sweet_shop' }), 'u')['@type']).toBe('FoodEstablishment');
    expect(placeJsonLd(outlet(), 'u')).not.toHaveProperty('telephone');
  });

  it('badge claims a FoodFantasy rating only when it is one', () => {
    expect(badgeHtml(rated, 'https://foodfantasy.in/place/a/')).toContain('Rated 4.5★ on FoodFantasy.in');
    expect(badgeHtml(licensed, 'https://foodfantasy.in/place/a/')).toContain('Listed on FoodFantasy.in');
    expect(badgeHtml(rated, 'https://foodfantasy.in/place/a/')).toContain('href="https://foodfantasy.in/place/a/"');
  });
});

describe('hub FAQs are derived from data', () => {
  it('answers from the records', () => {
    const veg = outlet({ is_pure_veg: true, price_for_two: 300 });
    const [hub] = buildHubs([veg, outlet({ price_for_two: 900 }), outlet()]);
    const faqs = hubFaqs(hub);
    expect(faqs).toHaveLength(3);
    expect(faqs[1].answer).toContain('₹300 to ₹900');
    expect(faqs[2].answer).toContain(veg.name);
  });
});

describe('nutrition bridge', () => {
  const catalogue = [
    { name: 'Rice, white, cooked (USDA reference)', href: '/foods/rice/' },
    { name: 'McDonald’s McAloo Tikki Burger', href: '/restaurant/mcaloo/' },
  ];
  it('links only on a full word match and always offers the calculator', () => {
    expect(nutritionLinksForDish('Rice', catalogue).map((l) => l.href)).toEqual(['/foods/rice/', '/tools/indian-thali-calculator/']);
    expect(nutritionLinksForDish('Chole Bhature', catalogue).map((l) => l.href)).toEqual(['/tools/indian-thali-calculator/']);
  });
});

describe('OpenStreetMap outlets', () => {
  const osm = (over: Partial<Outlet> = {}) =>
    outlet({
      dishes: [],
      data_source: 'openstreetmap',
      source_reference: 'https://www.openstreetmap.org/node/1',
      price_for_two: null,
      address: null,
      editorial_summary: '',
      pros: [],
      cons: [],
      cuisines: ['pizza'],
      retrieved_at: '2026-12-01',
      ...over,
    });

  it('builds a cuisine hub only at 3 outlets, unranked and alphabetical', () => {
    expect(buildHubs([osm(), osm()])).toEqual([]);
    const [hub] = buildHubs([osm({ name: 'Zeta Pizza' }), osm({ name: 'Alpha Pizza' }), osm({ name: 'Mid Pizza' })]);
    expect(hub.slug).toBe('pizza-places-in-test-nagar');
    expect(hub.kind).toBe('cuisine');
    expect(hub.ranked).toBe(false);
    expect(hub.title).not.toMatch(/Ranked/);
    expect(hub.outlets.map((o) => o.name)).toEqual(['Alpha Pizza', 'Mid Pizza', 'Zeta Pizza']);
  });

  it('FAQs never invent a price or a ranking', () => {
    const [hub] = buildHubs([osm({ opening_hours: 'Mo-Su 10:00-22:00' }), osm(), osm()]);
    const faqs = hubFaqs(hub);
    expect(faqs.map((f) => f.answer).join(' ')).not.toMatch(/₹|ranks first|weighted score/);
    expect(faqs[0].answer).toContain('not a ranking');
    expect(faqs[1].answer).toContain('Mo-Su 10:00-22:00');
  });

  it('JSON-LD omits unknown price and address but keeps cuisine', () => {
    const ld = placeJsonLd(osm({ outlet_type: 'fast_food' }), 'u') as Record<string, any>;
    expect(ld['@type']).toBe('FastFoodRestaurant');
    expect(ld).not.toHaveProperty('priceRange');
    expect(ld.address).not.toHaveProperty('streetAddress');
    expect(ld.servesCuisine).toEqual(['Pizza']);
    expect(ld).not.toHaveProperty('aggregateRating');
  });

  it('indexes an OSM place page only with an address plus hours, phone or website', () => {
    expect(isIndexablePlace(osm())).toBe(false);
    expect(isIndexablePlace(osm({ address: '12 Test Road' }))).toBe(false);
    expect(isIndexablePlace(osm({ address: '12 Test Road', opening_hours: 'Mo-Su 10:00-22:00' }))).toBe(true);
    expect(isIndexablePlace(outlet())).toBe(true);
  });
});
