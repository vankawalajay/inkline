"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatementImport } from "@/components/statement-import";

/**
 * "Import statement" at the top of Transactions: a button that opens the
 * importer in place (full width, beside "+ Add transaction" when closed),
 * and refreshes the list once something has been imported.
 */
export function ImportStatementToggle() {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)} className="w-fit inline-flex items-center gap-1.5">
        <Upload size={14} aria-hidden="true" />
        Import statement
      </Button>
    );
  }

  return <StatementImport className="basis-full" onClose={() => setOpen(false)} onImported={() => {
        void refreshAllPages();
        router.refresh();
      }} />;
}
