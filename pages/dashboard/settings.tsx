import { useCallback, useEffect, useState } from "react";
import Head from "next/head";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  FormActions,
  LoadingState,
  PageHeader,
  SectionHeading,
  Select,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { useStoreCurrency } from "@/hooks/useStoreCurrency";
import { CURRENCY_CODES, currencyLabel } from "@/lib/currencies";

type Check = {
  id: string;
  level: "pass" | "info" | "warn" | "block";
  message: string;
};
type Readiness = {
  ready: boolean;
  needsConfirm: boolean;
  checks: Check[];
};
type Rate = {
  currency: string;
  kesPerUnit: number;
  source: string;
  fetchedAt: string;
};

const TONE = {
  pass: "success",
  info: "info",
  warn: "warning",
  block: "danger",
} as const;

function ago(iso: string): string {
  const hours = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (hours < 1) return "just now";
  if (hours < 48) return `${Math.floor(hours)} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export default function SettingsPage() {
  const { data: session } = useSession();
  const canWrite = (session?.user?.permissions ?? []).includes("settings:write");
  const { currency, loaded, mutate } = useStoreCurrency();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (loaded) setDraft(currency);
  }, [loaded, currency]);

  const loadRates = useCallback(async () => {
    const res = await fetch("/api/settings/exchange-rates");
    if (res.ok) setRates((await res.json()).rates);
  }, []);

  const loadReadiness = useCallback(async (code: string) => {
    const res = await fetch(
      `/api/settings/currency-readiness?currency=${encodeURIComponent(code)}`
    );
    if (res.ok) setReadiness(await res.json());
  }, []);

  useEffect(() => {
    if (canWrite) loadRates();
  }, [canWrite, loadRates]);

  useEffect(() => {
    if (draft && canWrite) loadReadiness(draft);
  }, [draft, canWrite, loadReadiness, rates]);

  const dirty = draft !== null && draft !== currency;

  const refresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/settings/exchange-rates", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Could not refresh rates");
      setRates(json.rates);
      if (json.rejected?.length) {
        toast.warning(
          `Kept the old ${json.rejected
            .map((r: { currency: string }) => r.currency)
            .join(", ")} rate: the new value moved too far.`
        );
      } else {
        toast.success("Exchange rates refreshed");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not refresh");
    } finally {
      setRefreshing(false);
    }
  };

  const save = async (confirm = false) => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currency: draft, confirm }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === "CONFIRM_REQUIRED" && Array.isArray(json.checks)) {
          setReadiness({
            ready: true,
            needsConfirm: true,
            checks: json.checks,
          });
          setConfirmOpen(true);
          return;
        }
        if (json.code === "CURRENCY_NOT_READY" && Array.isArray(json.checks)) {
          setReadiness({
            ready: false,
            needsConfirm: false,
            checks: json.checks,
          });
        }
        throw new Error(json.message || "Could not save settings");
      }
      await mutate(json, { revalidate: false });
      setConfirmOpen(false);
      toast.success(`Store currency set to ${json.currency}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const onSave = () => (readiness?.needsConfirm ? setConfirmOpen(true) : save());

  return (
    <DashboardLayout>
      <Head>
        <title>Settings — Jojjy Gallery CRM</title>
      </Head>
      <PageHeader
        title="Settings"
        subtitle="Store-wide options shared with the public gallery."
      />
      <div className="flex max-w-xl flex-col gap-6">
        <Card>
          {!loaded || draft === null ? (
            <LoadingState />
          ) : (
            <>
              <Field
                label="Store currency"
                hint="Prices in the gallery and the default currency for new priced items in the CRM."
              >
                <Select
                  value={draft}
                  disabled={!canWrite}
                  onChange={(e) => setDraft(e.target.value)}
                >
                  {CURRENCY_CODES.map((code) => (
                    <option key={code} value={code}>
                      {currencyLabel(code)}
                    </option>
                  ))}
                </Select>
              </Field>
              {canWrite && readiness && (
                <ul className="mt-4 flex flex-col gap-2">
                  {readiness.checks.map((c) => (
                    <li key={c.id} className="flex items-start gap-2 text-sm">
                      <StatusBadge tone={TONE[c.level]}>
                        {c.level === "pass"
                          ? "OK"
                          : c.level === "block"
                            ? "Blocked"
                            : c.level === "warn"
                              ? "Warning"
                              : "Note"}
                      </StatusBadge>
                      <span className="text-ink-700">{c.message}</span>
                    </li>
                  ))}
                </ul>
              )}
              {dirty && (
                <div className="mt-4">
                  <Alert tone="warning" title="This does not convert existing prices">
                    Existing prices keep their numbers and will be shown in{" "}
                    {draft}. Review ticket, merch and music prices after
                    changing it.
                  </Alert>
                </div>
              )}
              {!canWrite && (
                <p className="mt-4 text-sm text-ink-500">
                  You need the settings:write permission to change this.
                </p>
              )}
              {canWrite && (
                <FormActions>
                  <Button
                    variant="secondary"
                    disabled={!dirty || saving}
                    onClick={() => setDraft(currency)}
                  >
                    Reset
                  </Button>
                  <Button
                    disabled={!dirty || saving || !readiness?.ready}
                    onClick={onSave}
                  >
                    {saving ? "Saving…" : "Save"}
                  </Button>
                </FormActions>
              )}
            </>
          )}
        </Card>

        {canWrite && (
          <Card>
            <SectionHeading
              action={
                <Button variant="secondary" disabled={refreshing} onClick={refresh}>
                  {refreshing ? "Refreshing…" : "Refresh now"}
                </Button>
              }
            >
              Exchange rates
            </SectionHeading>
            <p className="text-sm text-ink-500">
              KES per 1 unit. Paystack charges in KES, so the gallery converts
              with these. Refreshed daily from currency-api.
            </p>
            <div className="mt-4">
              {rates === null ? (
                <LoadingState />
              ) : (
                <Table
                  head={
                    <>
                      <Th>Currency</Th>
                      <Th>KES per unit</Th>
                      <Th>Updated</Th>
                      <Th>Source</Th>
                    </>
                  }
                >
                  <tr>
                    <Td>KES</Td>
                    <Td>1.00</Td>
                    <Td>—</Td>
                    <Td>Payment currency</Td>
                  </tr>
                  {rates.map((r) => (
                    <tr key={r.currency}>
                      <Td>{r.currency}</Td>
                      <Td>{r.kesPerUnit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</Td>
                      <Td>{ago(r.fetchedAt)}</Td>
                      <Td>{r.source}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </div>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Save with warnings?"
        body={
          readiness?.checks
            .filter((c) => c.level === "warn")
            .map((c) => c.message)
            .join(" ") ?? ""
        }
        confirmLabel="Save anyway"
        onConfirm={() => save(true)}
        onCancel={() => setConfirmOpen(false)}
      />
    </DashboardLayout>
  );
}
