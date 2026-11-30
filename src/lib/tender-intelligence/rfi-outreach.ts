import { createHash } from "node:crypto";

import { hasConfirmedCurrentAcousticEvidence } from "./acoustic-evidence-guard.ts";
import type {
  LeadOwner,
  LeadParty,
  RelationshipRoutingEvidence,
  TenderOpportunity,
} from "./types.ts";

export const RFI_OUTREACH_DESIGN_VERSION = "rfi-outreach-2026-11-30-v1";

export const RFI_OUTREACH_DESIGN_LOCK = Object.freeze({
  replyTo: "info@iacoustics.net",
  signatureFont: "Times New Roman",
  signatureWidthPx: 900,
  logoWidthPx: 560,
  opaqueWhiteBackground: true,
  boldReplyInstruction: true,
  includePostscript: true,
  deliveryDefault: "preview-only",
} as const);

export type OutreachHistoryStatus =
  | "queued"
  | "sent"
  | "replied"
  | "opted-out"
  | "suppressed"
  | "manual-hold";

export type OutreachHistoryEntry = {
  outreachKey: string;
  rfiScopeKey?: string;
  recipient: string;
  status: OutreachHistoryStatus;
  recordedAt?: string;
};

export type RfiOutreachReceipt = {
  recordId: string;
  crmExternalId: string;
  project: string;
  projectReference: string;
  recipient: string;
  contactName: string;
  company: string;
  rfiScopeKey: string;
  outreachKey: string;
  disposition: "selected" | "held" | "duplicate";
  reason: string;
  relationshipType: "warm" | "new-contact";
  sender: "Jim" | "Eoghan" | "Glen";
  assignedConsultant: LeadOwner;
  relationshipSummary: string;
  subject?: string;
  bodyText?: string;
  bodyHtml?: string;
  replyTo?: string;
};

export type RfiOutreachPreview = {
  designVersion: typeof RFI_OUTREACH_DESIGN_VERSION;
  generatedAt: string;
  mode: "preview-only";
  deliveryEnabled: false;
  counts: {
    input: number;
    selected: number;
    held: number;
    duplicates: number;
    warm: number;
    newContact: number;
  };
  receipts: RfiOutreachReceipt[];
};

type SenderProfile = {
  key: "Jim" | "Eoghan" | "Glen";
  name: string;
  qualifications: string;
  title: string;
  phone: string;
  mobile?: string;
  email: string;
  address: string;
  linkedin?: string;
};

const SENDERS: Record<"Jim" | "Eoghan" | "Glen", SenderProfile> = {
  Jim: {
    key: "Jim",
    name: "Jim Dunne",
    qualifications: "MSc, MIOA",
    title: "Managing Director, Senior Acoustician",
    phone: "+353 (0)1 452 1133",
    email: "jim.dunne@iacoustics.net",
    address: "Unit A16, Kingswood Business Park, Baldonnell, Dublin 22, Ireland",
  },
  Eoghan: {
    key: "Eoghan",
    name: "Eoghan Tyrrell",
    qualifications: "MIOA MSc MPhil",
    title: "Senior Acoustic Consultant",
    phone: "01 452 1133",
    mobile: "086 200 8748",
    email: "eoghan.tyrrell@iacoustics.net",
    address: "Unit A1, Kingswood Business Park, Baldonnell, Dublin 22, D22 KX04",
  },
  Glen: {
    key: "Glen",
    name: "Glen Plunkett",
    qualifications: "MSc, PGDip, CEng, MIOA",
    title: "Senior Acoustic Consultant",
    phone: "01 452 1133",
    mobile: "086 199 3980",
    email: "glen.plunkett@iacoustics.net",
    address: "Unit A1, Kingswood Business Park, Baldonnell, Dublin 22, D22 KX04",
    linkedin: "https://www.linkedin.com/in/glen-plunkett-72a89b107/",
  },
};

const ROLE_PRIORITY: LeadParty["role"][] = ["agent", "architect", "applicant", "developer", "consultant", "contractor", "other"];
const REPLY_TO = "info@iacoustics.net";
const LOGO_CID = "cid:iacoustics-25-logo";
const PS_LINE = "P.S. In addition to planning noise assessments, iAcoustics provides architectural and building acoustics, environmental noise and vibration assessments, sound insulation testing, mechanical services noise control and acoustic design.";
const CONFIDENTIALITY = "The content of this email is confidential and intended for the recipient specified in this message only. It is strictly forbidden to share any part of this message with any third party without the written consent of the sender. If you received this message by mistake, please reply to this message and follow with its deletion, so that we can ensure such a mistake does not occur in the future.";

