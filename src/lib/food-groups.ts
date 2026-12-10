/**
 * Functional food groups used to keep comparisons meaningful. Two items may share a comparison
 * page only if they share at least one group: beverage vs beverage, grain vs grain, protein vs
 * protein, snack vs snack, or a real dietary substitute (milk vs curd share "dairy", biryani vs
 * plain rice share "rice-dish", orange juice vs orange share "fruit").
 *
 * Rules are matched against the slug's hyphen-separated words, in order; the first rule that
 * matches decides the groups. QSR menu items are grouped by their menu type (burger, fries…),
 * which is what the same-brand auto-pairing already uses. Anything unmatched falls back to its
 * catalogue category, so it can only meet items of the same category.
 */
import type { Product } from './approved-data';

type Rule = [RegExp, string[]];

// Slug words joined by "-": \b is not safe on hyphens, so use (^|-) and (-|$) explicitly.
const w = (words: string) => new RegExp(`(^|-)(${words})(-|$)`);

const RULES: Rule[] = [
  // Names that contain a misleading word ("sugar-apple", "custard-apple", "coconut meat").
  [w('custard-apple|sugar-apple'), ['fruit']],
  [w('coconut-meat|desiccated-coconut'), ['nut-seed']],
  [w('coconut-milk-powder'), ['cooking-ingredient']],
  // Words that would otherwise hit "milk" or "oil" rules ("curd, whole milk", "omelette made with oil").
  [w('greek-yogurt'), ['dairy', 'protein']],
  [w('curd|yogurt'), ['dairy']],
  [w('omelette'), ['protein', 'breakfast']],
  // Spreads and sauces before nuts, dairy and sweets ("peanut butter", "hot and sweet sauce").
  [w('peanut-butter|peanut-spread'), ['nut-seed', 'spread']],
  [w('sauce|ketchup|mayo|dip'), ['sauce']],
  // Fats.
  [w('oil|ghee|butter-salted|butter-unsalted|amul-butter'), ['fat']],
  // Breakfast cereals and porridge.
  [w('corn-flakes|muesli|granola|chocos|froot-loops|kelloggs-oats|oats-porridge|rolled-oats'), ['grain', 'breakfast-cereal', 'breakfast']],
  // Noodles, pasta and flours before words like "chicken", "cheese" or "sugar" inside their names.
  [w('chow-mein|noodles|pazzta'), ['meal', 'noodles']],
  [w('aloo-paratha|paneer-paratha|malabar-paratha'), ['grain', 'bread', 'breakfast']],
  [w('atta|flour|maida|rava|suji|sooji|semolina|vermicelli|batter|multi-millet'), ['grain', 'flour']],
  // Beverages. Juices also meet their fruit; milk and buttermilk also meet curd and paneer.
  [w('juice|nectar'), ['beverage', 'fruit']],
  [w('buttermilk|whole-milk|milk-reduced'), ['beverage', 'dairy']],
  [w('coffee|tea|coconut-water|hot-chocolate|almond-milk|soy-milk|lassi|shake|frappe|smoothie|lemonade|cola|cooler'), ['beverage']],
  // Sweets.
  [w('peanut-brittle|sesame-crunch-candy'), ['sweet', 'snack']],
  [w('dried-mango'), ['sweet', 'fruit']],
  [w('chocolate|barfi|ladoo|laddoo|firni|custard|ice-cream|mcflurry|sundae|soft-serve|cake|brownie|muffin|cookie|candy|sugar|honey|kheer|halwa|doughnut|mousse'), ['sweet']],
  // Mixed dishes. Rice dishes also meet plain rice.
  [w('biryani|pulao|fried-rice|with-rice|lemon-rice|tomato-rice|masala-rice|jeera-rice|sambar-rice|bisibele-bhath|pongal'), ['meal', 'rice-dish']],
  [w('white-rice|brown-rice|parboiled-rice'), ['grain', 'rice-dish']],
  [w('idli|dosa|upma'), ['meal', 'breakfast']],
  [w('grilled-cheese-sandwich|sandwich|egg-roll|pav-bhaji'), ['meal', 'sandwich']],
  [w('chana-saag|chana-masala|rajma-masala|dal-fry|dal-makhani|dal-cooked'), ['meal', 'curry', 'legume', 'protein']],
  [w('curry|palak-paneer|paneer-butter-masala|paneer-makhani|mutter-paneer|sambar'), ['meal', 'curry']],
  // Dairy.
  [w('paneer|cottage-cheese'), ['dairy', 'protein']],
  [w('cheese'), ['dairy']],
  // Eggs and other proteins.
  [w('egg'), ['protein', 'breakfast']],
  [w('chicken|fish|mutton|meat|tofu|whey|soybeans|soy-flour'), ['protein']],
  // Snacks.
  [w('french-fries'), ['snack', 'potato']],
  [w('vada'), ['snack', 'breakfast']],
  [w('chips|popcorn|namkeen|bhujia|crackers|biscuit|samosa|pakora|puffed-rice|lotus-seeds|papad|nuggets|trail-mix'), ['snack']],
  // Pulses, including cooked dal and sprouts.
  [w('dal|lentil|lentils|moong|chana|rajma|kidney|urad|toor|pigeon|lobia|moth|sprouts|chickpeas|masoor'), ['protein', 'pulse', 'legume']],
  [w('besan|chickpea-flour'), ['flour']],
  // Breads and grains.
  [w('roti|chapati|naan|paratha|puri|bread'), ['grain', 'bread', 'breakfast']],
  [w('millet|ragi|jowar|sorghum|barley|quinoa|amaranth|buckwheat|tapioca|sabudana|rice'), ['grain']],
  // Nuts and seeds.
  [w('almonds|cashew|walnuts|pistachios|peanuts|seeds|flaxseed'), ['nut-seed']],
  // Spices.
  [w('pepper|cardamom|cinnamon|cumin|coriander-dhania-seed|fenugreek|mustard-seed|turmeric'), ['spice']],
  // Vegetables (potato and corn included; peas also meet other legumes).
  [w('green-peas'), ['vegetable', 'legume']],
  [w('potato'), ['vegetable', 'potato']],
  [w('beetroot|bitter-gourd|bottle-gourd|cabbage|carrot|cauliflower|coriander-dhania-leaves|cucumber|drumstick|eggplant|garlic|ginger|green-beans|green-chilli|okra|onion|pumpkin|radish|spinach|sweet-corn|tomato'), ['vegetable']],
  // Fruit, fresh and dried.
  [w('dates|figs|raisins'), ['fruit', 'dried-fruit']],
  [w('apple|banana|carambola|cherries|grapes|guava|jackfruit|jamun|jujube|kiwi|litchi|mango|orange|papaya|peach|pear|pineapple|plum|pomegranate|sapodilla|strawberries|tamarind|watermelon'), ['fruit']],
];

