import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getApprovedProducts } from '../approved-data';
import { EXTRA_PAIRS, getComparePairs, groupsOf, isMeaningfulPair } from '../compare';
import { foodGroups, shareGroup } from '../food-groups';

const g = (slug: string, category = 'staple-ingredients') => foodGroups({ slug, category } as never);
const ok = (a: string, b: string, ca?: string, cb?: string) => shareGroup(g(a, ca), g(b, cb));

describe('food groups: nonsense cross-category pairs are blocked', () => {
  it.each([
    ['coffee-with-milk-and-sugar-cafe-con-leche-usda', 'plain-yogurt-curd-whole-milk-usda'],
    ['tea-with-milk-and-sugar-usda', 'greek-yogurt-plain-whole-milk-usda'],
    ['black-coffee-brewed-usda', 'dal-cooked-lentils-usda'],
    ['tea-with-milk-and-sugar-usda', 'white-rice-long-grain-cooked-usda'],
    ['barfi-usda', 'tea-with-milk-and-sugar-usda'],
    ['cinnamon-dalchini-ground-usda', 'dal-cooked-lentils-usda'],
    ['rice-bran-oil-usda', 'white-rice-long-grain-raw-usda'],
    ['firni-rice-pudding-usda', 'fish-curry-with-rice-usda'],
    ['ladoo-usda', 'aashirvaad-besan'],
  ])('%s vs %s', (a, b) => expect(ok(a, b)).toBe(false));

  it('blocks a spice against a QSR burger', () => {
    expect(ok('turmeric-haldi-ground-usda', 'mcdonalds-india-mcaloo-tikki-burger', 'staple-ingredients', 'qsr-menu')).toBe(false);
  });
});

describe('food groups: like-for-like and real substitutes are allowed', () => {
  it.each([
    ['tea-with-milk-and-sugar-usda', 'coffee-with-milk-and-sugar-cafe-con-leche-usda'], // beverage
    ['buttermilk-low-fat-cultured-usda', 'whole-milk-3-25-percent-fat-usda'], // chaas vs milk
    ['whole-milk-3-25-percent-fat-usda', 'plain-yogurt-curd-whole-milk-usda'], // dairy
    ['chapati-roti-plain-commercial-usda', 'white-rice-long-grain-cooked-usda'], // roti vs rice
    ['kelloggs-oats', 'kelloggs-corn-flakes-original'], // cereal
    ['boiled-egg-whole-usda', 'amul-malai-paneer-fresh'], // egg vs paneer
    ['whole-moong-mung-beans-boiled-usda', 'whole-toor-pigeon-peas-boiled-usda'], // dal vs dal
    ['samosa-usda', 'pakora-usda'], // snack
    ['chicken-biryani-usda', 'white-rice-long-grain-cooked-usda'], // rice dish vs rice
    ['orange-juice-100-percent-usda', 'orange-raw-usda'], // juice vs fruit
  ])('%s vs %s', (a, b) => expect(ok(a, b)).toBe(true));

  it('lets a burger meet a burger across chains', () => {
    expect(ok('mcdonalds-india-mcchicken-burger', 'kfc-india-classic-chicken-krisper', 'qsr-menu', 'qsr-menu')).toBe(true);
  });
});

describe('generated comparisons', () => {
  const pairs = getComparePairs();
  const bySlug = new Map(getApprovedProducts().map((p) => [p.slug, p]));

  it('every published pair shares a food group', () => {
    const bad = pairs.filter((x) => !isMeaningfulPair(x.a, x.b)).map((x) => `${x.slug} (${groupsOf(x.a)} | ${groupsOf(x.b)})`);
    expect(bad).toEqual([]);
  });

  it('every hand-picked pair exists and shares a food group', () => {
    const bad = EXTRA_PAIRS.filter(([a, b]) => {
      const pa = bySlug.get(a), pb = bySlug.get(b);
      return !pa || !pb || !isMeaningfulPair(pa, pb);
    });
    expect(bad).toEqual([]);
  });

  it('retired comparison URLs in public/_redirects never regenerate', () => {
    const live = new Set(pairs.map((x) => `/compare/${x.slug}/`));
    const retired = fs.readFileSync('public/_redirects', 'utf-8').split('\n')
      .filter((l) => l.startsWith('/compare/')).map((l) => l.split(/\s+/)[0]);
    expect(retired.length).toBeGreaterThan(0);
    expect(retired.filter((r) => live.has(r))).toEqual([]);
  });
});
