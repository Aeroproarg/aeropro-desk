"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";

export function MarkAllRead() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy}
      onClick={async () => {
        setBusy(true);
        await createClient().rpc("mark_notifications_read", { p_ids: null });
        router.refresh();
        setBusy(false);
      }}
      className="h-9 rounded-lg border border-white/10 px-3 text-sm text-zinc-300 transition hover:bg-white/5 hover:text-white disabled:opacity-50">
      Marcar todo como leído
    </button>
  );
}
