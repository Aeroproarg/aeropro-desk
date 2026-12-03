import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/utils/supabase/admin";

// Resumen diario por mail. Lo llama Supabase una vez por día (pg_cron) con NOTIFICATIONS_CRON_SECRET.
// 1) Crea los recordatorios de piezas que vencen en 48 h. 2) Junta, por persona, los avisos sin leer
// que todavía no se mandaron. 3) Manda un mail por persona con Resend. 4) Los marca como enviados.
// Variables en Netlify: RESEND_API_KEY, NOTIFICATIONS_CRON_SECRET (y opcional NOTIFICATIONS_FROM).

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://aeroprodesk.netlify.app";
const FROM = process.env.NOTIFICATIONS_FROM || "AeroPro Desk <notificaciones@aeropro.com.ar>";

function secretMatches(received: string | null) {
  const expected = process.env.NOTIFICATIONS_CRON_SECRET;
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function emailHtml(name: string, items: { message: string; link: string | null }[]) {
  const rows = items.map((item) => {
    const text = escapeHtml(item.message);
    const body = item.link ? `<a href="${SITE_URL}${item.link}" style="color:#0b6f9c;text-decoration:none">${text}</a>` : text;
    return `<li style="margin:0 0 10px">${body}</li>`;
  }).join("");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1d2125;max-width:560px">
  <p>Hola ${escapeHtml(name.split(" ")[0] || name)},</p>
  <p>Esto es lo nuevo en AeroPro Desk que todavía no viste:</p>
  <ul style="padding-left:18px">${rows}</ul>
  <p><a href="${SITE_URL}/notificaciones" style="display:inline-block;background:#20A4DD;color:#000;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Ver en la plataforma</a></p>
  <p style="color:#8a9096;font-size:12px">Podés dejar de recibir este resumen desde Mi perfil.</p>
</div>`;
}

export async function POST(request: Request) {
  if (!secretMatches(request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json({ error: "Falta RESEND_API_KEY." }, { status: 503 });
  }

  const admin = createAdminClient();
  await admin.rpc("generate_deadline_reminders");

  const { data: pending, error } = await admin
    .from("notifications")
    .select("id,user_id,message,link,created_at")
    .is("read_at", null)
    .is("emailed_at", null)
    .order("created_at", { ascending: true })
    .limit(2000);
  if (error) return NextResponse.json({ error: "No se pudieron leer los avisos." }, { status: 500 });

  const byUser = new Map<string, { id: string; message: string; link: string | null }[]>();
  for (const row of pending ?? []) {
    byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  }

  let sent = 0;
  let skipped = 0;
  const failed: string[] = [];
  for (const [userId, items] of byUser) {
    const ids = items.map((item) => item.id);
    const { data: profile } = await admin.from("profiles").select("full_name,status,email_digest").eq("id", userId).maybeSingle();
    const { data: auth } = await admin.auth.admin.getUserById(userId);
    const email = auth?.user?.email ?? "";
    const canReceive = profile?.status === "ACTIVE" && profile.email_digest !== false
      && auth?.user?.app_metadata?.platform_access !== false && email && !email.endsWith("@sin-acceso.aeropro.com.ar");

    if (canReceive) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM,
          to: [email],
          subject: items.length === 1 ? "AeroPro Desk: 1 aviso nuevo" : `AeroPro Desk: ${items.length} avisos nuevos`,
          html: emailHtml(profile?.full_name ?? "", items.slice(0, 30)),
        }),
      });
      if (!response.ok) {
        failed.push(`${email}: ${response.status}`);
        continue; // se reintenta mañana
      }
      sent += 1;
    } else {
      skipped += 1;
    }
    await admin.from("notifications").update({ emailed_at: new Date().toISOString() }).in("id", ids);
  }

  return NextResponse.json({ sent, skipped, failed });
}
