import { Prisma, RefundStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import {
  fetchRefund,
  initializeRefund,
  isPaystackConfigured,
  mapRefundStatus,
  type PaystackRefund,
} from "@/lib/paystack-refunds";

export class RefundError extends Error {
  httpStatus: number;
  constructor(httpStatus: number, message: string) {
    super(message);
    this.name = "RefundError";
    this.httpStatus = httpStatus;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Refund amounts that still count against the order's refundable balance. */
const COMMITTED: RefundStatus[] = [
  "REQUESTED",
  "APPROVED",
  "SUBMITTED",
  "PROCESSING",
  "PROCESSED",
  "NEEDS_ATTENTION",
];

function refundableRemaining(
  orderAmount: number,
  refunds: { amount: number; status: RefundStatus }[]
): number {
  const committed = refunds
    .filter((r) => COMMITTED.includes(r.status))
    .reduce((s, r) => s + r.amount, 0);
  return Math.max(0, round2(orderAmount - committed));
}

export interface RequestRefundInput {
  orderId: string;
  ticketId?: string | null;
  /** Alternative to ticketId: a door code resolved within the order. */
  ticketCode?: string | null;
  amount: number;
  reason: string;
  requesterCrmUserId: string;
}

export async function requestRefund(input: RequestRefundInput) {
  const reason = (input.reason ?? "").trim();
  if (!reason) throw new RefundError(400, "A reason is required.");
  const amount = round2(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RefundError(400, "Refund amount must be greater than zero.");
  }

  return prisma.$transaction(async (tx) => {
    const orderRef = await tx.order.findFirst({
      where: {
        OR: [{ id: input.orderId }, { paystackRef: input.orderId }],
      },
      select: { id: true },
    });
    if (!orderRef) throw new RefundError(404, "Order not found.");
    // Serialize refund requests for this order so two concurrent requests
    // cannot both pass the refundable-balance check.
    await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${orderRef.id} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderRef.id },
      include: { refunds: true },
    });
    if (!order) throw new RefundError(404, "Order not found.");
    if (order.status !== "PAID" || order.paymentProvider !== "PAYSTACK" || !order.paystackRef) {
      throw new RefundError(
        409,
        "Only paid Paystack orders can be refunded."
      );
    }

    let resolvedTicketId: string | null = input.ticketId ?? null;
    if (!resolvedTicketId && input.ticketCode) {
      const ticket = await tx.ticket.findFirst({
        where: { code: input.ticketCode.trim().toUpperCase(), orderId: order.id },
        select: { id: true },
      });
      if (!ticket) {
        throw new RefundError(
          400,
          "That ticket code is not part of this order."
        );
      }
      resolvedTicketId = ticket.id;
    } else if (resolvedTicketId) {
      const ticket = await tx.ticket.findFirst({
        where: { id: resolvedTicketId, orderId: order.id },
      });
      if (!ticket) {
        throw new RefundError(400, "Ticket does not belong to this order.");
      }
    }

    const remaining = refundableRemaining(
      order.amount.toNumber(),
      order.refunds.map((r) => ({
        amount: r.amount.toNumber(),
        status: r.status,
      }))
    );
    if (amount > remaining) {
      throw new RefundError(
        409,
        `Refund exceeds the refundable balance (${order.currency} ${remaining}).`
      );
    }

    const refund = await tx.refund.create({
      data: {
        orderId: order.id,
        ticketId: resolvedTicketId,
        amount,
        currency: order.currency,
        reason,
        requesterCrmUserId: input.requesterCrmUserId,
        paystackTransactionRef: order.paystackRef,
      },
    });
    await tx.refundEvent.create({
      data: {
        refundId: refund.id,
        type: "REQUESTED",
        status: "REQUESTED",
        actorCrmUserId: input.requesterCrmUserId,
        message: reason,
      },
    });
    await recordAudit(tx, {
      actorCrmUserId: input.requesterCrmUserId,
      action: "refund.request",
      targetType: "refund",
      targetId: refund.id,
      after: { orderId: order.id, amount, ticketId: resolvedTicketId },
      reason,
    });
    return refund;
  });
}

/**
 * Approve a refund request. Self-approval is blocked here (server-side), then
 * the refund is submitted to Paystack using the server-stored original
 * transaction reference — never a client-supplied one.
 */
