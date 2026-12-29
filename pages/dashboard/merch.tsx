import { useEffect, useState } from "react";
import Head from "next/head";
import useSWR from "swr";
import { Edit3, Plus, Trash2, X } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import MediaUrlField from "@/components/Admin/MediaUrlField";
import { useFormDraft } from "@/hooks/useFormDraft";
import { useResumeAction } from "@/hooks/useResumeAction";
import { useStoreCurrency } from "@/hooks/useStoreCurrency";
import { buildSku } from "@/lib/product-sku";
import {
  Button,
  Chip,
  CurrencyField,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  TextArea,
  TextField,
  Th,
} from "@/components/ui";

type VariantForm = {
  sku: string;
  skuTouched: boolean;
  size: string;
  color: string;
  price: string;
  stock: string;
};

type ProductRow = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  category: string | null;
  isAvailable: boolean;
  variants: {
    id: number;
    sku: string;
    size: string | null;
    color: string | null;
    price: number;
    stock: number;
  }[];
};

type ProductForm = {
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  category: string;
  isAvailable: boolean;
  variants: VariantForm[];
};

type VariantFieldErrors = {
  size?: string;
  color?: string;
  price?: string;
  stock?: string;
};

type FormFieldErrors = {
  name?: string;
  variants: VariantFieldErrors[];
};

const emptyVariant = (): VariantForm => ({
  sku: "",
  skuTouched: false,
  size: "",
  color: "",
  price: "",
  stock: "0",
});

const emptyForm = (): ProductForm => ({
  name: "",
  slug: "",
  description: "",
  imageUrl: "",
  category: "",
  isAvailable: true,
  variants: [emptyVariant()],
});

const emptyFieldErrors = (): FormFieldErrors => ({ variants: [] });

const normalizeRestored = (v: ProductForm): ProductForm => ({
  ...emptyForm(),
  ...v,
  variants: (v.variants?.length ? v.variants : [emptyVariant()]).map((r) => ({
    ...emptyVariant(),
    ...r,
  })),
});

const fetcher = async (url: string) => {
  const res = await fetch(url);
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || "Failed to fetch");
  return json.data as ProductRow[];
};

