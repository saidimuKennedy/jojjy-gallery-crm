import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { requirePermission } from "@/lib/require-permission";
import { listRates, refreshIfStale, refreshRates } from "@/lib/exchange-rates";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method === "GET") {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.id) {
      return res.status(401).json({ message: "Authentication required" });
    }
    // Opening Settings tops up stale or missing rates (never fails the page).
    await refreshIfStale();
    return res.status(200).json({ rates: await listRates() });
  }

  if (req.method === "POST") {
    const auth = await requirePermission(req, res, "settings:write");
    if (!auth) return;
    try {
      const result = await refreshRates(auth.userId);
      return res.status(200).json({ ...result, rates: await listRates() });
    } catch (error) {
      return res.status(502).json({
        message:
          error instanceof Error ? error.message : "Could not refresh rates",
      });
    }
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ message: "Method not allowed" });
}
