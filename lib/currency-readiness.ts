import prisma from "@/lib/prisma";
import {
  STALE_BLOCK_HOURS,
  STALE_WARN_HOURS,
  ageHours,
  listRates,
} from "@/lib/exchange-rates";
import { PAYMENT_CURRENCY, isCurrencyCode } from "@/lib/currencies";

export type CheckLevel = "pass" | "info" | "warn" | "block";

export interface ReadinessCheck {
  id: string;
  level: CheckLevel;
  message: string;
  detail?: Record<string, number>;
}

export interface Readiness {
  currency: string;
  ready: boolean;
  /** True when only warnings remain; saving needs an explicit confirm. */
  needsConfirm: boolean;
  kesPerUnit: number | null;
  checks: ReadinessCheck[];
}

/** Can the gallery take payments in `currency`? Run by the UI and again on save. */
export async function checkCurrencyReadiness(
  rawCurrency: string
): Promise<Readiness> {
  const currency = rawCurrency.trim().toUpperCase();
  const checks: ReadinessCheck[] = [];

  if (!isCurrencyCode(currency)) {
    return {
      currency,
      ready: false,
      needsConfirm: false,
      kesPerUnit: null,
      checks: [
        {
          id: "supported",
          level: "block",
          message: "Only KES, USD and EUR are supported.",
        },
      ],
    };
  }

  let kesPerUnit: number | null = null;
  if (currency === PAYMENT_CURRENCY) {
    kesPerUnit = 1;
    checks.push({
      id: "rate-present",
      level: "pass",
      message: "KES is the payment currency; no conversion is needed.",
    });
  } else {
    const rate = (await listRates()).find((r) => r.currency === currency);
    if (!rate) {
      checks.push({
        id: "rate-present",
        level: "block",
        message: `No rate to KES for ${currency}. Refresh rates first.`,
      });
    } else {
      kesPerUnit = rate.kesPerUnit;
      checks.push({
        id: "rate-present",
        level: "pass",
        message: `1 ${currency} = ${rate.kesPerUnit} KES.`,
      });
      const age = ageHours(rate.fetchedAt);
      if (age > STALE_BLOCK_HOURS) {
        checks.push({
          id: "rate-fresh",
          level: "block",
          message: `The ${currency} rate is ${Math.floor(age / 24)} days old. Refresh rates first.`,
        });
      } else if (age > STALE_WARN_HOURS) {
        checks.push({
          id: "rate-fresh",
          level: "warn",
          message: `The ${currency} rate is ${Math.floor(age)} hours old.`,
        });
      } else {
        checks.push({
          id: "rate-fresh",
          level: "pass",
          message: "Rate is up to date.",
        });
      }
    }
  }

  const [tickets, variants, music] = await Promise.all([
    prisma.ticketType.count({ where: { archivedAt: null } }),
    prisma.productVariant.count(),
    prisma.accessPolicy.count({ where: { price: { not: null } } }),
  ]);
  const total = tickets + variants + music;
  checks.push({
    id: "prices-affected",
    level: "info",
    message: `${total} prices will be read as ${currency}. Numbers are not converted.`,
    detail: { tickets, products: variants, music },
  });

  const blocked = checks.some((c) => c.level === "block");
  return {
    currency,
    ready: !blocked,
    needsConfirm: !blocked && checks.some((c) => c.level === "warn"),
    kesPerUnit,
    checks,
  };
}
