"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, UserRoundPlus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { usePermissions } from "@/app/permissions";
import { fromLocalInput, toLocalInput } from "@/app/calendario/calendar-utils";
import type { EditorOption } from "@/utils/editors";

// Asignar o cambiar el editor de una pieza antes de que empiece la edición.
// No cambia el estado: cuando el material está listo, la pieza aparece en Edición con este editor ya elegido.

const PRE_EDIT = ["DEFINED", "PENDING_MATERIAL", "READY_POST"];

export function EditorSelectOptions({ editors }: { editors: EditorOption[] }) {
  const team = editors.filter((e) => e.isEditor);
  const rest = editors.filter((e) => !e.isEditor);
  if (!team.length || !rest.length) return <>{editors.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</>;
  return (
    <>
      <optgroup label="Edición">{team.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</optgroup>
      <optgroup label="Resto del equipo">{rest.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</optgroup>
    </>
  );
}

const fieldClass =
  "w-full rounded-lg border border-white/10 bg-[#050607] px-3 py-2 text-sm text-white outline-none transition focus:border-[#20A4DD]";

export default function PieceEditorPicker({
  pieceId, status, editorId, editorName, targetFirstCutAt, editors, compact = false,
}: {
  pieceId: string;
  status: string;
  editorId: string | null;
  editorName?: string | null;
  targetFirstCutAt: string | null;
  editors: EditorOption[];
  compact?: boolean;
}) {
  const router = useRouter();
  const permissions = usePermissions();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(editorId ?? "");
  const [firstCut, setFirstCut] = useState(toLocalInput(targetFirstCutAt));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const currentName = editorName ?? editors.find((e) => e.id === editorId)?.name ?? null;
  const editable = PRE_EDIT.includes(status) && permissions?.manage === true;

  async function save() {
    setError("");
    if (selected && !firstCut) return setError("Poné la fecha objetivo del primer corte.");
    setSaving(true);
    const { data, error: updateError } = await createClient()
      .from("deliverables")
      .update({
        editor_user_id: selected || null,
        target_first_cut_at: selected && firstCut ? fromLocalInput(firstCut) : null,
      })
      .eq("id", pieceId)
      .in("status", PRE_EDIT)
      .select("id");
    setSaving(false);
    if (updateError) {
      setError(updateError.message.includes("row-level security") ? "No tenés permiso para asignar editores." : "No se pudo guardar.");
      return;
    }
    if (!data?.length) {
      setError("La pieza cambió de estado. Refrescá la página.");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <div className={compact ? "" : "flex flex-wrap items-center gap-3"}>
        <span className={`text-xs ${currentName ? "text-zinc-300" : "text-zinc-600"}`}>{currentName ?? "Sin editor"}</span>
        {editable ? (
          <button type="button" onClick={() => setOpen(true)}
            className={`${compact ? "mt-1 flex" : "inline-flex"} items-center gap-1.5 text-xs font-medium text-[#45B8E8] transition hover:text-white`}>
            {currentName ? <Pencil size={12} /> : <UserRoundPlus size={13} />}
            {currentName ? "Cambiar" : "Asignar editor"}
          </button>
        ) : (
          !compact && PRE_EDIT.includes(status) === false && <span className="text-xs text-zinc-600">En edición: se cambia desde Edición o “Editar pieza”.</span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-white/10 bg-[#080A0C] p-3">
      <label className="block text-[11px] text-zinc-500">
        Editor
        <select value={selected} onChange={(e) => setSelected(e.target.value)} className={`${fieldClass} mt-1`}>
          <option value="">Sin editor</option>
          <EditorSelectOptions editors={editors} />
        </select>
      </label>
      {selected && (
        <label className="block text-[11px] text-zinc-500">
          Primer corte objetivo
          <input type="datetime-local" value={firstCut} onChange={(e) => setFirstCut(e.target.value)} className={`${fieldClass} mt-1`} />
        </label>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={saving}
          className="rounded-lg bg-[#20A4DD] px-3 py-1.5 text-xs font-semibold text-black transition hover:brightness-110 disabled:opacity-50">
          {saving ? "Guardando..." : "Guardar"}
        </button>
        <button type="button" onClick={() => { setOpen(false); setError(""); setSelected(editorId ?? ""); }}
          className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-400 hover:text-white">
          Cancelar
        </button>
      </div>
    </div>
  );
}
