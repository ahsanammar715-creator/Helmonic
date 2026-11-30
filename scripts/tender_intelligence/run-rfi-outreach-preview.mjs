import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  hydrateTenderArtifacts,
  persistRfiOutreachPreview,
} from "../../src/lib/tender-intelligence/blob-artifacts.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, "../..");
const artifactRoot = process.env.HELMONIC_TENDER_ARTIFACT_ROOT
  ? path.resolve(process.env.HELMONIC_TENDER_ARTIFACT_ROOT)
  : path.join(repoRoot, "local-artifacts", "tender-intelligence");
const runId = process.env.HELMONIC_OUTREACH_PREVIEW_RUN_ID?.trim()
  || new Date().toISOString().replace(/[:.]/g, "-");
const ledgerPath = path.join(artifactRoot, "document-proven", "confirmed-ledger.json");
const previewRoot = path.join(artifactRoot, "rfi-outreach-preview");

const hydration = await hydrateTenderArtifacts(artifactRoot);
if (!hydration.enabled || hydration.downloaded === 0) {
  throw new Error("The completed Tender Intelligence ledger could not be hydrated from private storage.");
}
const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
const ledgerRecords = Array.isArray(ledger) ? ledger : ledger.opportunities ?? [];
const compatibility = {
  classificationNoiseRfi: ledgerRecords.filter((record) => record.classification === "noise-related-rfi").length,
  officialTextEvidence: ledgerRecords.filter((record) => record.evidenceStatus === "official-text").length,
  partyEmailAvailable: ledgerRecords.filter((record) => (record.parties ?? []).some((party) => party.email)).length,
  routingEmailAvailable: ledgerRecords.filter((record) => (record.routingEvidence ?? []).some((evidence) => evidence.matchedEmail)).length,
};

process.env.HELMONIC_OUTREACH_INPUT_PATH = ledgerPath;
process.env.HELMONIC_OUTREACH_PREVIEW_ROOT = previewRoot;
await import("./generate-rfi-outreach-preview.mjs");

const persistence = await persistRfiOutreachPreview(artifactRoot, runId);
if (!persistence.enabled || persistence.uploaded !== 6) {
  throw new Error("The private RFI outreach review pack was not fully persisted.");
}

const preview = JSON.parse(await readFile(path.join(previewRoot, "latest.json"), "utf8"));
console.log(`RFI_OUTREACH_PREVIEW_RECEIPT=${JSON.stringify({
  deliveryEnabled: false,
  odooWritesEnabled: false,
  privateAzurePrefix: persistence.prefix,
  counts: preview.counts,
  compatibility,
})}`);
