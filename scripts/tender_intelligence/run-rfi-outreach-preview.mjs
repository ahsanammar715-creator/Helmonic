import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  hydrateTenderArtifacts,
  persistRfiOutreachPreview,
} from "../../src/lib/tender-intelligence/blob-artifacts.ts";
import { hasConfirmedCurrentAcousticEvidence } from "../../src/lib/tender-intelligence/acoustic-evidence-guard.ts";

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
const noiseRfiRecords = ledgerRecords.filter((record) => record.classification === "noise-related-rfi");
const confirmedNoiseRfiRecords = noiseRfiRecords.filter(hasConfirmedCurrentAcousticEvidence);
const hasPartyEmail = (record) => (record.parties ?? []).some((party) => party.email);
const hasRoutingEmail = (record) => (record.routingEvidence ?? []).some((evidence) => evidence.matchedEmail);
const compatibility = {
  classificationNoiseRfi: noiseRfiRecords.length,
  confirmedNoiseRfi: confirmedNoiseRfiRecords.length,
  confirmedNoiseRfiWithPartyEmail: confirmedNoiseRfiRecords.filter(hasPartyEmail).length,
  confirmedNoiseRfiWithRoutingEmail: confirmedNoiseRfiRecords.filter(hasRoutingEmail).length,
  officialTextEvidence: ledgerRecords.filter((record) => record.evidenceStatus === "official-text").length,
  partyEmailAvailable: ledgerRecords.filter(hasPartyEmail).length,
  routingEmailAvailable: ledgerRecords.filter(hasRoutingEmail).length,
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
