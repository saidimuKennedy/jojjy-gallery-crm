import useSWR from "swr";
import { DEFAULT_CURRENCY } from "@/lib/currencies";

const fetcher = (url: string) =>
  fetch(url).then((r) => {
    if (!r.ok) throw new Error("Failed to load settings");
    return r.json();
  });

/** The store-wide currency set on the Settings page. */
export function useStoreCurrency() {
  const { data, mutate } = useSWR<{ currency: string }>(
    "/api/settings",
    fetcher,
    { revalidateOnFocus: false }
  );
  return {
    currency: data?.currency ?? DEFAULT_CURRENCY,
    loaded: !!data,
    mutate,
  };
}