export async function approveRefund(input: {
  refundId: string;
  approverCrmUserId: string;
}) {
  if (!isPaystackConfigured()) {
    throw new RefundError(
      503,
      "PAYSTACK_SECRET_KEY is not configured on the CRM server; the refund cannot be submitted."
    );
  }

  const approved = await prisma.$transaction(async (tx) => {
    // Lock the refund row before validating so concurrent approvers cannot
    // both approve and submit the same request.
    await tx.$queryRaw`SELECT id FROM "refunds" WHERE id = ${input.refundId} FOR UPDATE`;
    const refund = await tx.refund.findUnique({
      where: { id: input.refundId },
    });
    if (!refund) throw new RefundError(404, "Refund not found.");
    if (refund.status !== "REQUESTED") {
      throw new RefundError(409, `Refund is ${refund.status}, not REQUESTED.`);
    }
    if (refund.requesterCrmUserId === input.approverCrmUserId) {
      throw new RefundError(403, "You cannot approve your own refund request.");
    }

    const updated = await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: "APPROVED",
        approverCrmUserId: input.approverCrmUserId,
        approvedAt: new Date(),
      },
    });
    await tx.refundEvent.create({
      data: {
        refundId: refund.id,
        type: "APPROVED",
        status: "APPROVED",
        actorCrmUserId: input.approverCrmUserId,
      },
    });
    await recordAudit(tx, {
      actorCrmUserId: input.approverCrmUserId,
      action: "refund.approve",
      targetType: "refund",
      targetId: refund.id,
      before: { status: "REQUESTED" },
      after: { status: "APPROVED" },
    });
    return updated;
  });

  return submitRefund(approved.id, input.approverCrmUserId);
}

export async function rejectRefund(input: {
  refundId: string;
  approverCrmUserId: string;
  reason: string;
}) {
  const reason = (input.reason ?? "").trim();
  if (!reason) throw new RefundError(400, "A rejection reason is required.");
  return prisma.$transaction(async (tx) => {
    // Lock the refund row so a concurrent approve/reject cannot overwrite the
    // other decision.
    await tx.$queryRaw`SELECT id FROM "refunds" WHERE id = ${input.refundId} FOR UPDATE`;
    const refund = await tx.refund.findUnique({
      where: { id: input.refundId },
    });
    if (!refund) throw new RefundError(404, "Refund not found.");
    if (refund.status !== "REQUESTED") {
      throw new RefundError(409, `Refund is ${refund.status}, not REQUESTED.`);
    }
    const updated = await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: "REJECTED",
        approverCrmUserId: input.approverCrmUserId,
        failureReason: reason,
      },
    });
    await tx.refundEvent.create({
      data: {
        refundId: refund.id,
        type: "REJECTED",
        status: "REJECTED",
        actorCrmUserId: input.approverCrmUserId,
        message: reason,
      },
    });
    await recordAudit(tx, {
      actorCrmUserId: input.approverCrmUserId,
      action: "refund.reject",
      targetType: "refund",
      targetId: refund.id,
      reason,
    });
    return updated;
  });
}

type RefundWithOrder = Prisma.RefundGetPayload<{ include: { order: true } }>;

/**
 * Resolve what to send to Paystack. Throws before any state change so a
 * pre-flight failure leaves the refund APPROVED and retryable.
 */
function planProviderRefund(refund: RefundWithOrder) {
  const transactionRef = refund.paystackTransactionRef ?? refund.order.paystackRef;
  if (!transactionRef) {
    throw new RefundError(
      409,
      "The original Paystack transaction reference is unavailable."
    );
  }

  const orderTotal = refund.order.amount.toNumber();
  const refundAmount = refund.amount.toNumber();
  const isFull = refundAmount >= round2(orderTotal);
  const orderCurrency = refund.order.currency.toUpperCase();
  const chargeCurrency = (
    refund.order.paystackChargeCurrency ?? refund.order.currency
  ).toUpperCase();
  const chargeTotal = refund.order.paystackChargeAmount
    ? refund.order.paystackChargeAmount.toNumber()
    : orderTotal;

  // The CRM stores the refund in order currency (the store currency for
  // tickets/merch, KES for music); Paystack refunds in the transaction
  // currency (KES for this account). Convert partial refunds using the actual
  // charged amount so we never send catalogue cents against a KES
  // transaction. Full refunds omit the amount.
  let providerAmount: number | undefined;
  if (!isFull) {
    if (orderCurrency === chargeCurrency) {
      providerAmount = refundAmount;
    } else {
      if (!refund.order.paystackChargeAmount || orderTotal <= 0) {
        throw new RefundError(
          409,
          "The original charge amount is unavailable; cannot compute a partial refund in the provider currency."
        );
      }
      providerAmount = round2((refundAmount / orderTotal) * chargeTotal);
    }
  }
  return { transactionRef, isFull, providerAmount };
}