function compact(value: unknown, limit = 400) {
  const clean = String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b(?:from|sent|to|subject):\s.*$/i, "")
    .replace(/the content of this email is confidential[\s\S]*$/i, "")
    .trim();
  return clean.length <= limit ? clean : `${clean.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

function normalizedEmail(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizedIdentity(value: unknown) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "-");
}

function unique(values: Array<string | undefined>) {
  return [...new Set(values.map((value) => compact(value, 240)).filter(Boolean))];
}

function isExternalEmail(email: string) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !email.endsWith("@iacoustics.net");
}

function exactRelationshipMatches(record: TenderOpportunity) {
  return [...(record.routingEvidence ?? [])]
    .filter((match) => match.matchType !== "exact-domain" && (match.evidenceOwners?.length ?? 0) > 0)
    .sort((left, right) => String(right.emailSentAt ?? "").localeCompare(String(left.emailSentAt ?? "")));
}

function verifiedWarmRelationship(record: TenderOpportunity) {
  return ["verified-single-owner", "verified-multiple-owners"].includes(record.emailRelationshipStatus ?? "")
    && exactRelationshipMatches(record).length > 0;
}

function partyCompany(party: LeadParty | undefined) {
  return compact(party?.organisation || "", 160);
}

function findRecipient(record: TenderOpportunity) {
  const parties = (record.parties ?? []).filter((party) => isExternalEmail(normalizedEmail(party.email)));
  if (parties.length === 0) return undefined;
  const exactEmails = new Set(exactRelationshipMatches(record).map((match) => normalizedEmail(match.matchedEmail)).filter(Boolean));
  const warmExact = parties.find((party) => exactEmails.has(normalizedEmail(party.email)));
  if (warmExact) return warmExact;
  return [...parties].sort((left, right) => ROLE_PRIORITY.indexOf(left.role) - ROLE_PRIORITY.indexOf(right.role))[0];
}

function contactFirstName(name: string) {
  return compact(name, 100).split(/\s+/)[0] || "there";
}

function currentRfiIdentity(record: TenderOpportunity) {
  const exactDocument = [...(record.evidenceDocuments ?? [])]
    .filter((document) => document.classification === "noise-related-rfi" || document.rfiPublishedAt || document.responseDeadline)
    .sort((left, right) => String(right.rfiPublishedAt ?? right.receivedAt ?? "").localeCompare(String(left.rfiPublishedAt ?? left.receivedAt ?? "")))[0];
  return normalizedIdentity(
    record.rfiPublishedAt
      || record.rfiReceivedAt
      || exactDocument?.rfiPublishedAt
      || exactDocument?.receivedAt
      || record.responseDeadline
      || exactDocument?.responseDeadline
      || exactDocument?.id
      || "rfi-date-unavailable",
  );
}

export function rfiOutreachScopeKey(record: TenderOpportunity) {
  const projectIdentity = [
    normalizedIdentity(record.planningAuthority),
    normalizedIdentity(record.projectReference || record.crmExternalId || record.canonicalOpportunityId || record.id),
  ].join("|");
  const identity = `${projectIdentity}|${currentRfiIdentity(record)}`;
  return `rfi-scope:${createHash("sha256").update(identity).digest("hex").slice(0, 28)}`;
}

export function rfiOutreachKey(record: TenderOpportunity, recipient: string) {
  const identity = `${rfiOutreachScopeKey(record)}|${normalizedEmail(recipient)}`;
  return `rfi-outreach:${createHash("sha256").update(identity).digest("hex").slice(0, 28)}`;
}

function consultantName(owner: Exclude<LeadOwner, "unassigned">) {
  return owner === "Glen" ? "Glen Plunkett" : "Eoghan Tyrrell";
}

function senderFor(record: TenderOpportunity): SenderProfile | undefined {
  if (!verifiedWarmRelationship(record)) return SENDERS.Jim;
  const owners = unique(exactRelationshipMatches(record).flatMap((match) => match.evidenceOwners ?? []));
  if (record.routedTo === "Glen" && owners.includes("Glen")) return SENDERS.Glen;
  if (record.routedTo === "Owen" && owners.includes("Owen")) return SENDERS.Eoghan;
  if (owners.length === 1) return owners[0] === "Glen" ? SENDERS.Glen : SENDERS.Eoghan;
  return undefined;
}

function matchedCompany(record: TenderOpportunity, recipient: LeadParty | undefined, match: RelationshipRoutingEvidence | undefined) {
  return partyCompany(recipient) || compact(match?.party || record.applicant || record.buyer || "", 160);
}

export function buildDetailedRelationshipSummary(record: TenderOpportunity, recipient?: LeadParty) {
  const matches = exactRelationshipMatches(record);
  if (!verifiedWarmRelationship(record) || matches.length === 0) {
    return "No exact, evidence-backed previous relationship is verified for this outreach contact.";
  }
  const latest = matches[0];
  const company = matchedCompany(record, recipient, latest) || "the matched project organisation";
  const contact = compact(latest.matchedEntity || recipient?.name || latest.party, 160);
  const owners = unique(matches.flatMap((match) => match.evidenceOwners ?? [])).map((owner) => consultantName(owner as Exclude<LeadOwner, "unassigned">));
  const previousProjects = unique([
    ...matches.flatMap((match) => match.previousProjects ?? []),
    ...(record.historicalProjectMatches ?? [])
      .filter((match) => ["same-project", "same-organisation", "same-contact"].includes(match.relationship))
      .map((match) => match.title),
  ]);
  const context = compact(latest.emailContext || latest.emailSubject || "", 320).replace(/[.!?]+$/, "");
  const evidenceRefs = unique(matches.flatMap((match) => match.evidenceRefs));
  return [
    `Verified warm relationship with ${contact} at ${company}.`,
    owners.length ? `iAcoustics relationship owner${owners.length === 1 ? "" : "s"}: ${owners.join(" and ")}.` : "",
    previousProjects.length ? `Previous project${previousProjects.length === 1 ? "" : "s"}: ${previousProjects.join("; ")}.` : "The evidence confirms prior correspondence, but a reliable previous project title is not available.",
    latest.emailSentAt ? `Most recent verified contact: ${compact(latest.emailSentAt, 40)}.` : "",
    latest.emailSubject ? `Conversation subject: ${compact(latest.emailSubject, 180)}.` : "",
    context ? `Relevant context: ${context}.` : "",
    evidenceRefs.length ? `Internal evidence references: ${evidenceRefs.join(", ")}.` : "",
    "This summary is relationship context only. The current project's acoustic requirement is verified separately before outreach.",
  ].filter(Boolean).join(" ");
}

function warmOpening(record: TenderOpportunity, recipient: LeadParty) {
  const matches = exactRelationshipMatches(record);
  const sender = senderFor(record);
  const relationshipOwner = sender?.key === "Glen" ? "Glen" : "Owen";
  const latest = matches.find((match) => match.evidenceOwners?.includes(relationshipOwner)) ?? matches[0];
  const company = matchedCompany(record, recipient, latest) || "your organisation";
  const projects = unique([
    ...(matches.flatMap((match) => match.previousProjects ?? [])),
    ...(record.historicalProjectMatches ?? [])
      .filter((match) => ["same-project", "same-organisation", "same-contact"].includes(match.relationship))
      .map((match) => match.title),
  ]).slice(0, 2);
  const previousWork = projects.length
    ? `We previously worked with ${company} on ${projects.join(" and ")}.`
    : `We have a verified history of previous work and correspondence with ${company}.`;
  const contact = latest.matchedEntity || recipient.name;
  return `${previousWork} I was in contact with ${contact} during that work, so I wanted to contact you directly regarding ${record.title}.`;
}

function subjectFor(record: TenderOpportunity) {
  const reference = compact(record.projectReference, 80);
  const title = compact(record.title, 150).replace(/\s+RFI$/i, "");
  return `${title} RFI: acoustic assessment support${reference ? ` | ${reference}` : ""}`;
}

function signatureText(sender: SenderProfile) {
  return [
    sender.name,
    `${sender.qualifications} | ${sender.title}`,
    "iAcoustics",
    sender.address,
    `Phone: ${sender.phone}`,
    sender.mobile ? `Mobile: ${sender.mobile}` : "",
    `Email: ${sender.email}`,
    "www.iAcoustics.net",
  ].filter(Boolean).join("\n");
}

function html(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function signatureHtml(sender: SenderProfile) {
  const [firstName, ...surnameParts] = sender.name.split(/\s+/);
  const surname = surnameParts.join(" ");
  const addressParts = sender.address.split(", ");
  return `<table role="presentation" width="900" bgcolor="#ffffff" cellpadding="0" cellspacing="0" style="width:900px;max-width:100%;border-collapse:collapse;background-color:#ffffff !important;color:#111111 !important;font-family:'Times New Roman',Times,serif"><tr><td width="275" bgcolor="#ffffff" style="width:275px;padding:18px 14px 14px 6px;vertical-align:top;background-color:#ffffff !important;color:#111111 !important;font-family:'Times New Roman',Times,serif"><div style="font-family:'Times New Roman',Times,serif;font-size:19px;line-height:23px;font-weight:700;color:#111111 !important"><span style="background-color:#fff08a !important;color:#111111 !important;padding:1px 3px">${html(firstName)}</span> ${html(surname)}</div><div style="font-family:'Times New Roman',Times,serif;font-size:14px;line-height:19px;font-weight:600;color:#0b4f87 !important">${html(sender.qualifications)}</div><div style="font-family:'Times New Roman',Times,serif;font-size:14px;line-height:19px;font-weight:600;color:#0b4f87 !important">${html(sender.title)}</div><div style="height:16px;line-height:16px">&nbsp;</div><div style="font-family:'Times New Roman',Times,serif;font-size:13px;line-height:19px;color:#111111 !important">Phone: ${html(sender.phone)}${sender.mobile ? `<br>Mobile: ${html(sender.mobile)}` : ""}<br>Email: <a href="mailto:${html(sender.email)}" style="color:#0057b8 !important;text-decoration:underline;font-weight:700">${html(sender.email)}</a><br>${addressParts.map(html).join("<br>")}${sender.linkedin ? `<br><a href="${html(sender.linkedin)}" style="display:inline-block;margin-top:4px;color:#111111 !important;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:17px;font-weight:700;text-decoration:none">in</a>` : ""}</div></td><td width="2" bgcolor="#cfcfcf" style="width:2px;background-color:#cfcfcf !important;font-size:1px;line-height:1px">&nbsp;</td><td width="600" bgcolor="#ffffff" style="width:600px;padding:8px 4px 8px 20px;vertical-align:middle;background-color:#ffffff !important;color:#111111 !important"><img src="${LOGO_CID}" width="560" alt="iAcoustics, celebrating 25 years" style="display:block;width:560px;max-width:100%;height:auto;background-color:#ffffff !important;border:0"></td></tr><tr><td colspan="3" height="1" bgcolor="#d9d9d9" style="height:1px;background-color:#d9d9d9 !important;font-size:1px;line-height:1px">&nbsp;</td></tr><tr><td colspan="3" bgcolor="#ffffff" style="padding:10px 6px 16px;font-family:'Times New Roman',Times,serif;font-size:10px;line-height:15px;color:#555555 !important;background-color:#ffffff !important">${html(CONFIDENTIALITY)}</td></tr></table>`;
}

function buildMessage(record: TenderOpportunity, recipient: LeadParty, sender: SenderProfile, warm: boolean) {
  const opening = warm
    ? warmOpening(record, recipient)
    : `We understand that a Request for Further Information has been issued in relation to ${record.title}, which includes a requirement for a noise impact assessment.`;
  const experience = warm
    ? "We have extensive experience in undertaking noise and vibration assessments in support of planning applications and responding to the specific requirements of planning authorities."
    : "iAcoustics is an established acoustic consultancy with extensive experience in undertaking noise and vibration assessments in support of planning applications and responding to the specific requirements of planning authorities.";
  const paragraphs = [
    opening,
    experience,
    "We would be happy to review the RFI, advise on the scope of assessment required, and provide a fee proposal for undertaking the necessary works.",
    "Should you require assistance in addressing this aspect of the RFI, please reply to this email and our team will respond.",
  ];
  const bodyText = [
    `Hi ${contactFirstName(recipient.name)},`,
    "",
    ...paragraphs.flatMap((paragraph) => [paragraph, ""]),
    "Kind regards,",
    "",
    signatureText(sender),
    "",
    PS_LINE,
  ].join("\n");
  const bodyHtml = `<div style="background:#ffffff;color:#172033;font-family:Arial,sans-serif;font-size:15px;line-height:1.55;max-width:940px;padding:24px"><p>Hi ${html(contactFirstName(recipient.name))},</p>${paragraphs.map((paragraph) => paragraph.startsWith("Should you require") ? `<p><strong>${html(paragraph)}</strong></p>` : `<p>${html(paragraph)}</p>`).join("")}<p>Kind regards,</p>${signatureHtml(sender)}<p style="margin-top:18px"><strong>P.S.</strong> ${html(PS_LINE.replace(/^P\.S\.\s*/, ""))}</p></div>`;
  return { subject: subjectFor(record), bodyText, bodyHtml };
}

function holdReceipt(record: TenderOpportunity, reason: string, details: Partial<RfiOutreachReceipt> = {}): RfiOutreachReceipt {
  return {
    recordId: record.id,
    crmExternalId: record.crmExternalId ?? record.canonicalOpportunityId ?? record.id,
    project: record.title,
    projectReference: record.projectReference ?? "",
    recipient: details.recipient ?? "",
    contactName: details.contactName ?? "",
    company: details.company ?? "",
    rfiScopeKey: details.rfiScopeKey ?? rfiOutreachScopeKey(record),
    outreachKey: details.outreachKey ?? "",
    disposition: details.disposition ?? "held",
    reason,
    relationshipType: details.relationshipType ?? (verifiedWarmRelationship(record) ? "warm" : "new-contact"),
    sender: details.sender ?? senderFor(record)?.key ?? "Jim",
    assignedConsultant: record.routedTo ?? "unassigned",
    relationshipSummary: details.relationshipSummary ?? buildDetailedRelationshipSummary(record),
  };
}

export function buildRfiOutreachPreview(
  records: TenderOpportunity[],
  history: OutreachHistoryEntry[] = [],
  generatedAt = new Date().toISOString(),
): RfiOutreachPreview {
  const historyByKey = new Map(history.map((entry) => [`${entry.outreachKey}|${normalizedEmail(entry.recipient)}`, entry]));
  const protectedHistoryScopes = new Map(history.filter((entry) => entry.rfiScopeKey).map((entry) => [entry.rfiScopeKey!, entry]));
  const seenScopes = new Set<string>();
  const receipts: RfiOutreachReceipt[] = [];

  for (const record of records) {
    if (record.classification !== "noise-related-rfi" || !hasConfirmedCurrentAcousticEvidence(record)) {
      receipts.push(holdReceipt(record, "Held: current-project acoustic RFI evidence is not verified."));
      continue;
    }
    if (record.deduplicationStatus === "duplicate") {
      receipts.push(holdReceipt(record, "Duplicate source record: the canonical CRM opportunity is the only outreach candidate.", { disposition: "duplicate" }));
      continue;
    }
    if (record.outreachEligibility && record.outreachEligibility !== "eligible") {
      receipts.push(holdReceipt(record, `Held by appointment safeguard: ${record.outreachSuppressionReason || record.outreachEligibility}.`));
      continue;
    }
    if (["resolved"].includes(record.cycleStatus ?? "") || ["background", "already-won"].includes(record.leadDisposition ?? "")) {
      receipts.push(holdReceipt(record, "Held: the opportunity is resolved, background-only or already won."));
      continue;
    }

    const recipient = findRecipient(record);
    if (!recipient?.email) {
      receipts.push(holdReceipt(record, "Held: no verified external recipient email is available."));
      continue;
    }
    const recipientEmail = normalizedEmail(recipient.email);
    const rfiScopeKey = rfiOutreachScopeKey(record);
    const outreachKey = rfiOutreachKey(record, recipientEmail);
    const relationshipSummary = buildDetailedRelationshipSummary(record, recipient);
    const company = partyCompany(recipient) || compact(record.applicant || record.buyer || "", 160);
    const warm = verifiedWarmRelationship(record);
    const sender = senderFor(record);
    const base = {
      recipient: recipientEmail,
      contactName: recipient.name,
      company,
      rfiScopeKey,
      outreachKey,
      relationshipType: warm ? "warm" as const : "new-contact" as const,
      relationshipSummary,
    };

    if (!sender) {
      receipts.push(holdReceipt(record, "Held: multiple verified relationship owners exist and no matching assigned consultant resolves the sender.", base));
      continue;
    }
    const dedupeIdentity = `${outreachKey}|${recipientEmail}`;
    if (seenScopes.has(rfiScopeKey)) {
      receipts.push(holdReceipt(record, "Duplicate outreach candidate: this RFI already has an initial outreach candidate in this batch.", {
        ...base,
        disposition: "duplicate",
        sender: sender.key,
      }));
      continue;
    }

    const previous = historyByKey.get(dedupeIdentity) ?? protectedHistoryScopes.get(rfiScopeKey);
    if (previous) {
      const reason = previous.status === "replied"
        ? "Held: the recipient has already replied to this RFI outreach."
        : previous.status === "opted-out"
          ? "Held: the recipient is opted out or suppressed."
          : previous.status === "manual-hold"
            ? "Held: a consultant placed this outreach on manual hold."
            : `Held: this RFI outreach is already ${previous.status}.`;
      receipts.push(holdReceipt(record, reason, { ...base, sender: sender.key }));
      continue;
    }
    seenScopes.add(rfiScopeKey);

    const message = buildMessage(record, recipient, sender, warm);
    receipts.push({
      recordId: record.id,
      crmExternalId: record.crmExternalId ?? record.canonicalOpportunityId ?? record.id,
      project: record.title,
      projectReference: record.projectReference ?? "",
      ...base,
      disposition: "selected",
      reason: warm
        ? "Selected: verified acoustic RFI, verified warm relationship and no prior outreach for this RFI and recipient."
        : "Selected: verified acoustic RFI, external contact available and no prior outreach for this RFI and recipient.",
      sender: sender.key,
      assignedConsultant: record.routedTo ?? "unassigned",
      ...message,
      replyTo: REPLY_TO,
    });
  }

  return {
    designVersion: RFI_OUTREACH_DESIGN_VERSION,
    generatedAt,
    mode: "preview-only",
    deliveryEnabled: false,
    counts: {
      input: records.length,
      selected: receipts.filter((receipt) => receipt.disposition === "selected").length,
      held: receipts.filter((receipt) => receipt.disposition === "held").length,
      duplicates: receipts.filter((receipt) => receipt.disposition === "duplicate").length,
      warm: receipts.filter((receipt) => receipt.disposition === "selected" && receipt.relationshipType === "warm").length,
      newContact: receipts.filter((receipt) => receipt.disposition === "selected" && receipt.relationshipType === "new-contact").length,
    },
    receipts,
  };
}

export function rfiOutreachReceiptCsv(preview: RfiOutreachPreview) {
  const fields: Array<keyof RfiOutreachReceipt> = [
    "disposition", "reason", "rfiScopeKey", "outreachKey", "project", "projectReference", "recipient", "contactName", "company",
    "relationshipType", "sender", "assignedConsultant", "relationshipSummary", "subject",
  ];
  const csv = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return [fields.map(csv).join(","), ...preview.receipts.map((receipt) => fields.map((field) => csv(receipt[field])).join(","))].join("\n");
}

export function rfiOutreachPreviewHtml(preview: RfiOutreachPreview, options: { logoDataUri?: string } = {}) {
  const rows = preview.receipts.map((receipt) => `<tr><td>${html(receipt.disposition)}</td><td>${html(receipt.project)}</td><td>${html(receipt.recipient)}</td><td>${html(receipt.relationshipType)}</td><td>${html(receipt.sender)}</td><td>${html(receipt.reason)}</td></tr>`).join("");
  const previewLogo = options.logoDataUri ?? "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='520' height='140'%3E%3Crect width='100%25' height='100%25' fill='white'/%3E%3Ctext x='20' y='78' font-family='Arial' font-size='48' fill='%23004f75'%3EiAcoustics%3C/text%3E%3C/svg%3E";
  const messages = preview.receipts.filter((receipt) => receipt.disposition === "selected").map((receipt) => {
    const emailBody = String(receipt.bodyHtml ?? "").replaceAll(LOGO_CID, previewLogo);
    return `<section style="margin:28px 0;border:1px solid #ccd7df;padding:18px"><h2>${html(receipt.subject)}</h2><p><strong>To:</strong> ${html(receipt.recipient)}<br><strong>Reply-To:</strong> ${html(receipt.replyTo)}<br><strong>Deduplication key:</strong> ${html(receipt.outreachKey)}</p><details style="margin:12px 0"><summary><strong>Internal relationship summary, review only and never included in the email</strong></summary><p>${html(receipt.relationshipSummary)}</p></details>${emailBody}</section>`;
  }).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>RFI outreach preview</title></head><body style="font-family:Arial,sans-serif;margin:28px;color:#172033"><h1>RFI outreach preview only</h1><p><strong>Locked design:</strong> ${html(preview.designVersion)}<br><strong>No delivery occurred.</strong> Selected: ${preview.counts.selected}. Held: ${preview.counts.held}. Duplicates: ${preview.counts.duplicates}.</p><table style="border-collapse:collapse;width:100%" border="1" cellpadding="7"><thead><tr><th>Status</th><th>Project</th><th>Recipient</th><th>Relationship</th><th>Sender</th><th>Reason</th></tr></thead><tbody>${rows}</tbody></table>${messages}</body></html>`;
}
