-- Store-wide settings (singleton row id = 1), shared with the gallery app.
CREATE TABLE "store_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByCrmUserId" TEXT,
    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "store_settings_singleton" CHECK ("id" = 1)
);

-- USD matches the existing ticket/merch catalogue currency.
INSERT INTO "store_settings" ("id", "currency", "updatedAt")
VALUES (1, 'USD', CURRENT_TIMESTAMP);

-- Permission to change store settings; granted to Admin only.
INSERT INTO "crm_permissions" ("id", "key", "description")
VALUES (gen_random_uuid()::text, 'settings:write', 'Change store settings such as currency')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "crm_role_permissions" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "crm_roles" r, "crm_permissions" p
WHERE r."name" = 'Admin' AND p."key" = 'settings:write'
ON CONFLICT DO NOTHING;
