// Customer-facing label and badge tone for each custom invoice status.
import type { CustomInvoiceDetail } from "./types";

export function invoiceStatusMeta(status: CustomInvoiceDetail["status"], fa: boolean) {
  switch (status) {
    case "PENDING":
      return { label: fa ? "در انتظار پرداخت" : "Awaiting payment", tone: "primary" as const };
    case "PENDING_REVIEW":
      return { label: fa ? "در انتظار بررسی رسید" : "Receipt under review", tone: "muted" as const };
    case "PAID":
      return { label: fa ? "پرداخت شده — در حال انجام پرداخت ارزی" : "Paid — Processing FX", tone: "success" as const };
    case "COMPLETED":
      return { label: fa ? "تکمیل شده" : "Completed", tone: "success" as const };
    case "CANCELLED":
      return { label: fa ? "لغو شده" : "Cancelled", tone: "danger" as const };
    case "EXPIRED":
      return { label: fa ? "منقضی شده" : "Expired", tone: "danger" as const };
  }
}
