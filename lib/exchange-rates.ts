import prisma from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";

/** Currencies that need a KES rate. KES itself is always 1. */
export const RATE_CURRENCIES = ["USD", "EUR"] as const;

export const SOURCE_NAME = "currency-api";

// Provider: fawazahmed0/exchange-api. Primary host, then its documented CDN mirror.
const ENDPOINTS = [
  "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json",
];

/** A refresh that would move a stored rate by more than this is rejected. */
export const MAX_JUMP = 0.2;
/** Rate age after which the readiness check warns / blocks. */
export const STALE_WARN_HOURS = 48;
export const STALE_BLOCK_HOURS = 24 * 7;
/** Settings page refreshes on load when rates are older than this. */
export const REFRESH_AFTER_HOURS = 20;

export interface LiveRates {
  USD: number;
  EUR: number;
}

function plausible(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1_000_000;
}

/** Fetch live rates and return KES per 1 USD and per 1 EUR. */
export async function fetchLiveRates(): Promise<LiveRates> {
  let lastError = "no endpoint tried";
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        lastError = `${url} answered ${res.status}`;
        continue;
      }
      const json = (await res.json()) as { usd?: Record<string, number> };
      const kesPerUsd = json.usd?.kes;
      const eurPerUsd = json.usd?.eur;
      if (!plausible(kesPerUsd) || !plausible(eurPerUsd)) {
        lastError = `${url} returned unusable KES/EUR values`;
        continue;
      }
      return {
        USD: round4(kesPerUsd),
        EUR: round4(kesPerUsd / eurPerUsd),
      };
    } catch (err) {
      lastError = `${url}: ${err instanceof Error ? err.message : "failed"}`;
    }
  }
  throw new Error(`Could not fetch live exchange rates (${lastError})`);
}

function round4(n: number) {
  return Math.round(n * 10_000) / 10_000;
}

export interface StoredRate {
  currency: string;
  kesPerUnit: number;
  source: string;
  fetchedAt: Date;
}

export async function listRates(): Promise<StoredRate[]> {
  const rows = await prisma.exchangeRate.findMany({
    orderBy: { currency: "asc" },
  });
  return rows.map((r) => ({
    currency: r.currency,
    kesPerUnit: r.kesPerUnit.toNumber(),
    source: r.source,
    fetchedAt: r.fetchedAt,
  }));
}

export function ageHours(date: Date, now = new Date()): number {
  return (now.getTime() - date.getTime()) / 3_600_000;
}

export interface RefreshResult {
  updated: { currency: string; from: number | null; to: number }[];
  rejected: { currency: string; from: number; to: number; reason: string }[];
}

/**
 * Fetch live rates and store them. A value that jumps more than MAX_JUMP from
 * the stored rate is rejected and the old rate kept, so a bad provider reply
 * cannot silently reprice the store.
 */
export async function refreshRates(
  actorCrmUserId: string | null
): Promise<RefreshResult> {
  const live = await fetchLiveRates();
  const existing = new Map((await listRates()).map((r) => [r.currency, r]));
  const result: RefreshResult = { updated: [], rejected: [] };

  for (const currency of RATE_CURRENCIES) {
    const next = live[currency];
    const prev = existing.get(currency)?.kesPerUnit ?? null;
    if (prev !== null && Math.abs(next - prev) / prev > MAX_JUMP) {
      result.rejected.push({
        currency,
        from: prev,
        to: next,
        reason: `Moved more than ${MAX_JUMP * 100}% from the stored rate`,
      });
      continue;
    }
    await prisma.$transaction(async (tx) => {
      await tx.exchangeRate.upsert({
        where: { currency },
        create: {
          currency,
          kesPerUnit: next,
          source: SOURCE_NAME,
          fetchedAt: new Date(),
          updatedByCrmUserId: actorCrmUserId,
        },
        update: {
          kesPerUnit: next,
          source: SOURCE_NAME,
          fetchedAt: new Date(),
          updatedByCrmUserId: actorCrmUserId,
        },
      });
      await recordAudit(tx, {
        actorCrmUserId,
        action: "settings.exchange_rate_refreshed",
        targetType: "exchange_rate",
        targetId: currency,
        before: prev === null ? null : { kesPerUnit: prev },
        after: { kesPerUnit: next, source: SOURCE_NAME },
      });
    });
    result.updated.push({ currency, from: prev, to: next });
  }
  return result;
}

/** Refresh when nothing is stored or the newest rate is older than REFRESH_AFTER_HOURS. Never throws. */
export async function refreshIfStale(): Promise<void> {
  try {
    const rates = await listRates();
    const missing = RATE_CURRENCIES.some(
      (c) => !rates.find((r) => r.currency === c)
    );
    const stale = rates.some((r) => ageHours(r.fetchedAt) > REFRESH_AFTER_HOURS);
    if (missing || stale) await refreshRates(null);
  } catch (err) {
    console.error("Exchange rate refresh failed:", err);
  }
}