/** Submit an APPROVED refund to Paystack and store the provider response. */
export async function submitRefund(refundId: string, actorCrmUserId: string) {
  // Claim APPROVED -> SUBMITTED under a row lock before touching Paystack.
  // Pre-flight validation runs inside the transaction so a failure rolls the
  // claim back instead of stranding the refund in SUBMITTED.
  const { refund, transactionRef, isFull, providerAmount } =
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "refunds" WHERE id = ${refundId} FOR UPDATE`;
      const row = await tx.refund.findUnique({
        where: { id: refundId },
        include: { order: true },
      });
      if (!row) throw new RefundError(404, "Refund not found.");
      if (row.status !== "APPROVED") {
        throw new RefundError(409, `Refund is ${row.status}, not APPROVED.`);
      }
      const plan = planProviderRefund(row);
      await tx.refund.update({
        where: { id: refundId },
        data: { status: "SUBMITTED", submittedAt: row.submittedAt ?? new Date() },
      });
      return { refund: row, ...plan };
    });

  let provider: PaystackRefund;
  try {
    provider = await initializeRefund({
      transaction: transactionRef,
      amount: isFull ? undefined : providerAmount,
      merchantNote: `refund:${refund.id}`,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Refund submission failed";
    await prisma.$transaction(async (tx) => {
      await tx.refund.update({
        where: { id: refund.id },
        data: { status: "NEEDS_ATTENTION", failureReason: message },
      });
      await tx.refundEvent.create({
        data: {
          refundId: refund.id,
          type: "NEEDS_ATTENTION",
          status: "NEEDS_ATTENTION",
          actorCrmUserId,
          message,
        },
      });
      await recordAudit(tx, {
        actorCrmUserId,
        action: "refund.submit_failed",
        targetType: "refund",
        targetId: refund.id,
        reason: message,
      });
    });
    throw new RefundError(502, message);
  }

  await applyProviderRefund(refund.id, provider, actorCrmUserId, true);
  return prisma.refund.findUnique({ where: { id: refund.id } });
}

/** Re-poll Paystack for the latest refund state and reconcile it. */
export async function reconcileRefund(refundId: string, actorCrmUserId?: string) {
  const refund = await prisma.refund.findUnique({ where: { id: refundId } });
  if (!refund) throw new RefundError(404, "Refund not found.");
  if (!refund.paystackRefundId) {
    throw new RefundError(
      409,
      "This refund has no Paystack refund id yet — it has not been submitted."
    );
  }
  const provider = await fetchRefund(refund.paystackRefundId);
  await applyProviderRefund(refund.id, provider, actorCrmUserId ?? null, false);
  return prisma.refund.findUnique({ where: { id: refund.id } });
}

/**
 * Persist a provider refund response, append an immutable event, and invalidate
 * tickets only once the provider confirms the refund (PROCESSED). Intermediate
 * (SUBMITTED/PROCESSING) states leave tickets valid and visible as pending.
 */
async function applyProviderRefund(
  refundId: string,
  provider: PaystackRefund,
  actorCrmUserId: string | null,
  isFirstSubmission: boolean
) {
  const mapped = mapRefundStatus(provider.status);

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "refunds" WHERE id = ${refundId} FOR UPDATE`;
    const refund = await tx.refund.findUnique({
      where: { id: refundId },
      include: { order: { include: { items: true } } },
    });
    if (!refund) throw new RefundError(404, "Refund not found.");
    await tx.$queryRaw`SELECT id FROM "orders" WHERE id = ${refund.orderId} FOR UPDATE`;

    const orderTotal = refund.order.amount.toNumber();
    const refundAmount = refund.amount.toNumber();
    const isFull = refundAmount >= round2(orderTotal);
    const chargeCurrency = (
      refund.order.paystackChargeCurrency ?? refund.order.currency
    ).toUpperCase();
    const chargeTotal = refund.order.paystackChargeAmount
      ? refund.order.paystackChargeAmount.toNumber()
      : orderTotal;
    const expectedMajor = isFull
      ? chargeTotal
      : orderTotal > 0
        ? (refundAmount / orderTotal) * chargeTotal
        : 0;
    const expectedMinor = Math.round(expectedMajor * 100);
    const currencyMatches =
      (provider.currency || "").toUpperCase() === chargeCurrency;
    const amountMatches =
      typeof provider.amount === "number" && provider.amount === expectedMinor;

    if (!currencyMatches || !amountMatches) {
      const message = `Provider refund mismatch: expected ${chargeCurrency} ${(
        expectedMinor / 100
      ).toFixed(2)}, got ${provider.currency || "?"} ${(
        (provider.amount ?? 0) / 100
      ).toFixed(2)}`;
      await tx.refund.update({
        where: { id: refund.id },
        data: {
          status: "NEEDS_ATTENTION",
          paystackRefundId: String(provider.id),
          providerStatus: provider.status,
          submittedAt: refund.submittedAt ?? new Date(),
          failureReason: message,
        },
      });
      await tx.refundEvent.create({
        data: {
          refundId: refund.id,
          type: "NEEDS_ATTENTION",
          status: "NEEDS_ATTENTION",
          providerStatus: provider.status,
          actorCrmUserId,
          message,
          data: provider as unknown as Prisma.InputJsonValue,
        },
      });
      await recordAudit(tx, {
        actorCrmUserId,
        action: "refund.provider_mismatch",
        targetType: "refund",
        targetId: refund.id,
        reason: message,
      });
      return;
    }

    const now = new Date();
    await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: mapped,
        paystackRefundId: String(provider.id),
        providerStatus: provider.status,
        submittedAt: refund.submittedAt ?? now,
        settledAt: mapped === "PROCESSED" ? now : refund.settledAt,
        failureReason:
          mapped === "FAILED" ? provider.status : refund.failureReason,
      },
    });
    await tx.refundEvent.create({
      data: {
        refundId: refund.id,
        type: isFirstSubmission ? "SUBMITTED" : "PROVIDER_UPDATE",
        status: mapped,
        providerStatus: provider.status,
        actorCrmUserId,
        data: provider as unknown as Prisma.InputJsonValue,
      },
    });

    if (mapped === "PROCESSED") {
      const allRefunds = await tx.refund.findMany({
        where: { orderId: refund.orderId },
      });
      const processed = allRefunds
        .filter((r) => r.status === "PROCESSED")
        .reduce((s, r) => s + r.amount.toNumber(), 0);
      const orderTotal = refund.order.amount.toNumber();
      const fully = processed >= round2(orderTotal);

      // A partial order refund does NOT void tickets. A ticket-scoped refund
      // voids only that ticket, and only once its own price is fully refunded.
      if (fully) {
        await invalidateRefundedTickets(tx, refund.orderId, null);
        await revokeRefundedMusicAccess(tx, refund.orderId);
      } else if (refund.ticketId) {
        const ticket = await tx.ticket.findUnique({
          where: { id: refund.ticketId },
          select: { ticketTypeId: true },
        });
        if (ticket) {
          const item = await tx.orderItem.findFirst({
            where: {
              orderId: refund.orderId,
              ticketTypeId: ticket.ticketTypeId,
            },
            select: { unitPrice: true },
          });
          const ticketPrice = item?.unitPrice.toNumber() ?? 0;
          const ticketRefunded = allRefunds
            .filter(
              (r) =>
                r.ticketId === refund.ticketId && r.status === "PROCESSED"
            )
            .reduce((s, r) => s + r.amount.toNumber(), 0);
          if (ticketPrice > 0 && ticketRefunded >= round2(ticketPrice)) {
            await invalidateRefundedTickets(
              tx,
              refund.orderId,
              refund.ticketId
            );
          }
        }
      }
      // A fully refunded, not-yet-fulfilled physical order returns merch to
      // stock. Fulfilled orders and original artworks stay manual decisions.
      const alreadyRefunded =
        refund.order.paymentStatus === "REFUNDED" ||
        refund.order.status === "REFUNDED";
      if (fully && !alreadyRefunded && !refund.order.fulfilledAt) {
        for (const item of refund.order.items) {
          if (item.itemType === "PRODUCT" && item.productVariantId) {
            await tx.productVariant.update({
              where: { id: item.productVariantId },
              data: { stock: { increment: item.quantity } },
            });
          }
        }
      }
      await tx.order.update({
        where: { id: refund.orderId },
        data: {
          paymentStatus: fully ? "REFUNDED" : "PARTIALLY_REFUNDED",
          ...(fully ? { status: "REFUNDED" as const } : {}),
        },
      });
    }

    await recordAudit(tx, {
      actorCrmUserId,
      action: `refund.provider_${mapped.toLowerCase()}`,
      targetType: "refund",
      targetId: refund.id,
      after: {
        providerStatus: provider.status,
        paystackRefundId: String(provider.id),
      },
    });
  });
}

