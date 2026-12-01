import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { consolidateVariants, derivePer100gFromServing, parseCsvToRawObjects, parseRfc4180Rows } from '../lib/normalizer';
import { runQualityGate } from '../lib/validator';
import { enrichProduct } from '../lib/enrichment';
import { runIngestion } from '../ingest';
import type { ProductRecord } from '../schemas/product.schema';

// NOTE: these are synthetic fixtures for unit tests only. They never reach pipeline/raw.
const makeRecord = (overrides: Partial<ProductRecord> = {}): ProductRecord => ({
  id: 'prod-1',
  slug: 'test-brand-paneer-bar',
  brand: 'Test Brand',
  productName: 'Paneer Bar',
  category: 'packaged-snacks',
  servingSizeG: 50,
  servingLabel: '1 Bar (50g)',
  additionalServings: [],
  packSizesG: [50],
  nutritionPer100g: {
    energyKcal: 400,
    proteinG: 20,
    carbohydrateG: 40,
    totalFatG: 18,
    saturatedFatG: 6,
    sugarsG: 8,
    fiberG: 4,
    sodiumMg: 210,
  },
  sourceUrl: 'https://example.com/official-label',
  sourceType: 'official-label',
  verifiedAt: '2026-12-01',
  status: 'approved',
  ...overrides,
});