// QSR items across chains meet their real counterpart: a KFC Krisper or Zinger is a burger, a
// KFC roll is a wrap, Popcorn Chicken meets McNuggets.
// Burgers and Subway subs are both handheld sandwich mains, so they may meet across chains;
// a Subway sub and the salad with the same filling are the menu's own swap.
const QSR_RULES: Rule[] = [
  [w('rice-bowl'), ['qsr:rice-bowl']],
  [w('burger|krisper|zinger'), ['qsr:burger', 'qsr:sandwich']],
  [w('wrap|roll'), ['qsr:wrap']],
  [w('sub'), ['qsr:sub', 'qsr:sandwich', 'qsr:sub-or-salad']],
  [w('salad'), ['qsr:salad', 'qsr:sub-or-salad']],
  [w('hash-brown|hashbrown'), ['qsr:hash-brown']],
  [w('nuggets|mcnuggets|popcorn-chicken|strips'), ['qsr:chicken-bites']],
  [w('fried-chicken|hot-and-crispy-chicken|wings'), ['qsr:fried-chicken']],
];

export function foodGroups(p: Pick<Product, 'slug' | 'category'>, qsrType?: string | null): string[] {
  if (p.category === 'qsr-menu') {
    for (const [re, groups] of QSR_RULES) if (re.test(p.slug)) return groups;
    return [`qsr:${qsrType ?? 'other'}`];
  }
  for (const [re, groups] of RULES) if (re.test(p.slug)) return groups;
  return [`category:${p.category}`];
}

export function shareGroup(a: string[], b: string[]): boolean {
  return a.some((g) => b.includes(g));
}