export default function MerchPage() {
  const { currency: storeCurrency } = useStoreCurrency();
  const { data: products, error, isLoading, mutate } = useSWR(
    "/api/products",
    fetcher
  );
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] =
    useState<FormFieldErrors>(emptyFieldErrors());

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setForm({
        name: editing.name,
        slug: editing.slug,
        description: editing.description || "",
        imageUrl: editing.imageUrl || "",
        category: editing.category || "",
        isAvailable: editing.isAvailable,
        variants: editing.variants.length
          ? editing.variants.map((v) => ({
              sku: v.sku,
              skuTouched: true,
              size: v.size || "",
              color: v.color || "",
              price: String(v.price),
              stock: String(v.stock),
            }))
          : [emptyVariant()],
      });
    } else {
      setForm(emptyForm());
    }
    setFieldErrors(emptyFieldErrors());
  }, [editing, open]);

  const merchDraft = useFormDraft<ProductForm>({
    draftKey: open
      ? editing
        ? `jenga:crm:draft:product:${editing.id}`
        : "jenga:crm:draft:product:new"
      : null,
    values: form,
    emptyValues: emptyForm(),
    onRestore: (v) => setForm(normalizeRestored(v)),
    enabled: open,
  });

  useResumeAction({
    domain: "product",
    rows: products,
    onNew: () => openCreate(),
    onEdit: (row) => openEdit(row),
  });

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setFieldErrors(emptyFieldErrors());
    setOpen(true);
  };

  const openEdit = (product: ProductRow) => {
    setEditing(product);
    setFormError(null);
    setFieldErrors(emptyFieldErrors());
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setEditing(null);
    setFormError(null);
    setFieldErrors(emptyFieldErrors());
  };

  const onNameChange = (name: string) => {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-*|-$/g, "");
    setForm((prev) => ({
      ...prev,
      name,
      slug: editing ? prev.slug : slug,
      variants: editing
        ? prev.variants
        : prev.variants.map((v) =>
            v.skuTouched ? v : { ...v, sku: buildSku(name, v.size, v.color) }
          ),
    }));
    setFieldErrors((prev) => ({ ...prev, name: undefined }));
  };

  const updateVariant = (
    index: number,
    field: "size" | "color" | "price" | "stock",
    value: string
  ) => {
    setForm((prev) => ({
      ...prev,
      variants: prev.variants.map((v, i) =>
        i === index ? { ...v, [field]: value } : v
      ),
    }));
    setFieldErrors((prev) => ({
      ...prev,
      variants: prev.variants.map((e, i) =>
        i === index ? { ...e, [field]: undefined } : e
      ),
    }));
  };

  const addVariant = () => {
    setForm((p) => ({
      ...p,
      variants: [...p.variants, emptyVariant()],
    }));
  };

  const removeVariant = (index: number) => {
    setForm((p) => ({
      ...p,
      variants: p.variants.filter((_, j) => j !== index),
    }));
    setFieldErrors((prev) => ({
      ...prev,
      variants: prev.variants.filter((_, j) => j !== index),
    }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    const errors: FormFieldErrors = { variants: form.variants.map(() => ({})) };
    if (!form.name.trim()) errors.name = "Enter a product name.";

    const withSku = form.variants.map((v) => {
      // SKUs are fully automatic: regenerate every untouched row from the
      // current name/size/color; keep stored SKUs for existing products.
      const sku =
        v.skuTouched && v.sku.trim()
          ? v.sku.trim()
          : buildSku(form.name, v.size, v.color);
      return { ...v, sku };
    });

    // De-duplicate generated SKUs within this product so staff never see a
    // conflict they cannot fix (no SKU UI). Stored SKUs keep priority.
    const used = new Set<string>();
    withSku.forEach((v) => {
      if (v.skuTouched && v.sku) used.add(v.sku);
    });
    withSku.forEach((v) => {
      if (v.skuTouched || !v.sku) return;
      let candidate = v.sku;
      let n = 1;
      while (used.has(candidate)) {
        n += 1;
        candidate = `${v.sku.slice(0, 80 - `-${n}`.length)}-${n}`;
      }
      v.sku = candidate;
      used.add(candidate);
    });

    const rows = withSku.filter(
      (v) =>
        v.sku || v.size.trim() || v.color.trim() || v.price.trim() !== ""
    );
    if (rows.length === 0) {
      setSaving(false);
      setFormError("Add at least one variant with a price.");
      return;
    }

    const seen = new Set<string>();
    let blockingError: string | null = null;
    withSku.forEach((v) => {
      if (blockingError) return;
      const isEmpty =
        !v.sku && !v.size.trim() && !v.color.trim() && v.price.trim() === "";
      if (isEmpty) return;
      if (!v.sku) {
        blockingError =
          "A SKU could not be generated. Enter a product name plus a size or color for each variant.";
        return;
      }
      if (seen.has(v.sku)) {
        blockingError =
          `Two variants resolve to the same SKU "${v.sku}". Change a size or color so each combination is unique.`;
        return;
      }
      seen.add(v.sku);
    });
    withSku.forEach((v, i) => {
      const rowError = errors.variants[i];
      const isEmpty =
        !v.sku && !v.size.trim() && !v.color.trim() && v.price.trim() === "";
      if (isEmpty) return;
      const price = v.price.trim() === "" ? NaN : parseFloat(v.price);
      if (!Number.isFinite(price) || price < 0)
        rowError.price = "Enter a price of 0 or more.";
      const stock = v.stock.trim() === "" ? 0 : Number(v.stock);
      if (!Number.isInteger(stock) || stock < 0)
        rowError.stock = "Enter a whole-number stock of 0 or more.";
    });

    const hasErrors =
      errors.name ||
      errors.variants.some((r) => Object.values(r).some(Boolean));
    if (blockingError) {
      setForm((prev) => ({
        ...prev,
        variants: prev.variants.map((v, i) => ({ ...v, sku: withSku[i].sku })),
      }));
      setFieldErrors(errors);
      setFormError(blockingError);
      setSaving(false);
      return;
    }
    if (hasErrors || !form.name.trim()) {
      setForm((prev) => ({
        ...prev,
        variants: prev.variants.map((v, i) => ({ ...v, sku: withSku[i].sku })),
      }));
      setFieldErrors(errors);
      setFormError("Fix the highlighted fields before saving.");
      setSaving(false);
      return;
    }

    try {
      const payload = {
        name: form.name,
        slug: form.slug,
        description: form.description || null,
        imageUrl: form.imageUrl || null,
        category: form.category || null,
        isAvailable: form.isAvailable,
        variants: withSku
          .filter(
            (v) =>
              v.sku || v.size.trim() || v.color.trim() || v.price.trim() !== ""
          )
          .map((v) => ({
            sku: v.sku,
            skuAuto: !v.skuTouched,
            size: v.size.trim() || null,
            color: v.color.trim() || null,
            price: parseFloat(v.price),
            stock: parseInt(v.stock.trim() === "" ? "0" : v.stock, 10),
          })),
      };
      const res = await fetch(
        editing ? `/api/products/${editing.id}` : "/api/products",
        {
          method: editing ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || "Save failed");
      }
      await mutate();
      merchDraft.clear();
      close();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: number) => {
    if (!confirm("Delete this product?")) return;
    const res = await fetch(`/api/products/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json();
      alert(json.message || "Delete failed");
      return;
    }
    mutate();
  };

  const activeVariants = form.variants.filter(
    (v) =>
      v.sku.trim() ||
      v.size.trim() ||
      v.color.trim() ||
      v.price.trim() !== ""
  );
  const previewPrice =
    activeVariants
      .map((v) => parseFloat(v.price))
      .filter((price) => Number.isFinite(price))[0] ?? null;
  const previewStock = activeVariants.reduce((sum, v) => {
    const stock = Number(v.stock);
    return sum + (Number.isFinite(stock) && stock > 0 ? stock : 0);
  }, 0);
  const previewOptions = Array.from(
    new Set(
      activeVariants
        .flatMap((v) => [v.size.trim(), v.color.trim()])
        .filter(Boolean)
    )
  );

  return (
    <DashboardLayout>
      <Head>
        <title>Merch — Jojjy Gallery CRM</title>
      </Head>
      <PageHeader
        title="Merch"
        subtitle="Products, variants, and inventory."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New product
          </Button>
        }
      />

      {isLoading ? (
        <LoadingState label="Loading products…" />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => mutate()} />
      ) : !products?.length ? (
        <EmptyState
          title="No products yet"
          description="Create your first product to start selling merch."
          action={<Button onClick={openCreate}>New product</Button>}
        />
      ) : (
        <Table
          head={
            <>
              <Th>Name</Th>
              <Th>Category</Th>
              <Th>Variants</Th>
              <Th className="text-right">Actions</Th>
            </>
          }
        >
          {products.map((p) => (
            <tr key={p.id}>
              <Td>
                <div className="font-medium text-ink-900">{p.name}</div>
                <div className="text-xs text-ink-400">{p.slug}</div>
              </Td>
              <Td className="text-ink-600">{p.category || "—"}</Td>
              <Td className="text-ink-600">
                {p.variants.length} · stock{" "}
                {p.variants.reduce((sum, v) => sum + v.stock, 0)}
              </Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    className="px-2 py-1"
                    onClick={() => openEdit(p)}
                    aria-label="Edit"
                  >
                    <Edit3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-700"
                    onClick={() => remove(p.id)}
                    aria-label="Delete"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}

      <Modal
        open={open}
        title={editing ? "Edit product" : "New product"}
        description={
          editing
            ? "Update product details and variants"
            : "Add a product and its variants"
        }
        onClose={close}
        editor
        extraWide
        footer={
          <>
            {merchDraft.savedAt && (
              <span className="mr-auto text-xs text-ink-400">
                Draft saved locally
              </span>
            )}
            <Button variant="secondary" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="product-form" disabled={saving}>
              {saving
                ? "Saving…"
                : editing
                  ? "Update product"
                  : "Create product"}
            </Button>
          </>
        }
      >
        <form
          id="product-form"
          onSubmit={submit}
          className="grid gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-start"
        >
          {/* Shop preview + image controls */}
          <div className="space-y-3 lg:sticky lg:top-0 lg:self-start">
            <div className="flex items-center justify-between gap-2">
              <span className="block text-[0.8rem] font-medium text-ink-700">
                Shop preview
              </span>
              <StatusBadge tone={form.isAvailable ? "success" : "neutral"}>
                {form.isAvailable ? "Available in shop" : "Hidden from shop"}
              </StatusBadge>
            </div>

            <div className="overflow-hidden rounded-card border border-border bg-surface shadow-card">
              {form.imageUrl ? (
                <div className="relative aspect-[4/3] overflow-hidden bg-ink-100">
                  <img
                    src={form.imageUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                  {form.category.trim() && (
                    <span className="absolute left-3 top-3 rounded-full border border-white/40 bg-ink-950/50 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                      {form.category.trim()}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center border-b border-dashed border-ink-200 bg-ink-50 px-4 text-center text-xs text-ink-400">
                  Add a product image to preview it in the shop
                </div>
              )}
              <div className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="break-words text-xl font-semibold leading-tight tracking-tight text-ink-900">
                    {form.name || "Untitled product"}
                  </h3>
                  {previewPrice !== null && (
                    <p className="shrink-0 text-sm font-semibold text-ink-900">
                      {storeCurrency}{" "}
                      {previewPrice.toLocaleString(undefined, {
                        maximumFractionDigits: 2,
                      })}
                    </p>
                  )}
                </div>
                <p className="line-clamp-2 text-sm leading-relaxed text-ink-500">
                  {form.description ||
                    "Product description appears here on the shop listing."}
                </p>
                {previewOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {previewOptions.slice(0, 8).map((option) => (
                      <Chip key={option}>{option}</Chip>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-border pt-2 text-xs text-ink-400">
                  <span>
                    {activeVariants.length} variant
                    {activeVariants.length === 1 ? "" : "s"} · {previewStock} in
                    stock
                  </span>
                </div>
              </div>
            </div>

            <MediaUrlField
              value={form.imageUrl}
              onChange={(url) => setForm((p) => ({ ...p, imageUrl: url }))}
              compact
              hidePreview
              hint="JPEG, PNG, WebP or GIF, max 10MB. Shown as the product image in the shop."
            />
          </div>

          {/* Form */}
          <div className="space-y-5">
            {merchDraft.recovered && (
              <p className="text-xs text-ink-500">
                Draft recovered — your unfinished work was restored.{" "}
                <button
                  type="button"
                  onClick={() => {
                    merchDraft.discard();
                    setFieldErrors(emptyFieldErrors());
                    if (editing) openEdit({ ...editing });
                    else setForm(emptyForm());
                  }}
                  className="text-accent-700 underline-offset-2 hover:underline"
                >
                  Discard draft
                </button>
              </p>
            )}
            {formError && <ErrorBanner message={formError} />}

            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-ink-800">
                Product details
              </h3>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
                <Field label="Name" required error={fieldErrors.name}>
                  <TextField
                    value={form.name}
                    onChange={(e) => onNameChange(e.target.value)}
                    aria-label="Product name"
                  />
                </Field>
                <Field label="Category">
                  <TextField
                    value={form.category}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, category: e.target.value }))
                    }
                    placeholder="e.g. Hoodies, Prints"
                  />
                </Field>
              </div>
              <Field label="Description">
                <TextArea
                  rows={3}
                  value={form.description}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, description: e.target.value }))
                  }
                />
              </Field>
            </div>

            <div className="space-y-3 border-t border-border pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink-800">
                    Variants
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-500">
                    Each size/color combination has its own price and stock.
                    SKUs are generated automatically.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0 px-3 py-1.5 text-xs"
                  onClick={addVariant}
                >
                  + Add variant
                </Button>
              </div>

              <div className="space-y-3">
                {form.variants.map((v, i) => {
                  const rowError = fieldErrors.variants[i] || {};
                  const summary = [v.color.trim(), v.size.trim()]
                    .filter(Boolean)
                    .join(" / ");
                  return (
                    <div
                      key={i}
                      className="rounded-field border border-border p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-ink-800">
                          Variant {i + 1}
                          {summary ? ` — ${summary}` : ""}
                        </p>
                        <div className="flex items-center gap-2">
                          {v.sku && (
                            <span className="font-mono text-[10px] text-ink-400">
                              {v.sku}
                            </span>
                          )}
                          {form.variants.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              className="shrink-0 px-2 py-1 text-xs"
                              aria-label={`Remove variant ${i + 1}`}
                              onClick={() => removeVariant(i)}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-4">
                        <Field label="Size" error={rowError.size}>
                          <TextField
                            placeholder="S"
                            aria-label={`Variant ${i + 1} size`}
                            value={v.size}
                            onChange={(e) =>
                              updateVariant(i, "size", e.target.value)
                            }
                          />
                        </Field>
                        <Field label="Color" error={rowError.color}>
                          <TextField
                            placeholder="Black"
                            aria-label={`Variant ${i + 1} color`}
                            value={v.color}
                            onChange={(e) =>
                              updateVariant(i, "color", e.target.value)
                            }
                          />
                        </Field>
                        <Field label="Price" error={rowError.price}>
                          <CurrencyField
                            currency={storeCurrency}
                            placeholder="0"
                            aria-label={`Variant ${i + 1} price`}
                            value={v.price}
                            onChange={(e) =>
                              updateVariant(i, "price", e.target.value)
                            }
                          />
                        </Field>
                        <Field label="Stock" error={rowError.stock}>
                          <TextField
                            type="number"
                            min="0"
                            step="1"
                            placeholder="0"
                            aria-label={`Variant ${i + 1} stock`}
                            value={v.stock}
                            onChange={(e) =>
                              updateVariant(i, "stock", e.target.value)
                            }
                          />
                        </Field>
                      </div>
                    </div>
                  );
                })}
              </div>
              {form.variants.length > 0 && (
                <button
                  type="button"
                  onClick={addVariant}
                  className="text-xs font-medium text-accent-700 hover:underline"
                >
                  + Add another size/color
                </button>
              )}
            </div>

            <div className="space-y-3 border-t border-border pt-5">
              <h3 className="text-sm font-semibold text-ink-800">
                Shop availability
              </h3>
              <label className="flex cursor-pointer items-start gap-3 rounded-field border border-border bg-ink-50 px-3.5 py-3">
                <input
                  type="checkbox"
                  checked={form.isAvailable}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, isAvailable: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-border accent-accent-600"
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium text-ink-800">
                    Available in shop
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                    Uncheck to hide this product from the public shop without
                    deleting it.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-field border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
      {message}
    </div>
  );
}
