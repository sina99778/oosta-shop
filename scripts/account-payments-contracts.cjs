/* eslint-disable @typescript-eslint/no-require-imports */
// Contracts between the customer invoice / wallet top-up APIs and the account pages:
// every error the customer paths can raise has a message, every status has a label,
// and the pages reach the endpoints that expose the customer's own invoices and top-ups.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function functionBody(source, name) {
  const start = source.indexOf(`export async function ${name}(`);
  assert(start >= 0, `${name} not found`);
  const next = source.indexOf("\nexport ", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}
const thrownCodes = (text) =>
  [...text.matchAll(/AppError\(\s*\d+,\s*"([A-Z_]+)"/g)].map((match) => match[1]);
function enumValues(schema, name) {
  const block = schema.match(new RegExp(`enum ${name} \\{([^}]*)\\}`));
  assert(block, `enum ${name} not found`);
  return block[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[A-Z_]+$/.test(line));
}

// 1. Every code a customer invoice payment or wallet top-up can throw maps to a message,
//    so the pages never fall back to a bare "payment failed".
const messagesSource = read("apps/web/lib/api-error-message.ts");
const mapped = new Set([...messagesSource.matchAll(/^ {2}([A-Z_]+):/gm)].map((match) => match[1]));
const invoices = read("apps/api/src/modules/invoices/invoices.service.ts");
const reseller = read("apps/api/src/modules/reseller/reseller.service.ts");
const customerCodes = new Set([
  ...thrownCodes(functionBody(invoices, "startInvoicePayment")),
  ...thrownCodes(functionBody(invoices, "uploadInvoiceReceipt")),
  ...thrownCodes(functionBody(reseller, "startWalletTopup")),
  ...thrownCodes(functionBody(reseller, "uploadTopupReceipt")),
  // Raised by the gateway clients both paths call.
  "PAYMENT_GATEWAY_ERROR",
  "PAYMENT_INIT_FAILED",
  "INVALID_CELL_NUMBER",
]);
const unmapped = [...customerCodes].filter((code) => !mapped.has(code));
assert.deepEqual(unmapped, [], `customer payment codes without a message: ${unmapped.join(", ")}`);

// 2. Status labels cover every database status.
const schema = read("apps/api/prisma/schema.prisma");
const invoicePage = read("apps/web/components/custom-invoice-pay.tsx");
const invoiceLabels = read("apps/web/lib/invoice-status.ts");
for (const status of enumValues(schema, "CustomInvoiceStatus")) {
  assert(invoiceLabels.includes(`case "${status}":`), `invoice status ${status} has no label`);
}
const resellerPage = read("apps/web/components/reseller-dashboard.tsx");
const topupLabels = resellerPage.slice(
  resellerPage.indexOf("function topupStatus"),
  resellerPage.indexOf("function acceptsReceipt"),
);
for (const status of enumValues(schema, "WalletTopupStatus")) {
  assert(topupLabels.includes(`case "${status}":`), `top-up status ${status} has no label`);
}

// 3. The resume-receipt button follows the same rule the API enforces.
const uploadRule = functionBody(reseller, "uploadTopupReceipt");
assert.match(uploadRule, /paymentProvider !== "CARD_TO_CARD"/);
assert.match(uploadRule, /\["PENDING", "REJECTED"\]\.includes\(topup\.status\)/);
const acceptsReceipt = resellerPage.slice(
  resellerPage.indexOf("function acceptsReceipt"),
  resellerPage.indexOf("export function ResellerDashboard"),
);
assert.match(acceptsReceipt, /paymentProvider === "CARD_TO_CARD"/);
assert.match(acceptsReceipt, /status === "PENDING" \|\| topup\.status === "REJECTED"/);
assert.match(resellerPage, /data\.topups\.map\(/, "the reseller page must list top-up requests");
assert.match(resellerPage, /setPendingCardTopup\(\{ topupId: topup\.id, card \}\)/);

// 4. The dashboard lists the customer's own invoices from the endpoint built for it.
assert.match(read("apps/web/components/dashboard-invoices.tsx"), /"\/invoices\/my"/);
assert.match(read("apps/web/components/dashboard-orders.tsx"), /<DashboardInvoices locale=\{locale\} \/>/);
assert.match(
  functionBody(invoices, "listUserInvoices"),
  /status: "PENDING", expiresAt: \{ lte: new Date\(\) \}/,
  "the invoice list must expire stale invoices like the single-invoice view",
);

// 5. A conflict while paying shows the invoice's real state instead of stale pay buttons.
assert.equal(
  (invoicePage.match(/err instanceof ApiError && err\.status === 409\) refetch\(\)/g) ?? []).length,
  2,
);

console.log(
  "PASS: customer invoice and top-up errors have messages, statuses have labels, top-up receipts resume and invoices are listed",
);
