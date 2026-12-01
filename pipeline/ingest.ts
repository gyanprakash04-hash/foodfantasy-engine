import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProductRecordSchema, type ProductRecord } from './schemas/product.schema';
import {
  consolidateVariants,
  createCanonicalSlug,
  derivePer100gFromServing,
  parseCsvToRawObjects,
} from './lib/normalizer';
import { runQualityGate } from './lib/validator';
import { enrichProduct } from './lib/enrichment';

const RAW_DIR = path.resolve('pipeline/raw');
const APPROVED_DIR = path.resolve('src/data/approved');
const QUARANTINE_DIR = path.resolve('src/data/quarantine');

const QUARANTINE_REPORT = 'quarantine-report.json';
const STAGING_PREFIX = `${QUARANTINE_REPORT}.staging-`;

export interface IngestionHooks {
  beforeCommit?: (releaseDir: string) => void;
  afterApprovedSwap?: () => void;
}

/** existsSync() follows symlinks and reports dangling links as missing; lstat does not. */
function pathExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function safeRealpath(p: string): string | null {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

export function runIngestion(
  rawDir = RAW_DIR,
  approvedDir = APPROVED_DIR,
  quarantineDir = QUARANTINE_DIR,
  hooks?: IngestionHooks
) {
  const parentDir = path.dirname(approvedDir);
  const releasesRoot = path.join(parentDir, '.approved-releases');
  fs.mkdirSync(releasesRoot, { recursive: true });
  fs.mkdirSync(quarantineDir, { recursive: true });

  const files = fs.existsSync(rawDir)
    ? fs
        .readdirSync(rawDir)
        .filter((f) => !f.startsWith('_') && (f.endsWith('.json') || f.endsWith('.csv'))) // _-prefixed = templates/notes
        .sort()
    : [];
  const schemaValidRecords: ProductRecord[] = [];
  const quarantined: Array<{ raw: unknown; errors: string[]; sourceFile?: string }> = [];

  for (const file of files) {
    const fullPath = path.join(rawDir, file);
    const content = fs.readFileSync(fullPath, 'utf-8');
    const rawItems: Record<string, unknown>[] = file.endsWith('.csv')
      ? parseCsvToRawObjects(content)
      : (() => {
          const parsedJson = JSON.parse(content);
          return Array.isArray(parsedJson) ? parsedJson : [parsedJson];
        })();

    for (const rawItem of rawItems) {
      const item = derivePer100gFromServing(rawItem);
      if (!item.slug && item.brand && item.productName) {
        item.slug = createCanonicalSlug(String(item.brand), String(item.productName));
      }
      const parsed = ProductRecordSchema.safeParse(item);
      if (!parsed.success) {
        quarantined.push({
          raw: item,
          sourceFile: file,
          errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      } else {
        schemaValidRecords.push(parsed.data);
      }
    }
  }

  const { merged, conflicts } = consolidateVariants(schemaValidRecords);
  for (const conflict of conflicts) {
    quarantined.push({ raw: conflict.record, errors: [conflict.reason] });
  }

  const approvedRecords: ProductRecord[] = [];
  for (const record of merged) {
    const gate = runQualityGate(record);
    if (!gate.passed) {
      quarantined.push({ raw: record, errors: gate.reasons });
    } else {
      approvedRecords.push(record);
    }
  }

  const runId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const releaseDir = path.join(releasesRoot, `release-${runId}`);
  const tempSymlink = path.join(parentDir, `.approved-link-${runId}`);
  const quarantineStagingFile = path.join(quarantineDir, `${STAGING_PREFIX}${runId}`);
  const quarantineFinalFile = path.join(quarantineDir, QUARANTINE_REPORT);

  // Symlink targets are RELATIVE to the link's directory. An absolute target such as
  // /Users/me/project/src/data/.approved-releases/... breaks the moment the tree is
  // moved, copied into a CI container, or (by mistake) committed to git.
  const linkTarget = (dir: string) => path.relative(parentDir, dir);

  // Once the live pointer has moved, the new release IS production. From that point a
  // failure must not delete anything belonging to it, including the staged quarantine
  // report that describes it; the next successful run finalises or replaces it.
  let swapped = false;

  try {
    fs.mkdirSync(releaseDir, { recursive: true });
    for (const record of approvedRecords) {
      const enriched = enrichProduct(record, approvedRecords);
      fs.writeFileSync(
        path.join(releaseDir, `${record.slug}.json`),
        JSON.stringify(enriched, null, 2)
      );
    }

    const stagedFiles = fs.readdirSync(releaseDir).filter((f) => f.endsWith('.json'));
    if (stagedFiles.length !== approvedRecords.length) {
      throw new Error(
        `Release verification failed: expected ${approvedRecords.length} files, found ${stagedFiles.length}.`
      );
    }

    const quarantinePayload = JSON.stringify(quarantined, null, 2);
    JSON.parse(quarantinePayload);
    fs.writeFileSync(quarantineStagingFile, quarantinePayload);

    hooks?.beforeCommit?.(releaseDir);

    if (pathExists(approvedDir)) {
      const stat = fs.lstatSync(approvedDir);
      if (!stat.isSymbolicLink()) {
        // First run after a plain directory existed (fresh clone, CI cache, etc.):
        // move it aside and point at it so the swap below is a symlink-to-symlink rename.
        const legacyDir = path.join(releasesRoot, `legacy-${runId}`);
        fs.renameSync(approvedDir, legacyDir);
        fs.symlinkSync(linkTarget(legacyDir), approvedDir, 'dir');
      }
    }

    fs.symlinkSync(linkTarget(releaseDir), tempSymlink, 'dir');
    fs.renameSync(tempSymlink, approvedDir); // atomic pointer swap (rename(2))
    swapped = true;

    hooks?.afterApprovedSwap?.();

    fs.renameSync(quarantineStagingFile, quarantineFinalFile);

    // Remove staging reports left behind by earlier interrupted runs.
    for (const entry of fs.readdirSync(quarantineDir)) {
      if (entry.startsWith(STAGING_PREFIX)) {
        fs.rmSync(path.join(quarantineDir, entry), { force: true });
      }
    }

    const activeTarget = fs.realpathSync(approvedDir);
    for (const entry of fs.readdirSync(releasesRoot)) {
      const candidate = path.join(releasesRoot, entry);
      if (safeRealpath(candidate) !== activeTarget) {
        fs.rmSync(candidate, { recursive: true, force: true });
      }
    }

    return {
      approvedCount: approvedRecords.length,
      quarantinedCount: quarantined.length,
    };
  } catch (err) {
    if (pathExists(tempSymlink)) {
      fs.rmSync(tempSymlink, { force: true });
    }
    if (!swapped) {
      if (pathExists(quarantineStagingFile)) {
        fs.rmSync(quarantineStagingFile, { force: true });
      }
      const currentLiveTarget = pathExists(approvedDir) ? safeRealpath(approvedDir) : null;
      if (pathExists(releaseDir) && currentLiveTarget !== safeRealpath(releaseDir)) {
        fs.rmSync(releaseDir, { recursive: true, force: true });
      }
    }
    throw err;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  const stats = runIngestion();
  console.log(
    `Ingestion Complete | Approved: ${stats.approvedCount} | Quarantined: ${stats.quarantinedCount}`
  );
}