function withTempWorkspace(
  fn: (dirs: { rawDir: string; approvedDir: string; quarantineDir: string }) => void
) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-test-'));
  const rawDir = path.join(tmpDir, 'raw');
  const approvedDir = path.join(tmpDir, 'approved');
  const quarantineDir = path.join(tmpDir, 'quarantine');
  fs.mkdirSync(rawDir, { recursive: true });

  try {
    fn({ rawDir, approvedDir, quarantineDir });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('FoodFantasy Ingestion Pipeline', () => {
  it('preserves distinct serving labels even when gram weights are identical', () => {
    const packServing = makeRecord({
      servingSizeG: 30,
      servingLabel: '1 Single Pack (30g)',
      packSizesG: [30],
    });
    const pieceServing = makeRecord({
      servingSizeG: 30,
      servingLabel: '2 Biscuits (30g)',
      packSizesG: [150],
    });

    const { merged, conflicts } = consolidateVariants([packServing, pieceServing]);
    expect(conflicts).toHaveLength(0);
    expect(merged).toHaveLength(1);
    expect(merged[0].servingLabel).toBe('1 Single Pack (30g)');
    expect(merged[0].additionalServings).toEqual([{ label: '2 Biscuits (30g)', grams: 30 }]);
    expect(merged[0].packSizesG).toEqual([30, 150]);
    // Inputs must not be mutated by the merge.
    expect(packServing.additionalServings).toEqual([]);
  });

  it('quarantines BOTH records when duplicate slugs have conflicting sub-nutrients', () => {
    const v1 = makeRecord();
    const v2 = makeRecord({
      id: 'prod-2',
      nutritionPer100g: { ...v1.nutritionPer100g, sodiumMg: 650 },
    });

    const { merged, conflicts } = consolidateVariants([v1, v2]);
    expect(merged).toHaveLength(0);
    expect(conflicts).toHaveLength(2);
  });

  it('rejects malformed CSV quoting strictly per RFC-4180', () => {
    expect(() => parseRfc4180Rows('id,name\n1,Bad"Quote')).toThrow(/unexpected quote/i);
    expect(() => parseRfc4180Rows('id,name\n1,"Closed"Extra')).toThrow(/after closing quote/i);
    expect(() => parseRfc4180Rows('id,name\n1,"Unclosed')).toThrow(/unclosed quoted field/i);
  });

  it('parses valid multiline RFC-4180 CSV with perServing and additionalServings', () => {
    const csv = [
      'id;brand;productName;category;servingSizeG;servingLabel;additionalServings;packSizesG;per100g.energyKcal;per100g.proteinG;per100g.carbohydrateG;per100g.totalFatG;perServing.energyKcal;perServing.proteinG;perServing.carbohydrateG;perServing.totalFatG;sourceUrl;sourceType;verifiedAt;status',
      'csv-1;BrandX;"Oat Cracker\nMultigrain";biscuits-bakery;30;1 Serve (30g);2 Biscuits (30g):30|1 Mini Pack (15g):15;30|150;420;9;65;14;126;2.7;19.5;4.2;https://example.com/label;official-label;2026-12-01;approved',
    ].join('\n');

    const parsed = parseCsvToRawObjects(csv);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].productName).toBe('Oat Cracker\nMultigrain');
    expect(parsed[0].additionalServings).toEqual([
      { label: '2 Biscuits (30g)', grams: 30 },
      { label: '1 Mini Pack (15g)', grams: 15 },
    ]);
    expect(parsed[0].packSizesG).toEqual([30, 150]);
    expect(parsed[0].sourceUrl).toBe('https://example.com/label');
    expect(parsed[0].status).toBe('approved');
    expect(parsed[0].nutritionPerServing).toEqual({
      energyKcal: 126,
      proteinG: 2.7,
      carbohydrateG: 19.5,
      totalFatG: 4.2,
    });
  });

  it('keeps live approved symlink untouched if failure occurs before atomic pointer swap', () => {
    withTempWorkspace(({ rawDir, approvedDir, quarantineDir }) => {
      fs.writeFileSync(
        path.join(rawDir, 'batch.json'),
        JSON.stringify([makeRecord({ slug: 'v1-live-item' })])
      );
      runIngestion(rawDir, approvedDir, quarantineDir);
      expect(fs.existsSync(path.join(approvedDir, 'v1-live-item.json'))).toBe(true);

      fs.writeFileSync(
        path.join(rawDir, 'batch.json'),
        JSON.stringify([makeRecord({ slug: 'v2-failed-item' })])
      );

      expect(() =>
        runIngestion(rawDir, approvedDir, quarantineDir, {
          beforeCommit: () => {
            throw new Error('Simulated pre-swap failure');
          },
        })
      ).toThrow('Simulated pre-swap failure');

      expect(fs.lstatSync(approvedDir).isSymbolicLink()).toBe(true);
      expect(fs.existsSync(path.join(approvedDir, 'v1-live-item.json'))).toBe(true);
      expect(fs.existsSync(path.join(approvedDir, 'v2-failed-item.json'))).toBe(false);
      // The failed run must not leave its staged quarantine report behind.
      expect(fs.readdirSync(quarantineDir).some((f) => f.includes('.staging-'))).toBe(false);
    });
  });

  it('keeps staged quarantine report intact on disk even if an error occurs right after symlink swap', () => {
    withTempWorkspace(({ rawDir, approvedDir, quarantineDir }) => {
      const valid = makeRecord({ slug: 'valid-item' });
      const invalid = makeRecord({ slug: 'invalid-item', status: 'draft' });
      fs.writeFileSync(path.join(rawDir, 'batch.json'), JSON.stringify([valid, invalid]));

      expect(() =>
        runIngestion(rawDir, approvedDir, quarantineDir, {
          afterApprovedSwap: () => {
            throw new Error('Simulated post-swap interruption');
          },
        })
      ).toThrow('Simulated post-swap interruption');

      expect(fs.existsSync(path.join(approvedDir, 'valid-item.json'))).toBe(true);
      const qFiles = fs.readdirSync(quarantineDir);
      const staging = qFiles.find((f) => f.startsWith('quarantine-report.json.staging-'));
      expect(staging).toBeDefined();
      const report = JSON.parse(fs.readFileSync(path.join(quarantineDir, staging!), 'utf-8'));
      expect(report).toHaveLength(1);
      expect(report[0].raw.slug).toBe('invalid-item');

      // The next successful run finalises the report and clears stale staging files.
      runIngestion(rawDir, approvedDir, quarantineDir);
      const after = fs.readdirSync(quarantineDir);
      expect(after).toContain('quarantine-report.json');
      expect(after.some((f) => f.includes('.staging-'))).toBe(false);
    });
  });

  it('enforces category-calibrated Atwater tolerances and deterministic alternative ranking', () => {
    const macros = { energyKcal: 114, proteinG: 3, carbohydrateG: 5, totalFatG: 7.5 };
    expect(runQualityGate(makeRecord({ category: 'packaged-snacks', nutritionPer100g: macros })).passed).toBe(true);
    expect(runQualityGate(makeRecord({ category: 'dairy-beverages', nutritionPer100g: macros })).passed).toBe(false);

    const base = makeRecord({ slug: 'base', nutritionPer100g: { energyKcal: 400, proteinG: 10, carbohydrateG: 50, totalFatG: 18 } });
    const highProt = makeRecord({ slug: 'high-prot', nutritionPer100g: { energyKcal: 380, proteinG: 24, carbohydrateG: 30, totalFatG: 18 } });
    const enriched = enrichProduct(base, [base, highProt]);
    expect(enriched.computed.higherProteinAlternatives.map((p) => p.slug)).toEqual(['high-prot']);
  });

  it('writes relative symlink targets so a moved or CI-copied tree still resolves', () => {
    withTempWorkspace(({ rawDir, approvedDir, quarantineDir }) => {
      fs.writeFileSync(path.join(rawDir, 'batch.json'), JSON.stringify([makeRecord({ slug: 'rel-item' })]));
      runIngestion(rawDir, approvedDir, quarantineDir);
      const target = fs.readlinkSync(approvedDir);
      expect(path.isAbsolute(target)).toBe(false);
      expect(target.startsWith('.approved-releases')).toBe(true);
    });
  });

  it('migrates a plain approved directory and publishes an empty release when raw is empty', () => {
    withTempWorkspace(({ rawDir, approvedDir, quarantineDir }) => {
      fs.mkdirSync(approvedDir, { recursive: true });
      fs.writeFileSync(path.join(approvedDir, 'stale.json'), '{}');
      const stats = runIngestion(rawDir, approvedDir, quarantineDir);
      expect(stats).toEqual({ approvedCount: 0, quarantinedCount: 0 });
      expect(fs.lstatSync(approvedDir).isSymbolicLink()).toBe(true);
      expect(fs.readdirSync(approvedDir)).toEqual([]);
      // Only the live release survives cleanup.
      expect(fs.readdirSync(path.join(path.dirname(approvedDir), '.approved-releases'))).toHaveLength(1);
    });
  });

  it('rejects records whose sourceUrl is not a plain URL (e.g. a pasted markdown link)', () => {
    withTempWorkspace(({ rawDir, approvedDir, quarantineDir }) => {
      const bad = makeRecord({
        slug: 'md-link',
        sourceUrl: '[https://example.com/a](https://example.com/a)',
      });
      fs.writeFileSync(path.join(rawDir, 'batch.json'), JSON.stringify([bad]));
      const stats = runIngestion(rawDir, approvedDir, quarantineDir);
      expect(stats.approvedCount).toBe(0);
      expect(stats.quarantinedCount).toBe(1);
    });
  });

  it('derives per-100 g from per-serving values only when explicitly flagged', () => {
    const raw = {
      per100gDerived: true,
      servingSizeG: 168,
      nutritionPer100g: {},
      nutritionPerServing: { energyKcal: 402.05, proteinG: 10.24, carbohydrateG: 56.54, totalFatG: 13.83 },
    };
    const out = derivePer100gFromServing(raw);
    expect(out.nutritionPer100g).toEqual({ energyKcal: 239.32, proteinG: 6.1, carbohydrateG: 33.65, totalFatG: 8.23 });
    // Not flagged -> untouched (schema will then reject the empty per-100 g block).
    expect(derivePer100gFromServing({ ...raw, per100gDerived: undefined }).nutritionPer100g).toEqual({});
    // Already has per-100 g -> never overwritten.
    const withPer100 = { ...raw, nutritionPer100g: { energyKcal: 1 } };
    expect(derivePer100gFromServing(withPer100).nutritionPer100g).toEqual({ energyKcal: 1 });
  });

  it('converts IFCT kJ energy to kcal and parses staple rows', () => {
    const csv = [
      'id,slug,brand,productName,category,servingSizeG,servingLabel,per100g.energyKj,per100g.proteinG,per100g.carbohydrateG,per100g.totalFatG,per100g.fiberG,sourceUrl,sourceType,sourceCitation,verifiedAt,status',
      'ifct-test,test-grain,IFCT 2017,Test grain,staple-ingredients,100,100 g (edible portion),1000,10,60,2,5,https://example.com/ifct.pdf,database,Example citation text,2026-12-01,approved',
    ].join('\n');
    const [row] = parseCsvToRawObjects(csv);
    expect((row.nutritionPer100g as Record<string, number>).energyKcal).toBe(239);
    expect(row.sourceCitation).toBe('Example citation text');
  });
});
