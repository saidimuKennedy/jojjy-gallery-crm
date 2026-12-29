import type { NextApiRequest, NextApiResponse } from "next";
import { requirePermission } from "@/lib/require-permission";
import { checkCurrencyReadiness } from "@/lib/currency-readiness";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ message: "Method not allowed" });
  }
  if (!(await requirePermission(req, res, "settings:write"))) return;
  const currency = typeof req.query.currency === "string" ? req.query.currency : "";
  return res.status(200).json(await checkCurrencyReadiness(currency));
}
