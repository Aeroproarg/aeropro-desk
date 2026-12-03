import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  listEventChanges, stopChannel, SyncTokenExpired, watchCalendar, type GoogleEvent,
} from "@/utils/google-calendar";

// Vuelta del calendario: trae de Google lo que cambió y lo aplica en la plataforma.
// Reglas: gana el último cambio; producción borrada en Google se vuelve a crear; reunión borrada en
// Google se borra en la plataforma; evento nuevo hecho en Google entra como reunión.

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://aeroprodesk.netlify.app";
const CLOSED_PRODUCTION = ["CANCELLED", "NOT_COMPLETED"];
const RENEW_BEFORE_MS = 2 * 24 * 3600_000;
const IMPORT_FROM_MS = 24 * 3600_000; // no se importan eventos viejos (más de un día atrás)

type Admin = ReturnType<typeof createAdminClient>;

function toIso(value?: { dateTime?: string; date?: string }) {
  if (!value) return null;
  if (value.dateTime) return new Date(value.dateTime).toISOString();
  if (value.date) return new Date(`${value.date}T00:00:00-03:00`).toISOString(); // evento de día completo
  return null;
}

async function queue(admin: Admin, kind: "production" | "event", id: string) {
  await admin.from("calendar_sync_queue").insert({ entity_type: kind, entity_id: id });
}

async function platformIsNewer(admin: Admin, kind: "production" | "event", id: string, googleUpdated: string) {
  const { data } = await admin.rpc("calendar_last_platform_change", { p_kind: kind, p_id: id });
  return typeof data === "string" && new Date(data).getTime() > new Date(googleUpdated).getTime();
}

async function applyItem(admin: Admin, item: GoogleEvent) {
  if (item.recurrence || item.recurringEventId) return "skip-recurring";
  const props = item.extendedProperties?.private ?? {};
  let kind = props.aeroproKind as "production" | "event" | undefined;
  let id = props.aeroproId;

  if (!kind || !id) {
    const { data: imported } = await admin.from("events").select("id").eq("google_event_id", item.id).maybeSingle();
    if (imported) {
      kind = "event";
      id = imported.id;
    }
  }

  const start = toIso(item.start);
  const end = toIso(item.end) ?? start;

  // Evento nuevo, creado directo en Google.
  if (!kind || !id) {
    if (item.status === "cancelled" || !start) return "skip";
    if (new Date(start).getTime() < Date.now() - IMPORT_FROM_MS) return "skip-old";
    await admin.rpc("import_google_event", {
      p_google_id: item.id, p_title: item.summary ?? "", p_start: start, p_end: end,
      p_location: item.location ?? null, p_description: item.description ?? null, p_etag: item.etag,
    });
    return "imported";
  }

  if (kind === "production") {
    const { data: production } = await admin.from("productions").select("id,status,start_at,google_etag").eq("id", id).maybeSingle();
    if (!production) return "skip";
    if (item.status === "cancelled") {
      // Las producciones solo se cancelan desde la plataforma: se vuelve a crear en Google.
      if (production.start_at && !CLOSED_PRODUCTION.includes(production.status)) await queue(admin, "production", id);
      return "restored";
    }
    if (item.etag === production.google_etag || !start) return "same";
    if (await platformIsNewer(admin, "production", id, item.updated)) {
      await queue(admin, "production", id);
      return "platform-wins";
    }
    await admin.rpc("apply_google_production", {
      p_id: id, p_name: (item.summary ?? "").replace(/^🎬\s*/u, ""), p_start: start, p_end: end,
      p_location: item.location ?? null, p_etag: item.etag,
    });
    return "applied";
  }

  const { data: event } = await admin.from("events").select("id,status,google_etag").eq("id", id).maybeSingle();
  if (!event) return "skip";
  if (item.status === "cancelled") {
    if (event.status === "CANCELLED") return "same";
    await admin.rpc("delete_event_from_google", { p_id: id });
    return "deleted";
  }
  if (item.etag === event.google_etag || !start) return "same";
  if (await platformIsNewer(admin, "event", id, item.updated)) {
    await queue(admin, "event", id);
    return "platform-wins";
  }
  await admin.rpc("apply_google_event", {
    p_id: id, p_title: item.summary ?? "", p_start: start, p_end: end, p_location: item.location ?? null, p_etag: item.etag,
  });
  return "applied";
}

// Mantiene vivo el aviso de Google (dura 7 días): lo renueva cuando le quedan menos de 2.
async function ensureWatch(admin: Admin, state: Record<string, any>) {
  const expires = state.channel_expires_at ? new Date(state.channel_expires_at).getTime() : 0;
  if (expires - Date.now() > RENEW_BEFORE_MS) return;
  const secret = process.env.CALENDAR_SYNC_SECRET;
  if (!secret) return;
  const channelId = randomUUID();
  const watch = await watchCalendar(channelId, `${SITE_URL}/api/calendar/google-webhook`, secret);
  if (state.channel_id && state.channel_resource_id) await stopChannel(state.channel_id, state.channel_resource_id);
  await admin.from("calendar_google_state").update({
    channel_id: channelId, channel_resource_id: watch.resourceId, channel_expires_at: watch.expiresAt,
  }).eq("id", true);
}

export async function pullFromGoogle(options: { renewWatch?: boolean } = {}) {
  const admin = createAdminClient();
  const { data: state } = await admin.from("calendar_google_state").select("*").eq("id", true).single();
  const counts: Record<string, number> = {};
  try {
    let changes;
    try {
      changes = await listEventChanges(state?.sync_token ?? null);
    } catch (err) {
      if (!(err instanceof SyncTokenExpired)) throw err;
      changes = await listEventChanges(null);
    }
    for (const item of changes.items) {
      const result = await applyItem(admin, item);
      counts[result] = (counts[result] ?? 0) + 1;
    }
    await admin.from("calendar_google_state").update({
      sync_token: changes.nextSyncToken || state?.sync_token, last_pull_at: new Date().toISOString(), last_error: null,
    }).eq("id", true);
    if (options.renewWatch) await ensureWatch(admin, state ?? {});
    return { ok: true, counts };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    await admin.from("calendar_google_state").update({ last_error: message.slice(0, 500) }).eq("id", true);
    return { ok: false, error: message, counts };
  }
}
