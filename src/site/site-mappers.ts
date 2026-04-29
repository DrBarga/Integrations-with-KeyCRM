import type { KeycrmCreateOrderPayload } from "../keycrm/keycrm-types.js";
import type { KeycrmUpdateOrderPayload } from "../keycrm/keycrm-types.js";
import type { SiteOrder } from "./site-types.js";

export function mapSiteOrderToKeycrm(order: SiteOrder, sourceId: number): KeycrmCreateOrderPayload {
  return {
    source_id: sourceId,
    source_uuid: order.id,
    ordered_at: toKeycrmDate(order.createdAt),
    buyer_comment: order.comment ?? null,
    buyer: {
      full_name: order.customer.name ?? null,
      email: order.customer.email ?? null,
      phone: order.customer.phone ?? null
    },
    shipping: {
      shipping_service: order.delivery?.service ?? null,
      tracking_code: order.delivery?.trackingCode ?? null,
      shipping_address_city: order.delivery?.city ?? null,
      shipping_address_region: order.delivery?.region ?? null,
      shipping_secondary_line: order.delivery?.address ?? null,
      shipping_receive_point: order.delivery?.receivePoint ?? null,
      recipient_full_name: order.delivery?.recipientName ?? null,
      recipient_phone: order.delivery?.recipientPhone ?? null
    },
    products: order.items.map((item) => ({
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      discount_amount: item.discountAmount,
      picture: item.imageUrl ?? null,
      properties: Object.entries(item.attributes ?? {}).map(([name, value]) => ({ name, value }))
    })),
    payments:
      order.payment?.amount === undefined
        ? undefined
        : [
            {
              payment_method: order.payment.method ?? undefined,
              amount: order.payment.amount,
              status: order.payment.status ?? "not_paid"
            }
          ]
  };
}

export function mapSiteOrderToKeycrmUpdate(
  order: SiteOrder,
  statusMap: Record<string, number>
): KeycrmUpdateOrderPayload {
  const statusId = order.status ? statusMap[order.status] : undefined;

  return removeUndefined({
    buyer_comment: order.comment ?? null,
    manager_comment: buildManagerComment(order),
    status_id: statusId,
    shipping: {
      shipping_service: order.delivery?.service ?? null,
      tracking_code: order.delivery?.trackingCode ?? null,
      shipping_address_city: order.delivery?.city ?? null,
      shipping_address_region: order.delivery?.region ?? null,
      shipping_secondary_line: order.delivery?.address ?? null,
      shipping_receive_point: order.delivery?.receivePoint ?? null,
      recipient_full_name: order.delivery?.recipientName ?? null,
      recipient_phone: order.delivery?.recipientPhone ?? null
    }
  });
}

function toKeycrmDate(value: string): string {
  const date = new Date(value);
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function buildManagerComment(order: SiteOrder): string | null {
  if (!order.payment) {
    return null;
  }

  // KeyCRM order updates do not accept the same payment payload as creation, so keep the payment snapshot visible to managers.
  const parts = [
    order.payment.method ? `Payment method: ${order.payment.method}` : null,
    order.payment.status ? `Payment status: ${order.payment.status}` : null,
    order.payment.amount !== undefined ? `Payment amount: ${order.payment.amount}` : null
  ].filter(Boolean);

  return parts.length > 0 ? parts.join("; ") : null;
}

function removeUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}
