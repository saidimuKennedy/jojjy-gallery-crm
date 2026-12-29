import React, { useState, useEffect, useCallback } from "react";
import {
  Button,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Modal,
  PageHeader,
  SectionHeading,
  Select,
  StatusBadge,
  Table,
  Td,
  TextArea,
  TextField,
  Th,
} from "@/components/ui";
import { Plus, Edit3, Trash2, X } from "lucide-react";
import useSWR from "swr";
import { APIError } from "@/types/api";
import { MediaBlogEntry, MediaBlogFile, MediaBlogEntryType, MediaFileType } from "@prisma/client";
import MediaUrlField from "@/components/Admin/MediaUrlField";
import { useResumeAction } from "@/hooks/useResumeAction";
import { useFormDraft } from "@/hooks/useFormDraft";

export type MediaBlogEntryWithRelations = MediaBlogEntry & {
  mediaFiles: MediaBlogFile[];
};

interface MediaBlogFileFormData {
  id?: number;
  url: string;
  type: MediaFileType;
  description: string;
  thumbnailUrl?: string;
  order: number;
}

interface MediaBlogEntryFormData {
  id?: number;
  title: string;
  shortDesc: string;
  type: MediaBlogEntryType;
  externalLink: string;
  thumbnailUrl: string;
  duration: string;
  content: string;
  // Staff-facing publication toggle. true = public (publishedAt set),
  // false = DRAFT (publishedAt null, never shown publicly).
  published: boolean;
  mediaFiles: MediaBlogFileFormData[];
}

const initialFormData: MediaBlogEntryFormData = {
  title: "",
  shortDesc: "",
  type: MediaBlogEntryType.BLOG_POST,
  externalLink: "",
  thumbnailUrl: "",
  duration: "",
  content: "",
  published: true,
  mediaFiles: [],
};

const fetcher = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) {
    const errorData = await res.json();
    throw new Error(errorData.message || "Failed to fetch data");
  }
  const data = await res.json();
  return data.data;
};

