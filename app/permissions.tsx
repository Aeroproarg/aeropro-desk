"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";

// Permisos de la persona que está usando la plataforma (se consultan una vez por carga de página).
// La base de datos es la que de verdad controla; esto solo esconde lo que no puede usar.
export type Permissions = { manage: boolean; remove: boolean };

let cached: Promise<Permissions> | null = null;

function loadPermissions(): Promise<Permissions> {
  cached ??= (async () => {
    const supabase = createClient();
    const [manage, remove] = await Promise.all([
      supabase.rpc("can_manage_records"),
      supabase.rpc("can_delete_records"),
    ]);
    return { manage: manage.data === true, remove: remove.data === true };
  })().catch(() => {
    cached = null;
    return { manage: false, remove: false };
  });
  return cached;
}

export function usePermissions() {
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  useEffect(() => {
    let active = true;
    loadPermissions().then((value) => { if (active) setPermissions(value); });
    return () => { active = false; };
  }, []);
  return permissions;
}

// Muestra su contenido solo si la persona puede hacerlo: "manage" = crear y editar, "remove" = eliminar.
export function Can({ do: action, children, fallback = null }: {
  do: "manage" | "remove";
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const permissions = usePermissions();
  if (!permissions) return null;
  const allowed = action === "manage" ? permissions.manage : permissions.remove;
  return <>{allowed ? children : fallback}</>;
}
