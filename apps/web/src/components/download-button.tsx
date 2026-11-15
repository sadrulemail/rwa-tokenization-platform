"use client";

import { Download } from "lucide-react";
import { useState } from "react";

import { apiDownload } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useToast } from "./toaster";
import { Button } from "./ui";

/** Downloads a CSV from an authenticated API route. Staff exports are recorded in the audit trail. */
export function DownloadButton({
  path,
  fileName,
  label = "Export CSV",
  variant = "secondary",
  disabled,
}: {
  path: string;
  fileName: string;
  label?: string;
  variant?: "secondary" | "primary" | "accent";
  disabled?: boolean;
}) {
  const { token } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant={variant}
      loading={busy}
      disabled={disabled}
      onClick={() => {
        setBusy(true);
        apiDownload(path, token, fileName)
          .catch((error: Error) => toast.push({ tone: "error", title: "Export failed", body: error.message }))
          .finally(() => setBusy(false));
      }}
    >
      {!busy && <Download className="h-4 w-4" aria-hidden />}
      {label}
    </Button>
  );
}