/** Void QR codes for refunded tickets and return unused seats to capacity. */
async function invalidateRefundedTickets(
  tx: Prisma.TransactionClient,
  orderId: string,
  ticketId: string | null
) {
  const tickets = await tx.ticket.findMany({
    where: ticketId
      ? { id: ticketId, status: { not: "REFUNDED" } }
      : { orderId, status: { not: "REFUNDED" } },
    select: { id: true, ticketTypeId: true, checkedInAt: true },
  });
  if (tickets.length === 0) return;

  // Codes are voided permanently; a refunded code is never reissued.
  await tx.ticket.updateMany({
    where: { id: { in: tickets.map((t) => t.id) } },
    data: { status: "REFUNDED" },
  });

  // Return capacity only for tickets that were never admitted. A checked-in
  // ticket has already consumed the seat; refunding it must not put the same
  // seat back on sale.
  const returnByType = new Map<number, number>();
  for (const ticket of tickets) {
    if (ticket.checkedInAt) continue;
    returnByType.set(
      ticket.ticketTypeId,
      (returnByType.get(ticket.ticketTypeId) ?? 0) + 1
    );
  }
  for (const [ticketTypeId, count] of returnByType) {
    const updated = await tx.ticketType.update({
      where: { id: ticketTypeId },
      data: { quantitySold: { decrement: count } },
    });
    if (updated.quantitySold < 0) {
      throw new RefundError(
        409,
        "Ticket capacity is inconsistent; refund needs operator review."
      );
    }
  }
}

