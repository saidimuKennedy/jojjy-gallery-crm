import type { NextApiRequest, NextApiResponse } from "next";
import { timingSafeEqual } from "crypto";
import { refreshRates } from "@/lib/exchange-rates";

/**
 * Called by a scheduler (cron, uptime service) once a day:
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://<crm>/api/cron/refresh-rates
 * Disabled until CRON_SECRET is set.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return res.status(503).json({ message: "CRON_SECRET is not configured" });
  }
  const given = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  try {
    return res.status(200).json(await refreshRates(null));
  } catch (error) {
    return res.status(502).json({
      message: error instanceof Error ? error.message : "Refresh failed",
    });
  }
}
