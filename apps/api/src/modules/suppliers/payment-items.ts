import type { InventoryItem, OrderItem, Prisma } from "@prisma/client";
import { AppError } from "../../utils/httpError";
import { CART_LIMIT } from "../orders/cart-state";

export function validInvoiceLine(item: OrderItem, supplier: boolean) {
  return (
    item.quantity >= 1 &&
    item.quantity <= (supplier ? 1 : CART_LIMIT) &&
    item.lineTotal.gt(0) &&
    item.unitPrice.eq(item.lineTotal.div(item.quantity).toDecimalPlaces(0))
  );
}

export function matchesReservation(
  item: OrderItem & { fulfilledItems: Pick<InventoryItem, "status" | "planId" | "productId">[] },
) {
  return (
    item.fulfilledItems.length === item.quantity &&
    item.fulfilledItems.every(
      (unit) =>
        unit.status === "RESERVED" &&
        unit.planId === item.planId &&
        unit.productId === item.productId,
    )
  );
}

export async function sellReservedUnits(tx: Prisma.TransactionClient, ids: string[]) {
  const sold = await tx.inventoryItem.updateMany({
    where: { id: { in: ids }, status: "RESERVED" },
    data: { status: "SOLD", soldAt: new Date() },
  });
  if (sold.count !== ids.length)
    throw new AppError(409, "STOCK_CHANGED", "Reserved inventory changed during approval");
}