const MediaBlogManagement = () => {
  const {
    data: mediaBlogEntries,
    error,
    isLoading,
    mutate,
  } = useSWR<MediaBlogEntryWithRelations[]>("/api/media-blog", fetcher);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MediaBlogEntryWithRelations | null>(null);
  const [formData, setFormData] = useState<MediaBlogEntryFormData>(initialFormData);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (editingEntry) {
      setFormData({
        id: editingEntry.id,
        title: editingEntry.title,
        shortDesc: editingEntry.shortDesc || "",
        type: editingEntry.type,
        externalLink: editingEntry.externalLink || "",
        thumbnailUrl: editingEntry.thumbnailUrl || "",
        duration: editingEntry.duration || "",
        content: editingEntry.content || "",
        published: !!editingEntry.publishedAt,
        mediaFiles:
          editingEntry.mediaFiles?.map((mf) => ({
            id: mf.id,
            url: mf.url,
            type: mf.type,
            description: mf.description || "",
            thumbnailUrl: mf.thumbnailUrl || "",
            order: mf.order,
          })) || [],
      });
    } else {
      setFormData(initialFormData);
    }
  }, [editingEntry, isModalOpen]);

  // Local draft persistence (after populate so restores win over server data).
  const mediaBlogDraftKey = isModalOpen
    ? editingEntry
      ? `jenga:crm:draft:mediablog:${editingEntry.id}`
      : "jenga:crm:draft:mediablog:new"
    : null;
  const mediaBlogDraft = useFormDraft({
    draftKey: mediaBlogDraftKey,
    values: formData,
    emptyValues: initialFormData,
    onRestore: (v) => setFormData(v),
    enabled: isModalOpen,
  });

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const { name, value } = e.target;
      setFormData((prev) => ({
        ...prev,
        [name]: value,
      }));
    },
    []
  );

  const handleMediaFileChange = useCallback(
    (index: number, e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const { name, value } = e.target;
      setFormData((prev) => {
        const newMediaFiles = [...prev.mediaFiles];
        if (name === "type") {
          newMediaFiles[index] = { ...newMediaFiles[index], [name]: value as MediaFileType };
        } else {
          newMediaFiles[index] = { ...newMediaFiles[index], [name]: value };
        }
        return { ...prev, mediaFiles: newMediaFiles };
      });
    },
    []
  );

  const addMediaFile = useCallback(() => {
    setFormData((prev) => ({
      ...prev,
      mediaFiles: [
        ...prev.mediaFiles,
        {
          url: "",
          type: MediaFileType.IMAGE,
          description: "",
          order: prev.mediaFiles.length + 1,
        },
      ],
    }));
  }, []);

  const removeMediaFile = useCallback((index: number) => {
    setFormData((prev) => {
      const newMediaFiles = prev.mediaFiles.filter((_, i) => i !== index);
      return {
        ...prev,
        mediaFiles: newMediaFiles.map((mf, i) => ({ ...mf, order: i + 1 })),
      };
    });
  }, []);

  useResumeAction({
    domain: "mediablog",
    rows: mediaBlogEntries,
    onNew: () => handleAddEntry(),
    onEdit: (row) => handleEditEntry(row),
  });

  const handleAddEntry = () => {
    setEditingEntry(null);
    setSubmitError(null);
    setSuccessMessage(null);
    setIsModalOpen(true);
  };

  const handleEditEntry = (entry: MediaBlogEntryWithRelations) => {
    setEditingEntry(entry);
    setSubmitError(null);
    setSuccessMessage(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingEntry(null);
    setSubmitError(null);
    setSuccessMessage(null);
    setFormData(initialFormData);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitError(null);
    setSuccessMessage(null);

    if (formData.mediaFiles.some((mf) => !mf.url.trim())) {
      setSubmitError("Every media file needs a file (upload or link).");
      return;
    }
    setIsSubmitting(true);

    const method = editingEntry ? "PUT" : "POST";
    const url = editingEntry ? `/api/media-blog/${editingEntry.id}` : "/api/media-blog";

    try {
      // Map the staff toggle to an explicit publishedAt: false (DRAFT) sends
      // null; true keeps the existing timestamp or publishes now.
      const payload = {
        ...formData,
        publishedAt: formData.published
          ? editingEntry?.publishedAt ?? new Date().toISOString()
          : null,
      };
      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data: APIError | MediaBlogEntryWithRelations = await res.json();

      if (!res.ok) {
        setSubmitError(
          (data as APIError).message || "An unknown error occurred."
        );
        return;
      }

      setSuccessMessage(
        editingEntry
          ? "Media Blog Entry updated successfully!"
          : "Media Blog Entry added successfully!"
      );
      mutate();
      mediaBlogDraft.clear();
      setTimeout(() => closeModal(), 1500);
    } catch (err: any) {
      console.error("Failed to save media blog entry:", err);
      setSubmitError(err.message || "Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteEntry = async (id: number) => {
    if (
      !confirm(
        "Are you sure you want to delete this media blog entry? This cannot be undone."
      )
    ) {
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);
    setSuccessMessage(null);

    try {
      const res = await fetch(`/api/media-blog/${id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const errorData = await res.json();
        setSubmitError(errorData.message || "Failed to delete entry.");
        return;
      }

      setSuccessMessage("Media Blog Entry deleted successfully!");
      mutate(
        mediaBlogEntries?.filter((e) => e.id !== id),
        false
      );
      mutate();
    } catch (err: any) {
      console.error("Failed to delete entry:", err);
      setSubmitError(err.message || "Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const previewCoverUrl =
    formData.thumbnailUrl ||
    formData.mediaFiles.find(
      (mf) => mf.type === MediaFileType.IMAGE && mf.url
    )?.url ||
    "";
  const previewDateLabel = editingEntry?.publishedAt
    ? new Date(editingEntry.publishedAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : formData.published
      ? new Date().toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Draft preview";

  if (isLoading) return <LoadingState label="Loading media & blog…" />;
  if (error) return <ErrorState message={error.message} />;

  return (
    <div>
      <PageHeader
        title="Manage Media & Blog"
        subtitle="Videos, image sets, audio, and posts shown on the public updates page."
        actions={
          <Button onClick={handleAddEntry}>
            <Plus className="h-4 w-4" /> Add New Entry
          </Button>
        }
      />

      {mediaBlogEntries && mediaBlogEntries.length === 0 ? (
        <EmptyState
          title="No entries found"
          description="Add your first media or blog entry."
          action={<Button onClick={handleAddEntry}>Add New Entry</Button>}
        />
      ) : (
        <Table
          head={
            <>
              <Th>Title</Th>
              <Th>Type</Th>
              <Th>Status</Th>
              <Th>Short description</Th>
              <Th>Files</Th>
              <Th>Created</Th>
              <Th className="text-right">Actions</Th>
            </>
          }
        >
          {mediaBlogEntries?.map((entry) => (
            <tr key={entry.id}>
              <Td className="font-medium text-ink-900">{entry.title}</Td>
              <Td className="text-ink-500">{entry.type}</Td>
              <Td>
                <StatusBadge tone={entry.publishedAt ? "success" : "neutral"}>
                  {entry.publishedAt ? "Published" : "Draft"}
                </StatusBadge>
              </Td>
              <Td className="max-w-xs text-ink-500">
                <div className="truncate" title={entry.shortDesc || ""}>
                  {entry.shortDesc || "-"}
                </div>
              </Td>
              <Td className="text-ink-500">
                {entry.mediaFiles.length > 0 ? (
                  <StatusBadge tone="info">
                    {entry.mediaFiles.length} files
                  </StatusBadge>
                ) : (
                  "No files"
                )}
              </Td>
              <Td className="text-ink-500">
                {new Date(entry.createdAt).toLocaleDateString()}
              </Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    className="px-2 py-1"
                    aria-label="Edit entry"
                    onClick={() => handleEditEntry(entry)}
                  >
                    <Edit3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-700"
                    aria-label="Delete entry"
                    onClick={() => handleDeleteEntry(entry.id)}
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
        open={isModalOpen}
        title={editingEntry ? "Edit media blog entry" : "New media blog entry"}
        description={
          editingEntry
            ? "Update entry details and media"
            : "Create a post, video, image set, or audio entry"
        }
        onClose={closeModal}
        editor
        extraWide
        footer={
          <>
            {submitError && (
              <span className="mr-auto text-sm text-red-600">{submitError}</span>
            )}
            {successMessage && (
              <span className="mr-auto text-sm text-green-700">
                {successMessage}
              </span>
            )}
            {mediaBlogDraft.savedAt && (
              <span className="mr-auto text-xs text-ink-400">
                Draft saved locally
              </span>
            )}
            <Button
              variant="secondary"
              onClick={closeModal}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" form="mediablog-form" disabled={isSubmitting}>
              {isSubmitting
                ? editingEntry
                  ? "Updating…"
                  : "Adding…"
                : editingEntry
                  ? "Update Entry"
                  : "Add Entry"}
            </Button>
          </>
        }
      >
        {mediaBlogDraft.recovered && (
          <p className="text-xs text-ink-500">
            Draft recovered —{" "}
            <button
              type="button"
              onClick={() => {
                mediaBlogDraft.discard();
                setFormData(
                  editingEntry
                    ? {
                        id: editingEntry.id,
                        title: editingEntry.title,
                        shortDesc: editingEntry.shortDesc || "",
                        type: editingEntry.type,
                        externalLink: editingEntry.externalLink || "",
                        thumbnailUrl: editingEntry.thumbnailUrl || "",
                        duration: editingEntry.duration || "",
                        content: editingEntry.content || "",
                        published: !!editingEntry.publishedAt,
                        mediaFiles:
                          editingEntry.mediaFiles?.map((mf) => ({
                            id: mf.id,
                            url: mf.url,
                            type: mf.type,
                            description: mf.description || "",
                            thumbnailUrl: mf.thumbnailUrl || "",
                            order: mf.order,
                          })) || [],
                      }
                    : initialFormData
                );
              }}
              className="text-accent-700 underline-offset-2 hover:underline"
            >
              discard
            </button>
          </p>
        )}

        <form
          id="mediablog-form"
          onSubmit={handleSubmit}
          className="grid gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-start"
        >
          {/* Public card preview + cover controls */}
          <div className="space-y-3 lg:sticky lg:top-0 lg:self-start">
            <div className="flex items-center justify-between gap-2">
              <span className="block text-[0.8rem] font-medium text-ink-700">
                Public card preview
              </span>
              <StatusBadge tone={formData.published ? "success" : "neutral"}>
                {formData.published ? "Published" : "Draft"}
              </StatusBadge>
            </div>

            <div className="overflow-hidden rounded-card border border-border bg-surface shadow-card">
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
                <span className="font-mono text-[11px] text-ink-400">
                  jojjy.gallery/updates
                </span>
                <span className="text-[11px] text-ink-400">Live preview</span>
              </div>
              <div className="space-y-3 p-4">
                {previewCoverUrl ? (
                  <div className="relative aspect-[3/1] overflow-hidden rounded-field bg-ink-100">
                    <img
                      src={previewCoverUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[3/1] items-center justify-center rounded-field border border-dashed border-ink-200 bg-ink-50 text-xs text-ink-400">
                    Add a cover thumbnail to preview the card
                  </div>
                )}
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ink-500">
                  {previewDateLabel}
                </p>
                <h3 className="break-words text-2xl font-semibold leading-tight tracking-tight text-ink-900">
                  {formData.title || "Untitled entry"}
                </h3>
                <p className="line-clamp-3 text-sm leading-relaxed text-ink-600">
                  {formData.shortDesc ||
                    (formData.type === MediaBlogEntryType.BLOG_POST
                      ? formData.content
                      : "") ||
                    "Short description appears here on the public updates page."}
                </p>
                <div className="flex items-center justify-between gap-3">
                  <span className="bg-ink-100 px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-ink-600">
                    {formData.type.replace(/_/g, " ")}
                  </span>
                  <span className="text-ink-900">→</span>
                </div>
              </div>
            </div>

            <MediaUrlField
              value={formData.thumbnailUrl}
              onChange={(url) =>
                setFormData((prev) => ({ ...prev, thumbnailUrl: url }))
              }
              compact
              hidePreview
              hint="JPEG, PNG, WebP or GIF, max 10MB. Used as the card cover for video and audio entries."
            />

            <div className="rounded-field border border-border bg-ink-50/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink-700">
                  Media attached · {formData.mediaFiles.length}
                </p>
                <span className="text-[11px] text-ink-400">
                  Shown in entry gallery
                </span>
              </div>
              {formData.mediaFiles.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {formData.mediaFiles.slice(0, 5).map((mf, index) =>
                    mf.type === MediaFileType.IMAGE && mf.url ? (
                      <div
                        key={mf.id || `preview-${index}`}
                        className="h-12 w-16 overflow-hidden rounded-field border border-border bg-surface"
                      >
                        <img
                          src={mf.url}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ) : (
                      <div
                        key={mf.id || `preview-${index}`}
                        className="flex h-12 w-16 flex-col items-center justify-center rounded-field border border-border bg-surface text-ink-400"
                      >
                        <span className="text-[9px] font-medium uppercase tracking-wide">
                          {mf.type}
                        </span>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-ink-400">
                  No media files attached yet.
                </p>
              )}
            </div>
          </div>

          {/* Form */}
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
              <Field label="Title" required>
                <TextField
                  id="title"
                  name="title"
                  value={formData.title}
                  onChange={handleChange}
                  required
                />
              </Field>
              <Field label="Entry type">
                <Select
                  id="type"
                  name="type"
                  value={formData.type}
                  onChange={handleChange}
                  required
                >
                  {Object.values(MediaBlogEntryType).map((type) => (
                    <option key={type} value={type}>
                      {type.replace(/_/g, " ")}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-field border border-border bg-ink-50 px-3.5 py-3">
              <input
                type="checkbox"
                id="published"
                name="published"
                checked={formData.published}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    published: e.target.checked,
                  }))
                }
                className="mt-0.5 h-4 w-4 rounded border-border accent-accent-600"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink-800">
                    Published
                  </span>
                  <StatusBadge tone={formData.published ? "success" : "neutral"}>
                    {formData.published ? "Live" : "Draft"}
                  </StatusBadge>
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                  Visible on the public updates page. Uncheck to keep this entry
                  as a private draft — drafts never appear on the public site,
                  homepage, or sitemap.
                </span>
              </span>
            </label>

            <Field label="Short description">
              <TextArea
                id="shortDesc"
                name="shortDesc"
                value={formData.shortDesc}
                onChange={handleChange}
                rows={2}
              />
            </Field>

            {formData.type === MediaBlogEntryType.EXTERNAL_LINK && (
              <Field label="External link URL">
                <TextField
                  type="url"
                  id="externalLink"
                  name="externalLink"
                  value={formData.externalLink}
                  onChange={handleChange}
                  placeholder="https://example.com/blog-post"
                />
              </Field>
            )}

            {(formData.type === MediaBlogEntryType.VIDEO ||
              formData.type === MediaBlogEntryType.AUDIO) && (
              <Field label="Duration (e.g., 05:30)">
                <TextField
                  type="text"
                  id="duration"
                  name="duration"
                  value={formData.duration}
                  onChange={handleChange}
                  placeholder="HH:MM:SS or MM:SS"
                />
              </Field>
            )}

            {formData.type === MediaBlogEntryType.BLOG_POST && (
              <Field
                label="Blog content"
                hint="Main article body shown when readers open the post."
              >
                <TextArea
                  id="content"
                  name="content"
                  value={formData.content}
                  onChange={handleChange}
                  rows={6}
                />
              </Field>
            )}

            <div className="space-y-3 border-t border-border pt-5">
              <SectionHeading
                className="mb-0"
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    className="px-3 py-1.5 text-xs"
                    onClick={addMediaFile}
                  >
                    <Plus size={14} /> Add media file
                  </Button>
                }
              >
                Associated media files
              </SectionHeading>
              {formData.mediaFiles.length === 0 ? (
                <div className="rounded-field border border-dashed border-border bg-ink-50/60 px-4 py-3 text-xs text-ink-500">
                  No media files added yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {formData.mediaFiles.map((mediaFile, index) => (
                    <div
                      key={mediaFile.id || `new-${index}`}
                      className="rounded-field border border-border bg-surface p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-ink-100 text-[10px] font-medium text-ink-600">
                          {index + 1}
                        </span>
                        <div className="flex items-center gap-2">
                          <StatusBadge tone="neutral">
                            {mediaFile.type}
                          </StatusBadge>
                          <Button
                            type="button"
                            variant="ghost"
                            aria-label="Remove media"
                            className="px-1.5 py-1 text-ink-400 hover:bg-red-50 hover:text-red-600"
                            onClick={() => removeMediaFile(index)}
                          >
                            <X size={15} />
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-3">
                        <MediaUrlField
                          label="File"
                          value={mediaFile.url}
                          onChange={(url) =>
                            setFormData((prev) => {
                              const newMediaFiles = [...prev.mediaFiles];
                              newMediaFiles[index] = {
                                ...newMediaFiles[index],
                                url,
                              };
                              return { ...prev, mediaFiles: newMediaFiles };
                            })
                          }
                        />
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="File type">
                            <Select
                              id={`media-type-${index}`}
                              name="type"
                              value={mediaFile.type}
                              onChange={(e) =>
                                handleMediaFileChange(index, e)
                              }
                              required
                            >
                              {Object.values(MediaFileType).map((type) => (
                                <option key={type} value={type}>
                                  {type.replace(/_/g, " ")}
                                </option>
                              ))}
                            </Select>
                          </Field>
                          <Field label="Order">
                            <TextField
                              type="number"
                              id={`media-order-${index}`}
                              name="order"
                              value={mediaFile.order}
                              onChange={(e) =>
                                handleMediaFileChange(index, e)
                              }
                              required
                            />
                          </Field>
                        </div>
                        <Field label="Description">
                          <TextArea
                            id={`media-description-${index}`}
                            name="description"
                            value={mediaFile.description}
                            onChange={(e) =>
                              handleMediaFileChange(index, e)
                            }
                            rows={2}
                          />
                        </Field>
                        {(mediaFile.type === MediaFileType.VIDEO ||
                          mediaFile.type === MediaFileType.AUDIO) && (
                          <MediaUrlField
                            label="File thumbnail"
                            value={mediaFile.thumbnailUrl || ""}
                            onChange={(url) =>
                              setFormData((prev) => {
                                const newMediaFiles = [...prev.mediaFiles];
                                newMediaFiles[index] = {
                                  ...newMediaFiles[index],
                                  thumbnailUrl: url,
                                };
                                return { ...prev, mediaFiles: newMediaFiles };
                              })
                            }
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default MediaBlogManagement;
