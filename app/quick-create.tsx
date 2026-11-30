"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

// Alta rápida sin salir del formulario: cliente, proyecto y trabajo.
// Lo que se crea queda con la persona actual como responsable y se puede completar después en su ficha.

type Option = { id: string; name: string };
export type ProjectOption = Option & { client_id: string };
export type JobOption = Option & { project_id: string };

const fieldClass =
  "w-full rounded-lg border border-white/10 bg-[#050607] px-3 py-2.5 text-sm text-white outline-none transition focus:border-[#20A4DD]";
const boxClass = "mt-3 space-y-3 rounded-lg border border-[#20A4DD]/25 bg-[#20A4DD]/[0.04] p-4";

async function currentUserId() {
  const { data: { user } } = await createClient().auth.getUser();
  if (!user) throw new Error("Tu sesión venció. Volvé a ingresar.");
  return user.id;
}

function errorText(error: unknown, fallback: string) {
  const message = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "";
  if (message.includes("row-level security")) return "No tenés permiso para crear esto.";
  if (message.includes("duplicate")) return "Ya existe uno con ese nombre.";
  return message && !message.includes("violates") ? message : fallback;
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#45B8E8] transition hover:text-white">
      <Plus size={13} /> {label}
    </button>
  );
}

function Actions({ saving, onSave, onCancel, label }: { saving: boolean; onSave: () => void; onCancel: () => void; label: string }) {
  return (
    <div className="flex gap-2">
      <button type="button" onClick={onSave} disabled={saving}
        className="rounded-lg bg-[#20A4DD] px-3 py-2 text-xs font-semibold text-black transition hover:brightness-110 disabled:opacity-50">
        {saving ? "Creando..." : label}
      </button>
      <button type="button" onClick={onCancel} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-400 hover:text-white">
        Cancelar
      </button>
    </div>
  );
}

function useCategories(table: "project_categories" | "job_categories") {
  const [categories, setCategories] = useState<Option[]>([]);
  useEffect(() => {
    createClient().from(table).select("id,name").order("name").then(({ data }) => setCategories((data ?? []) as Option[]));
  }, [table]);
  return categories;
}

export function QuickCreateClient({ onCreated, onCancel }: { onCreated: (client: Option) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!name.trim()) return setError("Escribí el nombre del cliente.");
    setSaving(true);
    setError("");
    try {
      const userId = await currentUserId();
      const { data, error: insertError } = await createClient()
        .from("clients")
        .insert({ name: name.trim(), main_responsible_user_id: userId, status: "ACTIVE" })
        .select("id,name")
        .single();
      if (insertError || !data) throw insertError ?? new Error();
      onCreated(data as Option);
    } catch (err) {
      setError(errorText(err, "No se pudo crear el cliente."));
      setSaving(false);
    }
  }

  return (
    <div className={boxClass}>
      <p className="text-xs font-medium text-zinc-300">Nuevo cliente</p>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del cliente" className={fieldClass} />
      <p className="text-[11px] text-zinc-600">Después podés completar sus datos desde Clientes.</p>
      {error && <p className="text-xs text-red-300">{error}</p>}
      <Actions saving={saving} onSave={save} onCancel={onCancel} label="Crear cliente" />
    </div>
  );
}

export function QuickCreateProject({ clientId, clientName, onCreated, onCancel }: {
  clientId: string; clientName?: string; onCreated: (project: ProjectOption) => void; onCancel: () => void;
}) {
  const categories = useCategories("project_categories");
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!name.trim()) return setError("Escribí el nombre del proyecto.");
    if (!categoryId) return setError("Elegí una categoría.");
    setSaving(true);
    setError("");
    try {
      const userId = await currentUserId();
      const { data, error: insertError } = await createClient()
        .from("projects")
        .insert({ client_id: clientId, name: name.trim(), main_responsible_user_id: userId, category_id: categoryId, status: "ACTIVE" })
        .select("id,name,client_id")
        .single();
      if (insertError || !data) throw insertError ?? new Error();
      onCreated(data as ProjectOption);
    } catch (err) {
      setError(errorText(err, "No se pudo crear el proyecto."));
      setSaving(false);
    }
  }

  return (
    <div className={boxClass}>
      <p className="text-xs font-medium text-zinc-300">Nuevo proyecto{clientName ? ` de ${clientName}` : ""}</p>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del proyecto" className={fieldClass} />
      <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={fieldClass}>
        <option value="">Categoría del proyecto</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {error && <p className="text-xs text-red-300">{error}</p>}
      <Actions saving={saving} onSave={save} onCancel={onCancel} label="Crear proyecto" />
    </div>
  );
}

const NEW_PROJECT = "__new__";

