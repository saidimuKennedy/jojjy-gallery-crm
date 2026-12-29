import React, { useState } from "react";
import { normalizeMediaUrl } from "@/lib/media-url";
import { Button, Field, FileDropzone, TextField } from "@/components/ui";

/**
 * Shared media source field: upload from this device (stored via
 * /api/upload/image on Cloudinary) OR paste an external link (Cloudinary URL,
 * Google Drive / Dropbox share links are normalized to direct links). Shows a
 * preview once a value is set. Composes the shared UI primitives so it matches
 * the rest of the CRM.
 */
export default function MediaUrlField({
  label,
  value,
  onChange,
  accept = "image/*",
  hint,
  wide = false,
  compact = false,
  hidePreview = false,
}: {
  label?: string;
  value: string;
  onChange: (url: string) => void;
  accept?: string;
  hint?: string;
  wide?: boolean;
  /** Inline picker used beneath a larger external preview. */
  compact?: boolean;
  /** Omit the built-in thumbnail when the caller renders its own preview. */
  hidePreview?: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const uploadFile = async (file: File) => {
    setError(null);
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload/image", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Upload failed");
      onChange(json.imageUrl as string);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const useLink = () => {
    const { url, error: err } = normalizeMediaUrl(draft);
    if (err || !url) {
      setError(err || "Invalid link.");
      return;
    }
    setError(null);
    onChange(url);
    setDraft("");
  };

  if (compact) {
    return (
      <Field label={label} error={error}>
        <div className="mt-1 space-y-2">
          <div className="flex items-start gap-2">
            <FileDropzone
              compact
              accept={accept}
              busy={uploading}
              className="min-w-0 flex-1"
              onFiles={([file]) => void uploadFile(file)}
              onReject={() => setError("That file type is not allowed here.")}
            >
              <span className="font-medium text-ink-700">
                {value ? "Replace image" : "Upload image"}
              </span>
              <span className="text-xs text-ink-500">
                Drag a file here, or click to browse
              </span>
            </FileDropzone>
            {value && (
              <Button
                variant="ghost"
                className="shrink-0 text-red-600 hover:bg-red-50 hover:text-red-700"
                onClick={() => {
                  setError(null);
                  onChange("");
                }}
              >
                Remove
              </Button>
            )}
          </div>
          <div className="flex items-start gap-2">
            <TextField
              type="url"
              className="min-w-0"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  useLink();
                }
              }}
              placeholder="…or paste an image link"
            />
            <Button variant="secondary" onClick={useLink} className="shrink-0">
              Use link
            </Button>
          </div>
          {hint && <p className="text-xs text-ink-400">{hint}</p>}
        </div>
      </Field>
    );
  }

  return (
    <Field label={label} error={error}>
      {value ? (
        hidePreview ? (
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-xs text-ink-500" title={value}>
              {value}
            </p>
            <Button
              variant="ghost"
              className="shrink-0 text-red-600 hover:bg-red-50 hover:text-red-700"
              onClick={() => {
                setError(null);
                onChange("");
              }}
            >
              Remove
            </Button>
          </div>
        ) : (
          <div className={wide ? "mt-1 space-y-2" : "mt-1 flex items-start gap-3"}>
            <img
              src={value}
              alt=""
              className={
                wide
                  ? "aspect-[16/10] w-full rounded-field border border-border object-cover"
                  : "h-20 w-20 rounded-field border border-border object-cover"
              }
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs text-ink-500" title={value}>
                {value}
              </p>
              <Button
                variant="ghost"
                className="mt-1 px-0 text-red-600 hover:bg-transparent hover:text-red-700"
                onClick={() => {
                  setError(null);
                  onChange("");
                }}
              >
                Remove
              </Button>
            </div>
          </div>
        )
      ) : (
        <div className="mt-1 space-y-2">
          <FileDropzone
            accept={accept}
            busy={uploading}
            onFiles={([file]) => void uploadFile(file)}
            onReject={() => setError("That file type is not allowed here.")}
          >
            <span className="font-medium text-ink-700">
              Drag a file here, or click to upload
            </span>
            <span className="text-xs text-ink-500">From this device</span>
          </FileDropzone>
          <div className="flex gap-2">
            <TextField
              type="url"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  useLink();
                }
              }}
              placeholder="…or paste an image link (Drive, Dropbox, URL)"
            />
            <Button variant="secondary" onClick={useLink} className="shrink-0">
              Use link
            </Button>
          </div>
          <p className="text-xs text-ink-400">
            {hint ||
              "JPEG, PNG, WebP or GIF, max 10MB. Drive and Dropbox share links are converted automatically."}
          </p>
        </div>
      )}
    </Field>
  );
}
