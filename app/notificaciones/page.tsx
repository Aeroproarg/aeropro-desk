import Link from "next/link";
import { redirect } from "next/navigation";
import { Bell } from "lucide-react";
import { createClient } from "@/utils/supabase/server";
import { MarkAllRead } from "./mark-all-read";

// Todos mis avisos (los últimos 100).
export default async function NotificationsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data } = await supabase
    .from("notifications")
    .select("id,message,link,created_at,read_at")
    .order("created_at", { ascending: false })
    .limit(100);
  const items = data ?? [];
  const unread = items.filter((item) => !item.read_at).length;
  const dateFormat = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires",
  });

  return (
    <main className="min-h-screen bg-[#050607] text-white">
      <div className="mx-auto max-w-3xl px-5 py-8 md:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#20A4DD]/20 bg-[#20A4DD]/10 text-[#45B8E8]">
              <Bell size={21} />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Avisos</h1>
              <p className="mt-1 text-sm text-zinc-500">
                {unread ? `${unread} sin leer` : "Estás al día"} · El resumen por mail se configura en <Link href="/perfil" className="underline">Mi perfil</Link>.
              </p>
            </div>
          </div>
          {unread > 0 && <MarkAllRead />}
        </div>

        {items.length === 0 ? (
          <p className="rounded-xl border border-white/10 bg-[#0B0F12] p-6 text-sm text-zinc-500">Todavía no tenés avisos.</p>
        ) : (
          <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10 bg-[#0B0F12]">
            {items.map((item) => {
              const body = (
                <span className="flex gap-3">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.read_at ? "bg-transparent" : "bg-[#20A4DD]"}`} />
                  <span className="min-w-0">
                    <span className="block text-sm text-zinc-200">{item.message}</span>
                    <span className="mt-0.5 block text-xs text-zinc-600">{dateFormat.format(new Date(item.created_at))}</span>
                  </span>
                </span>
              );
              return (
                <li key={item.id} className={item.read_at ? "opacity-60" : ""}>
                  {item.link ? (
                    <Link href={item.link} className="block px-5 py-3 transition hover:bg-white/[0.02]">{body}</Link>
                  ) : (
                    <div className="px-5 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
