import Link from "next/link";
import { Lock } from "lucide-react";
import { createClient } from "@/utils/supabase/server";

// Para pantallas de crear/editar: si la persona no tiene permiso, en vez del formulario ve un aviso.
export default async function RequirePermission({ need = "manage", children }: {
  need?: "manage" | "remove";
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data } = await supabase.rpc(need === "manage" ? "can_manage_records" : "can_delete_records");
  if (data === true) return <>{children}</>;
  return (
    <main className="min-h-screen bg-[#050607] text-white">
      <div className="mx-auto max-w-xl px-5 py-16 text-center">
        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F12] text-zinc-400">
          <Lock size={20} />
        </div>
        <h1 className="text-lg font-semibold">No tenés permiso para esta pantalla</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Crear y editar lo hacen Coordinación, Administración y Responsable de proyecto, o quien tenga ese permiso en su ficha de Usuarios.
        </p>
        <Link href="/" className="mt-6 inline-flex h-10 items-center rounded-lg border border-white/10 px-4 text-sm text-zinc-300 hover:bg-white/5 hover:text-white">
          Volver al inicio
        </Link>
      </div>
    </main>
  );
}