export function QuickCreateJob({ clientId, clientName, projects, onCreated, onCancel }: {
  clientId: string; clientName?: string; projects: ProjectOption[];
  onCreated: (job: JobOption, project?: ProjectOption) => void; onCancel: () => void;
}) {
  const jobCategories = useCategories("job_categories");
  const projectCategories = useCategories("project_categories");
  const clientProjects = useMemo(() => projects.filter((p) => p.client_id === clientId), [projects, clientId]);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [projectId, setProjectId] = useState(clientProjects.length === 1 ? clientProjects[0].id : clientProjects.length ? "" : NEW_PROJECT);
  const [projectName, setProjectName] = useState("");
  const [projectCategoryId, setProjectCategoryId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!name.trim()) return setError("Escribí el nombre del trabajo.");
    if (!categoryId) return setError("Elegí la categoría del trabajo.");
    if (!projectId) return setError("Elegí el proyecto.");
    if (projectId === NEW_PROJECT && !projectName.trim()) return setError("Escribí el nombre del proyecto nuevo.");
    if (projectId === NEW_PROJECT && !projectCategoryId) return setError("Elegí la categoría del proyecto nuevo.");
    setSaving(true);
    setError("");
    const supabase = createClient();
    try {
      const userId = await currentUserId();
      let project: ProjectOption | undefined;
      let targetProject = projectId;
      if (projectId === NEW_PROJECT) {
        const { data, error: projectError } = await supabase
          .from("projects")
          .insert({ client_id: clientId, name: projectName.trim(), main_responsible_user_id: userId, category_id: projectCategoryId, status: "ACTIVE" })
          .select("id,name,client_id")
          .single();
        if (projectError || !data) throw projectError ?? new Error();
        project = data as ProjectOption;
        targetProject = project.id;
        setProjectId(project.id); // si el trabajo falla, no se vuelve a crear el proyecto
      }
      const { data, error: jobError } = await supabase
        .from("jobs")
        .insert({
          name: name.trim(), project_id: targetProject, category_id: categoryId,
          responsible_user_id: userId, status: "PENDING_PLANNING", original_brief: "",
        })
        .select("id,name,project_id")
        .single();
      if (jobError || !data) throw jobError ?? new Error();
      onCreated(data as JobOption, project);
    } catch (err) {
      setError(errorText(err, "No se pudo crear el trabajo."));
      setSaving(false);
    }
  }

  return (
    <div className={boxClass}>
      <p className="text-xs font-medium text-zinc-300">Nuevo trabajo{clientName ? ` para ${clientName}` : ""}</p>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del trabajo (ej. Reels noviembre)" className={fieldClass} />
      <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={fieldClass}>
        <option value="">Categoría del trabajo</option>
        {jobCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={fieldClass}>
        <option value="">Proyecto</option>
        {clientProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value={NEW_PROJECT}>+ Proyecto nuevo</option>
      </select>
      {projectId === NEW_PROJECT && (
        <div className="grid gap-3 sm:grid-cols-2">
          <input value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Nombre del proyecto" className={fieldClass} />
          <select value={projectCategoryId} onChange={(e) => setProjectCategoryId(e.target.value)} className={fieldClass}>
            <option value="">Categoría del proyecto</option>
            {projectCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      )}
      <p className="text-[11px] text-zinc-600">Queda “Pendiente planificación”. El brief y el resto se completan en la ficha del trabajo.</p>
      {error && <p className="text-xs text-red-300">{error}</p>}
      <Actions saving={saving} onSave={save} onCancel={onCancel} label="Crear trabajo" />
    </div>
  );
}

// Para Producciones: elegir cliente y uno o más trabajos de ese cliente (o crearlos ahí mismo).
export function ClientJobSelector({ jobIds, onChange, presetJobId }: {
  jobIds: string[]; onChange: (ids: string[]) => void; presetJobId?: string | null;
}) {
  const [clients, setClients] = useState<Option[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [clientId, setClientId] = useState("");
  const [adding, setAdding] = useState<"client" | "job" | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const supabase = createClient();
    Promise.all([
      supabase.from("clients").select("id,name").eq("status", "ACTIVE").order("name"),
      supabase.from("projects").select("id,name,client_id").order("name"),
      supabase.from("jobs").select("id,name,project_id").not("status", "in", "(CANCELLED,ARCHIVED)").order("name"),
    ]).then(([c, p, j]) => {
      if (c.error || p.error || j.error) setLoadError("No se pudieron cargar clientes y trabajos.");
      const loadedProjects = (p.data ?? []) as ProjectOption[];
      const loadedJobs = (j.data ?? []) as JobOption[];
      setClients((c.data ?? []) as Option[]);
      setProjects(loadedProjects);
      setJobs(loadedJobs);
      const preset = loadedJobs.find((job) => job.id === presetJobId);
      const presetClient = preset && loadedProjects.find((project) => project.id === preset.project_id)?.client_id;
      if (preset && presetClient) {
        setClientId(presetClient);
        onChange([preset.id]);
      }
    });
    // Solo al abrir el formulario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clientName = clients.find((c) => c.id === clientId)?.name;
  const clientProjects = projects.filter((p) => p.client_id === clientId);
  const clientJobs = jobs.filter((j) => clientProjects.some((p) => p.id === j.project_id));

  function chooseClient(id: string) {
    setClientId(id);
    setAdding(null);
    onChange([]);
  }

  function toggle(id: string) {
    onChange(jobIds.includes(id) ? jobIds.filter((j) => j !== id) : [...jobIds, id]);
  }

  return (
    <div className="space-y-5">
      {loadError && <p className="text-xs text-red-300">{loadError}</p>}
      <div>
        <label className="mb-2 block text-sm font-medium text-zinc-300">Cliente <span className="text-[#20A4DD]">*</span></label>
        <select value={clientId} onChange={(e) => chooseClient(e.target.value)}
          className="w-full rounded-lg border border-white/10 bg-[#050607] px-4 py-3 text-sm text-white outline-none transition focus:border-[#20A4DD]">
          <option value="">Elegí el cliente</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {adding === "client" ? (
          <QuickCreateClient onCancel={() => setAdding(null)} onCreated={(client) => {
            setClients((list) => [...list, client].sort((a, b) => a.name.localeCompare(b.name, "es")));
            chooseClient(client.id);
          }} />
        ) : <AddButton label="Nuevo cliente" onClick={() => setAdding("client")} />}
      </div>

      {clientId && (
        <div>
          <label className="mb-2 block text-sm font-medium text-zinc-300">Trabajos de esta producción <span className="text-[#20A4DD]">*</span></label>
          {clientJobs.length === 0 ? (
            <p className="text-xs text-zinc-500">{clientName} todavía no tiene trabajos abiertos. Creá uno acá abajo.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {clientJobs.map((job) => (
                <label key={job.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 px-4 py-2.5 text-sm text-zinc-300 hover:bg-white/[0.02]">
                  <input type="checkbox" className="mt-0.5" checked={jobIds.includes(job.id)} onChange={() => toggle(job.id)} />
                  <span>
                    {job.name}
                    <span className="block text-[11px] text-zinc-600">{projects.find((p) => p.id === job.project_id)?.name}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
          {adding === "job" ? (
            <QuickCreateJob clientId={clientId} clientName={clientName} projects={projects} onCancel={() => setAdding(null)}
              onCreated={(job, project) => {
                if (project) setProjects((list) => [...list, project]);
                setJobs((list) => [...list, job]);
                onChange([...jobIds, job.id]);
                setAdding(null);
              }} />
          ) : <AddButton label="Nuevo trabajo" onClick={() => setAdding("job")} />}
        </div>
      )}
    </div>
  );
}

// Para Trabajos: crear un proyecto nuevo eligiendo (o creando) el cliente.
export function ProjectCreator({ onCreated, onCancel }: {
  onCreated: (project: ProjectOption & { clientName: string }) => void; onCancel: () => void;
}) {
  const [clients, setClients] = useState<Option[]>([]);
  const [clientId, setClientId] = useState("");
  const [addingClient, setAddingClient] = useState(false);

  useEffect(() => {
    createClient().from("clients").select("id,name").eq("status", "ACTIVE").order("name")
      .then(({ data }) => setClients((data ?? []) as Option[]));
  }, []);

  const clientName = clients.find((c) => c.id === clientId)?.name ?? "";

  return (
    <div className={boxClass}>
      <p className="text-xs font-medium text-zinc-300">Nuevo proyecto</p>
      <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={fieldClass}>
        <option value="">Cliente del proyecto</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {addingClient ? (
        <QuickCreateClient onCancel={() => setAddingClient(false)} onCreated={(client) => {
          setClients((list) => [...list, client].sort((a, b) => a.name.localeCompare(b.name, "es")));
          setClientId(client.id);
          setAddingClient(false);
        }} />
      ) : <AddButton label="Nuevo cliente" onClick={() => setAddingClient(true)} />}
      {clientId && !addingClient && (
        <QuickCreateProject key={clientId} clientId={clientId} clientName={clientName} onCancel={onCancel}
          onCreated={(project) => onCreated({ ...project, clientName })} />
      )}
      {!clientId && (
        <button type="button" onClick={onCancel} className="block text-xs text-zinc-500 hover:text-white">Cancelar</button>
      )}
    </div>
  );
}
