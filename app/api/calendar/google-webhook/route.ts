import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { pullFromGoogle } from "@/utils/calendar-pull";

// Google avisa acá cada vez que cambia algo en el calendario "AeroPro Desk".
// El aviso no trae datos: solo dispara la lectura de cambios.
function tokenMatches(received: string | null) {
  const expected = process.env.CALENDAR_SYNC_SECRET;
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!tokenMatches(request.headers.get("x-goog-channel-token"))) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  // "sync" es el primer aviso de prueba que manda Google al crear el canal.
  if (request.headers.get("x-goog-resource-state") === "sync") return new NextResponse(null, { status: 200 });
  await pullFromGoogle();
  return new NextResponse(null, { status: 200 });
}
