import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { googleCalendarConfigured } from "@/utils/google-calendar";
import { pullFromGoogle } from "@/utils/calendar-pull";

// Trae los cambios de Google y renueva el aviso de Google. Lo llama Supabase cada hora (pg_cron).
function secretMatches(received: string | null) {
  const expected = process.env.CALENDAR_SYNC_SECRET;
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!secretMatches(request.headers.get("x-calendar-sync-secret"))) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  if (!googleCalendarConfigured()) {
    return NextResponse.json({ error: "Google Calendar todavía no está configurado." }, { status: 503 });
  }
  const result = await pullFromGoogle({ renewWatch: true });
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
