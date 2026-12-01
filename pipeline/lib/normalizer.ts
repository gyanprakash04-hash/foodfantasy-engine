import type { NutritionFacts, ProductRecord, ServingUnit } from '../schemas/product.schema';

export function createCanonicalSlug(brand: string, productName: string): string {
  return `${brand}-${productName}`
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function scaleNutritionFrom100g(per100g: NutritionFacts, grams: number): NutritionFacts {
  const factor = grams / 100;
  const r1 = (val?: number) => (val !== undefined ? Math.round(val * factor * 10) / 10 : undefined);

  return {
    energyKcal: Math.round(per100g.energyKcal * factor),
    proteinG: r1(per100g.proteinG)!,
    carbohydrateG: r1(per100g.carbohydrateG)!,
    totalFatG: r1(per100g.totalFatG)!,
    saturatedFatG: r1(per100g.saturatedFatG),
    sugarsG: r1(per100g.sugarsG),
    fiberG: r1(per100g.fiberG),
    sodiumMg: per100g.sodiumMg !== undefined ? Math.round(per100g.sodiumMg * factor) : undefined,
  };
}

function withinTolerance(a: number | undefined, b: number | undefined, tol: number): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return Math.abs(a - b) <= tol;
}

function areNutritionFactsCompatible(a: NutritionFacts, b: NutritionFacts): boolean {
  return (
    withinTolerance(a.energyKcal, b.energyKcal, 3) &&
    withinTolerance(a.proteinG, b.proteinG, 0.5) &&
    withinTolerance(a.carbohydrateG, b.carbohydrateG, 0.8) &&
    withinTolerance(a.totalFatG, b.totalFatG, 0.5) &&
    withinTolerance(a.saturatedFatG, b.saturatedFatG, 0.4) &&
    withinTolerance(a.sugarsG, b.sugarsG, 0.5) &&
    withinTolerance(a.fiberG, b.fiberG, 0.5) &&
    withinTolerance(a.sodiumMg, b.sodiumMg, 15)
  );
}

export interface ConsolidationResult {
  merged: ProductRecord[];
  conflicts: Array<{ slug: string; record: ProductRecord; reason: string }>;
}

const normalizeLabel = (label: string) => label.trim().toLowerCase().replace(/\s+/g, ' ');

export function consolidateVariants(records: ProductRecord[]): ConsolidationResult {
  const validMap = new Map<string, ProductRecord>();
  const quarantinedSlugs = new Set<string>();
  const conflicts: Array<{ slug: string; record: ProductRecord; reason: string }> = [];

  for (const item of records) {
    if (quarantinedSlugs.has(item.slug)) {
      conflicts.push({
        slug: item.slug,
        record: item,
        reason: `Slug '${item.slug}' is quarantined due to conflicting duplicate records in the same batch.`,
      });
      continue;
    }

    const existing = validMap.get(item.slug);
    if (!existing) {
      const computedServing =
        item.nutritionPerServing ?? scaleNutritionFrom100g(item.nutritionPer100g, item.servingSizeG);

      validMap.set(item.slug, {
        ...item,
        nutritionPerServing: computedServing,
        // Copy so that later merges never mutate the caller's input arrays.
        additionalServings: [...item.additionalServings],
        packSizesG: Array.from(new Set(item.packSizesG)).sort((a, b) => a - b),
      });
      continue;
    }

    if (!areNutritionFactsCompatible(existing.nutritionPer100g, item.nutritionPer100g)) {
      const reason = `Conflicting per-100g nutrition detected for slug '${item.slug}'. Both records quarantined for manual review.`;
      validMap.delete(item.slug);
      quarantinedSlugs.add(item.slug);
      conflicts.push({ slug: item.slug, record: existing, reason });
      conflicts.push({ slug: item.slug, record: item, reason });
      continue;
    }

    existing.packSizesG = Array.from(new Set([...existing.packSizesG, ...item.packSizesG])).sort(
      (a, b) => a - b
    );

    const incomingServings: ServingUnit[] = [
      { label: item.servingLabel, grams: item.servingSizeG },
      ...item.additionalServings,
    ];

    for (const srv of incomingServings) {
      const incomingNorm = normalizeLabel(srv.label);
      const isPrimaryDuplicate =
        existing.servingSizeG === srv.grams && normalizeLabel(existing.servingLabel) === incomingNorm;
      const isAdditionalDuplicate = existing.additionalServings.some(
        (s) => s.grams === srv.grams && normalizeLabel(s.label) === incomingNorm
      );

      if (!isPrimaryDuplicate && !isAdditionalDuplicate) {
        existing.additionalServings.push(srv);
      }
    }
  }

  return { merged: Array.from(validMap.values()), conflicts };
}

function detectCsvDelimiter(firstLine: string): ',' | ';' {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === ',') commas++;
    else if (!inQuotes && ch === ';') semicolons++;
  }
  return semicolons > commas ? ';' : ',';
}

type CsvState = 'FIELD_START' | 'UNQUOTED_FIELD' | 'QUOTED_FIELD' | 'AFTER_CLOSING_QUOTE';

