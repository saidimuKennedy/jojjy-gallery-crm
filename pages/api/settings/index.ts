import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/require-permission";
import { recordAudit } from "@/lib/audit";
import { DEFAULT_CURRENCY, isCurrencyCode } from "@/lib/currencies";
import { checkCurrencyReadiness } from "@/lib/currency-readiness";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method === "GET") {
    // Any signed-in staff member needs the currency to render forms.
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.id) {
      return res.status(401).json({ message: "Authentication required" });
    }
    const row = await prisma.storeSetting.findUnique({ where: { id: 1 } });
    return res.status(200).json({
      currency: row?.currency ?? DEFAULT_CURRENCY,
      updatedAt: row?.updatedAt ?? null,
    });
  }

  if (req.method === "PUT") {
    const auth = await requirePermission(req, res, "settings:write");
    if (!auth) return;
    const currency =
      typeof req.body?.currency === "string"
        ? req.body.currency.trim().toUpperCase()
        : "";
    if (!isCurrencyCode(currency)) {
      return res.status(400).json({ message: "Choose a valid currency code." });
    }
    const readiness = await checkCurrencyReadiness(currency);
    if (!readiness.ready || (readiness.needsConfirm && req.body?.confirm !== true)) {
      return res.status(409).json({
        code: readiness.ready ? "CONFIRM_REQUIRED" : "CURRENCY_NOT_READY",
        message: readiness.ready
          ? "Review the warnings and confirm to save."
          : "This currency is not ready for payments.",
        checks: readiness.checks,
      });
    }
    try {
      const saved = await prisma.$transaction(async (tx) => {
        const before = await tx.storeSetting.findUnique({ where: { id: 1 } });
        const row = await tx.storeSetting.upsert({
          where: { id: 1 },
          create: { id: 1, currency, updatedByCrmUserId: auth.userId },
          update: { currency, updatedByCrmUserId: auth.userId },
        });
        await recordAudit(tx, {
          actorCrmUserId: auth.userId,
          action: "settings.currency_changed",
          targetType: "store_setting",
          targetId: "1",
          before: { currency: before?.currency ?? DEFAULT_CURRENCY },
          after: { currency: row.currency },
        });
        return row;
      });
      return res
        .status(200)
        .json({ currency: saved.currency, updatedAt: saved.updatedAt });
    } catch (error) {
      console.error("Error saving settings:", error);
      return res.status(500).json({ message: "Failed to save settings" });
    }
  }

  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ message: "Method not allowed" });
}
