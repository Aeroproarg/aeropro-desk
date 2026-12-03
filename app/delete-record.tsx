"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { usePermissions } from "@/app/permissions";

// Botón "Eliminar" para fichas y pantallas de edición.
// La base decide (record_delete_check / delete_record): si el registro tiene contenido no se borra
// y se ofrece cancelarlo o archivarlo. Nada del NAS se toca. Todo queda en Actividad.

export type DeletableKind = "client" | "project" | "request" | "job" | "piece" | "production";

const CONFIG: Record<DeletableKind, {
  noun: string; table: string; cancelStatus: string; cancelLabel: string; cancelDone: string;
}> = {
  client: { noun: "el cliente", table: "clients", cancelStatus: "INACTIVE", cancelLabel: "Desactivar cliente", cancelDone: "inactivo" },
  project: { noun: "el proyecto", table: "projects", cancelStatus: "CLOSED", cancelLabel: "Cerrar proyecto", cancelDone: "cerrado" },
  request: { noun: "la solicitud", table: "requests", cancelStatus: "CANCELLED", cancelLabel: "Cancelar solicitud", cancelDone: "cancelada" },
  job: { noun: "el trabajo", table: "jobs", cancelStatus: "CANCELLED", cancelLabel: "Cancelar trabajo", cancelDone: "cancelado" },
  piece: { noun: "la pieza", table: "deliverables", cancelStatus: "OUT_OF_SCOPE", cancelLabel: "Marcar fuera de alcance", cancelDone: "fuera de alcance" },
  production: { noun: "la producción", table: "productions", cancelStatus: "CANCELLED", cancelLabel: "Cancelar producción", cancelDone: "cancelada" },
};

type Check = { can_delete: boolean; blockers: string[]; removes: string[] };

function message(error: unknown, fallback: string) {
  const text = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "";
  return text.startsWith("No ") || text.startsWith("El ") || text.startsWith("La ") ? text : fallback;
}

export default function DeleteRecord({
  kind, id, name, status, redirectTo, compact = false,
}: {
  kind: DeletableKind;
  id: string;
  name: string;
  status?: string | null;
  redirectTo: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const permissions = usePermissions();
  const config = CONFIG[kind];
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setOpen(true);
    setCheck(null);
    setError("");
    const { data, error: checkError } = await createClient().rpc("record_delete_check", { p_kind: kind, p_id: id });
    if (checkError) setError(message(checkError, "No se pudo revisar si se puede eliminar."));
    else setCheck(data as Check);
  }

  async function remove() {
    setBusy(true);
    setError("");
    const { error: deleteError } = await createClient().rpc("delete_record", { p_kind: kind, p_id: id });
    if (deleteError) {
      setError(message(deleteError, "No se pudo eliminar."));
      setBusy(false);
      return;
    }
    router.push(redirectTo);
    router.refresh();
  }

  async function cancelInstead() {
    setBusy(true);
    setError("");
    const { data, error: updateError } = await createClient()
      .from(config.table)
      .update({ status: config.cancelStatus })
      .eq("id", id)
      .select("id");
    setBusy(false);
    if (updateError || !data?.length) {
      setError(updateError ? `No se pudo cambiar el estado. ${updateError.message}` : "No tenés permiso para cambiar el estado.");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  const alreadyCancelled = status === config.cancelStatus;

  // Solo lo ve quien puede eliminar.
  if (!permissions?.remove) return null;

  return (
    <>
      <button type="button" onClick={start}
        className={compact
          ? "inline-flex items-center gap-1.5 text-xs text-red-300/80 transition hover:text-red-300"
          : "flex h-10 items-center justify-center gap-2 rounded-lg border border-red-900/50 px-4 text-sm text-red-300 transition hover:bg-red-950/30"}>
        <Trash2 size={compact ? 13 : 15} /> Eliminar
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-white/10 bg-[#0B0F12] text-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div>
                <p className="text-sm font-semibold">Eliminar {config.noun}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{name}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="text-zinc-500 hover:text-white">
                <X size={17} />
              </button>
            </div>

            <div className="space-y-4 px-5 py-5 text-sm">
              {!check && !error && <p className="text-zinc-500">Revisando...</p>}

              {check && !check.can_delete && (
                <p className="text-zinc-300">Tu rol no puede eliminar registros.</p>
              )}

              {check && check.can_delete && check.blockers.length > 0 && (
                <>
                  <div className="flex gap-3 rounded-lg border border-amber-900/50 bg-amber-950/20 p-3 text-amber-200">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                    <div>
                      <p>No se puede eliminar porque tiene contenido:</p>
                      <ul className="mt-1 list-disc pl-5 text-xs">
                        {check.blockers.map((b) => <li key={b}>{b}</li>)}
                      </ul>
                    </div>
                  </div>
                  {alreadyCancelled ? (
                    <p className="text-xs text-zinc-500">Ya figura como {config.cancelDone}.</p>
                  ) : (
                    <p className="text-xs text-zinc-500">En su lugar podés dejarlo {config.cancelDone}: no se borra nada y deja de aparecer como activo.</p>
                  )}
                </>
              )}

              {check && check.can_delete && check.blockers.length === 0 && (
                <>
                  <p className="text-zinc-300">Se va a eliminar {config.noun} <span className="font-medium text-white">{name}</span>. No se puede deshacer.</p>
                  {check.removes.length > 0 && (
                    <div className="text-xs text-zinc-500">
                      También se borra:
                      <ul className="mt-1 list-disc pl-5">{check.removes.map((r) => <li key={r}>{r}</li>)}</ul>
                    </div>
                  )}
                  <p className="text-xs text-zinc-600">El material del NAS no se toca. Queda registrado en Actividad.</p>
                </>
              )}

              {error && <p className="rounded-lg border border-red-900/50 bg-red-950/30 px-3 py-2 text-xs text-red-300">{error}</p>}
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 bg-[#080A0C] px-5 py-3">
              <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg border border-white/10 px-3 text-sm text-zinc-400 hover:text-white">
                Volver
              </button>
              {check?.can_delete && check.blockers.length > 0 && !alreadyCancelled && (
                <button type="button" onClick={cancelInstead} disabled={busy}
                  className="h-9 rounded-lg bg-[#20A4DD] px-3 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-50">
                  {busy ? "Guardando..." : config.cancelLabel}
                </button>
              )}
              {check?.can_delete && check.blockers.length === 0 && (
                <button type="button" onClick={remove} disabled={busy}
                  className="h-9 rounded-lg bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">
                  {busy ? "Eliminando..." : "Eliminar definitivamente"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
