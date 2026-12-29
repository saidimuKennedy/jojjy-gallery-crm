-- Live KES-per-unit rates, written by the CRM refresh and read by both apps.
CREATE TABLE "exchange_rates" (
    "currency" TEXT NOT NULL,
    "kesPerUnit" DECIMAL(14,4) NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByCrmUserId" TEXT,
    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("currency"),
    CONSTRAINT "exchange_rates_positive" CHECK ("kesPerUnit" > 0)
);

-- Starting USD value matches the gallery's previous KES_PER_USD default.
-- Replaced by the first live refresh; EUR appears after that refresh.
INSERT INTO "exchange_rates" ("currency", "kesPerUnit", "source", "updatedAt")
VALUES ('USD', 130, 'seed', CURRENT_TIMESTAMP);
