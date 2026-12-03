"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

// Campanita con el globito de avisos sin leer. Se actualiza sola cada minuto y al cambiar de pantalla.

type Notice = { id: string; message: string; link: string | null; created_at: string; read_at: string | null };

const REFRESH_MS = 60_000;

export function timeAgo(value: string) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "ayer" : `hace ${days} días`;
}

export default function NotificationsBell() {
  const pathname = usePathname();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notice[]>([]);

  const refresh = useCallback(async () => {
    const supabase = createClient();
    const [count, latest] = await Promise.all([
      supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
      supabase.from("notifications").select("id,message,link,created_at,read_at").order("created_at", { ascending: false }).limit(8),
    ]);
    if (!count.error) setUnread(count.count ?? 0);
    if (!latest.error) setItems((latest.data ?? []) as Notice[]);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh, pathname]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  async function markRead(ids: string[] | null) {
    await createClient().rpc("mark_notifications_read", { p_ids: ids });
    await refresh();
  }

  async function openNotice(notice: Notice) {
    if (!notice.read_at) await markRead([notice.id]);
    setOpen(false);
    if (notice.link) router.push(notice.link);
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((value) => !value); void refresh(); }}
        aria-label={unread ? `Avisos: ${unread} sin leer` : "Avisos"}
        title="Avisos"
        className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition ${
          open || pathname === "/notificaciones" ? "bg-[#20A4DD]/10 text-[#45B8E8]" : "text-zinc-400 hover:bg-white/5 hover:text-white"
        }`}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-40 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-white/10 bg-[#0B0F12] text-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <p className="text-sm font-semibold">Avisos</p>
            {unread > 0 && (
              <button type="button" onClick={() => markRead(null)} className="text-xs text-[#45B8E8] hover:text-white">
                Marcar todo como leído
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-zinc-500">No tenés avisos.</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-white/5 overflow-y-auto">
              {items.map((notice) => (
                <li key={notice.id}>
                  <button type="button" onClick={() => openNotice(notice)}
                    className={`flex w-full gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03] ${notice.read_at ? "opacity-60" : ""}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${notice.read_at ? "bg-transparent" : "bg-[#20A4DD]"}`} />
                    <span className="min-w-0">
                      <span className="block text-sm leading-5 text-zinc-200">{notice.message}</span>
                      <span className="mt-0.5 block text-[11px] text-zinc-600">{timeAgo(notice.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Link href="/notificaciones" className="block border-t border-white/10 px-4 py-2.5 text-center text-xs text-zinc-400 hover:bg-white/5 hover:text-white">
            Ver todos los avisos
          </Link>
        </div>
      )}
    </div>
  );
}