/**
 * Reconcile permanent music access when an order is fully refunded.
 *
 * A `ReleaseUnlock` with source ORDER is the durable proof of a paid release
 * purchase. When that purchase is fully refunded the unlock must stop granting
 * access, otherwise the customer keeps "Yours" access to music they no longer
 * paid for.
 *
 * Safety rules (see the Collection Concept Audit):
 * - Only ORDER-sourced unlocks are eligible; CRM_MANUAL grants are never
 *   touched by a refund.
 * - A `ReleaseUnlock` only grants access while its recorded `orderItemId`
 *   still belongs to a paid order. Unlocks whose authority order item is
 *   absent (e.g. legacy rows) or belongs to a different order are preserved.
 * - Idempotent: re-running after the row is gone is a no-op.
 *
 * NOTE: refunded Studio Pass memberships are intentionally NOT reconciled here.
 * `grantOrExtendMembership` collapses stacked passes onto one row and overwrites
 * `orderId` with the latest order, so refunding by `orderId` could revoke
 * access the member legitimately still holds from a different pass. That defect
 * is reported separately rather than "fixed" with unsafe assumptions.
 */
async function revokeRefundedMusicAccess(
  tx: Prisma.TransactionClient,
  orderId: string
) {
  const releaseItems = await tx.orderItem.findMany({
    where: { orderId, itemType: "RELEASE" },
    select: { id: true, releaseId: true },
  });
  const releaseIds = releaseItems
    .map((i) => i.releaseId)
    .filter((id): id is number => id != null);
  if (releaseIds.length === 0) return;

  const unlocks = await tx.releaseUnlock.findMany({
    where: { releaseId: { in: releaseIds }, source: "ORDER" },
    select: { id: true, orderItemId: true },
  });

  const itemIds = new Set(releaseItems.map((i) => i.id));
  const revokeIds = unlocks
    .filter((u) => u.orderItemId != null && itemIds.has(u.orderItemId))
    .map((u) => u.id);
  if (revokeIds.length === 0) return;

  // Only ORDER-sourced unlocks whose authority line is this order are removed.
  // CRM_MANUAL grants and unlocks owned by a different order are never in this
  // set, so independent legitimate access is preserved by construction.
  await tx.releaseUnlock.deleteMany({ where: { id: { in: revokeIds } } });
}

export async function listRefunds(filters: {
  status?: string;
  page?: number;
  limit?: number;
}) {
  const page = filters.page && filters.page > 0 ? filters.page : 1;
  const limit =
    filters.limit && filters.limit > 0 && filters.limit <= 200
      ? filters.limit
      : 25;
  const where: Prisma.RefundWhereInput = {};
  if (filters.status) {
    where.status = filters.status as RefundStatus;
  }
  const [rows, total] = await Promise.all([
    prisma.refund.findMany({
      where,
      orderBy: { requestedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        order: {
          select: {
            id: true,
            amount: true,
            currency: true,
            guestName: true,
            guestEmail: true,
            paystackRef: true,
            user: { select: { email: true, username: true } },
          },
        },
        requester: { select: { id: true, name: true, email: true } },
        approver: { select: { id: true, name: true, email: true } },
        ticket: { select: { id: true, code: true } },
      },
    }),
    prisma.refund.count({ where }),
  ]);
  return { rows, total, page, limit };
}
