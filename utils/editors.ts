import type { SupabaseClient } from "@supabase/supabase-js";

// Personas activas para asignar como editor de una pieza: primero quienes tienen rol Edición o Freelance.
export type EditorOption = { id: string; name: string; isEditor: boolean };

export async function loadEditorOptions(supabase: SupabaseClient): Promise<EditorOption[]> {
  const [people, roles] = await Promise.all([
    supabase.from("profiles").select("id,full_name").eq("status", "ACTIVE").order("full_name"),
    supabase.from("user_roles").select("user_id, roles ( name )"),
  ]);
  const editors = new Set(
    ((roles.data ?? []) as { user_id: string; roles: unknown }[])
      .filter((row) => {
        const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
        const name = role && typeof role === "object" ? (role as { name?: string }).name : undefined;
        return name === "EDITOR" || name === "FREELANCE";
      })
      .map((row) => row.user_id)
  );
  return ((people.data ?? []) as { id: string; full_name: string }[])
    .map((p) => ({ id: p.id, name: p.full_name, isEditor: editors.has(p.id) }))
    .sort((a, b) => Number(b.isEditor) - Number(a.isEditor) || a.name.localeCompare(b.name, "es"));
}
