import prisma from "@/lib/prisma";
import { DEFAULT_CURRENCY } from "@/lib/currencies";

/** The store-wide currency; falls back safely if the row is missing. */
export async function getStoreCurrency(): Promise<string> {
  const row = await prisma.storeSetting.findUnique({ where: { id: 1 } });
  return row?.currency ?? DEFAULT_CURRENCY;
}