export function parseRfc4180Rows(input: string): string[][] {
  const normalized = input.replace(/^﻿/, '');
  if (normalized.trim() === '') return [];

  const firstNewline = normalized.indexOf('\n');
  const headerSample = firstNewline === -1 ? normalized : normalized.slice(0, firstNewline);
  const delimiter = detectCsvDelimiter(headerSample);

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let state: CsvState = 'FIELD_START';
  let lineNumber = 1;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (state === 'FIELD_START') {
      if (ch === '"') {
        state = 'QUOTED_FIELD';
      } else if (ch === delimiter) {
        currentRow.push('');
      } else if (ch === '\r' && next === '\n') {
        currentRow.push('');
        rows.push(currentRow);
        currentRow = [];
        i++;
        lineNumber++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push('');
        rows.push(currentRow);
        currentRow = [];
        lineNumber++;
      } else {
        currentField += ch;
        state = 'UNQUOTED_FIELD';
      }
    } else if (state === 'UNQUOTED_FIELD') {
      if (ch === '"') {
        throw new Error(`Malformed CSV at line ${lineNumber}: unexpected quote inside unquoted field.`);
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
        state = 'FIELD_START';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        state = 'FIELD_START';
        i++;
        lineNumber++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        state = 'FIELD_START';
        lineNumber++;
      } else {
        currentField += ch;
      }
    } else if (state === 'QUOTED_FIELD') {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        state = 'AFTER_CLOSING_QUOTE';
      } else {
        if (ch === '\n') lineNumber++;
        currentField += ch;
      }
    } else if (state === 'AFTER_CLOSING_QUOTE') {
      if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
        state = 'FIELD_START';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        state = 'FIELD_START';
        i++;
        lineNumber++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        state = 'FIELD_START';
        lineNumber++;
      } else {
        throw new Error(
          `Malformed CSV at line ${lineNumber}: unexpected character '${ch}' after closing quote.`
        );
      }
    }
  }

  if (state === 'QUOTED_FIELD') {
    throw new Error(`Malformed CSV at line ${lineNumber}: unclosed quoted field at end of input.`);
  }

  if (state !== 'FIELD_START' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell !== ''));
}

export function parseCsvToRawObjects(csvContent: string): Record<string, unknown>[] {
  const rows = parseRfc4180Rows(csvContent);
  if (rows.length < 2) return [];

  const headers = rows[0];

  return rows.slice(1).map((values) => {
    const flat: Record<string, unknown> = {};
    const nutritionPer100g: Record<string, number> = {};
    const nutritionPerServing: Record<string, number> = {};

    headers.forEach((header, idx) => {
      const val = values[idx];
      if (val === undefined || val === '') return;

      if (header === 'per100g.energyKj') {
        // IFCT publishes energy in kJ only. 1 kcal = 4.184 kJ (exact by definition).
        nutritionPer100g.energyKcal = Math.round((Number(val) / 4.184) * 10) / 10;
      } else if (header.startsWith('per100g.')) {
        nutritionPer100g[header.slice('per100g.'.length)] = Number(val);
      } else if (header.startsWith('perServing.')) {
        nutritionPerServing[header.slice('perServing.'.length)] = Number(val);
      } else if (header === 'packSizesG') {
        flat.packSizesG = val.split('|').map(Number).filter((n) => !Number.isNaN(n));
      } else if (header === 'additionalServings') {
        flat.additionalServings = val.split('|').map((entry) => {
          const lastColon = entry.lastIndexOf(':');
          if (lastColon === -1) return { label: entry.trim(), grams: NaN };
          return {
            label: entry.slice(0, lastColon).trim(),
            grams: Number(entry.slice(lastColon + 1).trim()),
          };
        });
      } else if (header === 'ingredients' || header === 'allergens') {
        flat[header] = val.split('|').map((s) => s.trim()).filter(Boolean);
      } else if (header === 'isVegetarian' || header === 'per100gDerived') {
        flat[header] = val.toLowerCase() === 'true';
      } else if (header === 'servingSizeG') {
        flat.servingSizeG = Number(val);
      } else {
        flat[header] = val;
      }
    });

    flat.nutritionPer100g = nutritionPer100g;
    if (Object.keys(nutritionPerServing).length > 0) {
      flat.nutritionPerServing = nutritionPerServing;
    }
    return flat;
  });
}

/**
 * Some restaurant charts publish per-serving values only. When a raw record explicitly sets
 * `per100gDerived: true`, has NO per-100 g values, and has per-serving values plus a gram
 * serving weight, compute per-100 g from them. Anything else is left untouched for the
 * schema to accept or reject. Never guesses: millilitre servings are not convertible.
 */
export function derivePer100gFromServing(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw.per100gDerived !== true) return raw;
  const per100 = raw.nutritionPer100g as Record<string, number> | undefined;
  const perServing = raw.nutritionPerServing as Record<string, number> | undefined;
  const grams = Number(raw.servingSizeG);
  if ((per100 && Object.keys(per100).length > 0) || !perServing || !(grams > 0)) return raw;
  const derived: Record<string, number> = {};
  for (const [k, v] of Object.entries(perServing)) {
    if (typeof v === 'number' && Number.isFinite(v)) derived[k] = Math.round((v * 100) / grams * 100) / 100;
  }
  return { ...raw, nutritionPer100g: derived };
}
