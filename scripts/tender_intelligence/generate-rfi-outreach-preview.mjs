import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRfiOutreachPreview,
  rfiOutreachPreviewHtml,
  rfiOutreachReceiptCsv,
  rfiOutreachKey,
} from "../../src/lib/tender-intelligence/rfi-outreach.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, "../..");
const outputRoot = process.env.HELMONIC_OUTREACH_PREVIEW_ROOT
  ? path.resolve(process.env.HELMONIC_OUTREACH_PREVIEW_ROOT)
  : path.join(repoRoot, "local-artifacts", "rfi-outreach-preview");

async function configuredLogoDataUri() {
  const logoPath = process.env.HELMONIC_OUTREACH_LOGO_PATH
    ? path.resolve(process.env.HELMONIC_OUTREACH_LOGO_PATH)
    : path.join(repoRoot, "assets", "email", "iacoustics-25-white.png");
  const extension = path.extname(logoPath).toLowerCase();
  const mimeType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg"
    : extension === ".svg" ? "image/svg+xml" : "image/png";
  try {
    return `data:${mimeType};base64,${(await readFile(logoPath)).toString("base64")}`;
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
}

function acousticRecord(overrides = {}) {
  return {
    id: "warm-rfi",
    crmExternalId: "helmonic-lead:warm-rfi",
    type: "planning-pipeline-lead",
    sourceSystem: "National Planning Register",
    sourceRecordId: "NPR-2026-WARM",
    title: "Riverside Offices acoustic RFI",
    description: "Further information requests a noise impact assessment.",
    sourceUrl: "https://example.invalid/planning/warm",
    evidenceStatus: "official-text",
    evidenceExcerpt: "The applicant shall submit a noise impact assessment prepared by a suitably qualified acoustic consultant.",
    classification: "noise-related-rfi",
    planningAuthority: "Example County Council",
    projectReference: "REF-2026-100",
    rfiPublishedAt: "2026-11-30",
    responseDeadline: "2026-12-20",
    cpvCodes: [],
    matchedTerms: ["noise impact assessment", "acoustic consultant"],
    fitScore: 98,
    leadQuality: "excellent",
    leadDisposition: "active",
    deduplicationStatus: "unique",
    outreachEligibility: "eligible",
    routedTo: "Glen",
    emailRelationshipStatus: "verified-single-owner",
    emailRelationshipOwner: "Glen",
    parties: [{ name: "Alex Byrne", role: "agent", email: "alex@example.ie", organisation: "Example Planning Ltd" }],
    routingEvidence: [{
      party: "Example Planning Ltd",
      matchedEntity: "Alex Byrne",
      matchedEmail: "alex@example.ie",
      emailSubject: "Harbour Hotel acoustic design review",
      emailSentAt: "2025-06-12T10:30:00Z",
      emailContext: "Glen reviewed the proposed plant noise controls and agreed the next design-stage submission with Alex.",
      previousProjects: ["Harbour Hotel acoustic design review"],
      matchType: "exact-email",
      evidenceOwners: ["Glen"],
      evidenceRefs: ["[E:glen:demo-100]"],
    }],
    historicalProjectMatches: [{
      title: "Harbour Hotel acoustic design review",
      relationship: "same-contact",
      matchedOn: ["Alex Byrne", "Example Planning Ltd"],
      sourceId: "demo-history-1",
      excerpt: "Prior acoustic design review for Example Planning Ltd.",
    }],
    ...overrides,
  };
}

const controlledRecords = [
  acousticRecord(),
  acousticRecord({
    id: "cold-rfi",
    crmExternalId: "helmonic-lead:cold-rfi",
    sourceRecordId: "NPR-2026-COLD",
    title: "Market Street residential RFI",
    projectReference: "REF-2026-101",
    parties: [{ name: "Niamh Kelly", role: "architect", email: "niamh@example.ie", organisation: "Example Architects" }],
    routedTo: "Owen",
    emailRelationshipStatus: "no-confirmed-match",
    emailRelationshipOwner: undefined,
    routingEvidence: [],
    historicalProjectMatches: [],
  }),
  acousticRecord({
    id: "duplicate-warm-rfi",
    sourceRecordId: "BUILDINGINFO-2026-WARM",
    deduplicationStatus: "canonical",
  }),
  acousticRecord({
    id: "fresh-cold-rfi",
    crmExternalId: "helmonic-lead:fresh-cold-rfi",
    sourceRecordId: "NPR-2026-FRESH-COLD",
    title: "Canal Quarter residential RFI",
    projectReference: "REF-2026-104",
    parties: [{ name: "Orla Murphy", role: "architect", email: "orla@example.ie", organisation: "Example Design Studio" }],
    routedTo: "Glen",
    emailRelationshipStatus: "no-confirmed-match",
    emailRelationshipOwner: undefined,
    routingEvidence: [],
    historicalProjectMatches: [],
  }),
  acousticRecord({
    id: "eoghan-warm-rfi",
    crmExternalId: "helmonic-lead:eoghan-warm-rfi",
    sourceRecordId: "NPR-2026-EOGHAN-WARM",
    title: "Docklands mixed-use development RFI",
    projectReference: "REF-2026-105",
    planningAuthority: "Dublin City Council",
    rfiPublishedAt: "2026-11-29",
    parties: [{ name: "Sarah Nolan", role: "agent", email: "sarah@example.ie", organisation: "Example Urban Planning" }],
    routedTo: "Owen",
    emailRelationshipStatus: "verified-single-owner",
    emailRelationshipOwner: "Owen",
    routingEvidence: [{
      party: "Example Urban Planning",
      matchedEntity: "Sarah Nolan",
      matchedEmail: "sarah@example.ie",
      emailSubject: "City Centre apartments environmental noise assessment",
      emailSentAt: "2026-03-18T14:20:00Z",
      emailContext: "Eoghan reviewed the environmental noise assessment scope with Sarah and coordinated the planning submission requirements.",
      previousProjects: ["City Centre apartments environmental noise assessment"],
      matchType: "exact-email",
      evidenceOwners: ["Owen"],
      evidenceRefs: ["[E:eoghan:demo-205]"],
    }],
    historicalProjectMatches: [{
      title: "City Centre apartments environmental noise assessment",
      relationship: "same-contact",
      matchedOn: ["Sarah Nolan", "Example Urban Planning"],
      sourceId: "demo-history-2",
      excerpt: "Previous environmental noise assessment support for Example Urban Planning.",
    }],
  }),
  acousticRecord({
    id: "source-duplicate",
    crmExternalId: "helmonic-lead:source-duplicate",
    projectReference: "REF-2026-102",
    deduplicationStatus: "duplicate",
  }),
  acousticRecord({
    id: "not-acoustic",
    crmExternalId: "helmonic-lead:not-acoustic",
    projectReference: "REF-2026-103",
    classification: "further-information-request",
    evidenceExcerpt: "Further information is required about landscaping only.",
    matchedTerms: [],
  }),
];

let records = controlledRecords;
let inputMode = "controlled-rehearsal";
if (process.env.HELMONIC_OUTREACH_INPUT_PATH) {
  const supplied = JSON.parse(await readFile(path.resolve(process.env.HELMONIC_OUTREACH_INPUT_PATH), "utf8"));
  records = Array.isArray(supplied) ? supplied : supplied.opportunities ?? supplied.records ?? [];
  inputMode = "supplied-ledger";
}

let history = [];
if (process.env.HELMONIC_OUTREACH_HISTORY_PATH) {
  const supplied = JSON.parse(await readFile(path.resolve(process.env.HELMONIC_OUTREACH_HISTORY_PATH), "utf8"));
  history = Array.isArray(supplied) ? supplied : supplied.history ?? [];
} else {
  const cold = records.find((record) => record.id === "cold-rfi");
  if (cold) history.push({
    outreachKey: rfiOutreachKey(cold, "niamh@example.ie"),
    recipient: "niamh@example.ie",
    status: "sent",
    recordedAt: "2026-11-29T09:00:00Z",
  });
}

const previewGeneratedAt = process.env.HELMONIC_OUTREACH_PREVIEW_AT ?? new Date().toISOString();
const preview = buildRfiOutreachPreview(records, history, previewGeneratedAt);
const logoDataUri = await configuredLogoDataUri();
await mkdir(outputRoot, { recursive: true });
await Promise.all([
  writeFile(path.join(outputRoot, "latest.json"), `${JSON.stringify({ ...preview, inputMode }, null, 2)}\n`, "utf8"),
  writeFile(path.join(outputRoot, "latest.csv"), `${rfiOutreachReceiptCsv(preview)}\n`, "utf8"),
  writeFile(path.join(outputRoot, "latest.html"), rfiOutreachPreviewHtml(preview, { logoDataUri }), "utf8"),
]);

console.log(`TENDER_INTELLIGENCE_OUTREACH_PREVIEW_JSON=${JSON.stringify({
  inputMode,
  deliveryEnabled: false,
  outputRoot,
  counts: preview.counts,
})}`);
