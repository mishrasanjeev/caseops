"use client";

import { Download, Loader2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { apiBlobDataRequest } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/config";
import { fileNameFromDisposition, saveBlob } from "@/lib/download";

// Canvas pages through pdf.js: the app CSP blocks <iframe>/<object> PDF views.
const PdfPages = dynamic(() => import("@/components/drafting/DraftPdfPages"), { ssr: false });

type Loaded = { source: string; file: Blob; fileName: string };

/**
 * Bug-005 (Ram, 2026-12-02): "View" opens a document for review before it is
 * downloaded. The dialog fetches the same server-rendered PDF the download
 * returns, shows every page, and its Download button saves exactly the bytes
 * on screen, so viewing then downloading renders (and verifies) once.
 */
export function PdfPreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  source,
  fallbackFileName,
  testId = "pdf-preview-dialog",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** API path of the PDF, the same one the row's download uses. */
  source: string | null;
  fallbackFileName: string;
  testId?: string;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ source: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open || !source) return;
    const controller = new AbortController();
    void apiBlobDataRequest(source, {
      signal: controller.signal,
      timeoutMs: 60_000,
      maxBytes: 32 * 1024 * 1024,
      headers: { Accept: "application/pdf" },
    })
      .then((response) => {
        const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
        if (type !== "application/pdf") throw new Error("The server did not return a PDF. Try again.");
        if (controller.signal.aborted) return;
        setLoaded({
          source,
          file: response.blob,
          fileName: fileNameFromDisposition(response.headers.get("content-disposition"), fallbackFileName),
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setError({ source, message: apiErrorMessage(caught, "The PDF could not be loaded. Try again.") });
      });
    return () => controller.abort();
  }, [open, source, fallbackFileName, attempt]);

  const current = loaded && loaded.source === source ? loaded : null;
  const failure = error && error.source === source ? error.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setLoaded(null);
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl" data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!current}
            onClick={() => current && saveBlob(current.file, current.fileName)}
            data-testid={`${testId}-download`}
          >
            <Download className="h-4 w-4" aria-hidden />
            Download PDF
          </Button>
          {current ? (
            <span className="text-xs text-[var(--color-mute)]" data-testid={`${testId}-file-name`}>
              {current.fileName}
            </span>
          ) : null}
        </div>
        {failure ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <p>{failure}</p>
            <button
              type="button"
              className="underline"
              onClick={() => {
                setError(null);
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </button>
          </div>
        ) : current ? (
          <PdfPages key={current.source} file={current.file} />
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading PDF preview...
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
