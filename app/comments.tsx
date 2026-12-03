"use client";

import { useCallback, useEffect, useState } from "react";
import { AtSign, MessageSquare, Send, Trash2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import Avatar from "./avatar";
import { timeAgo } from "./notifications-bell";

// Comentarios de un trabajo, una pieza o una producción. Las personas elegidas en "Avisar a" reciben un aviso.

type Kind = "job" | "deliverable" | "production";
type Person = { id: string; full_name: string; avatar_url: string | null };
type Comment = {
  id: string; text: string; created_at: string; author_user_id: string | null;
  author: Person | Person[] | null;
  comment_mentions: { mentioned_user_id: string }[];
};

const COLUMN: Record<Kind, string> = { job: "job_id", deliverable: "deliverable_id", production: "production_id" };

export default function Comments({ kind, id }: { kind: Kind; id: string }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("comments")
      .select("id,text,created_at,author_user_id,author:author_user_id ( id,full_name,avatar_url ),comment_mentions ( mentioned_user_id )")
      .eq(COLUMN[kind], id)
      .order("created_at", { ascending: false });
    setComments((data ?? []) as Comment[]);
  }, [kind, id]);

  useEffect(() => {
    const supabase = createClient();
    void load();
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? null));
    supabase.from("profiles").select("id,full_name,avatar_url").eq("status", "ACTIVE").order("full_name")
      .then(({ data }) => setPeople((data ?? []) as Person[]));
  }, [load]);

  const nameOf = (personId: string) => people.find((p) => p.id === personId)?.full_name ?? "alguien";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!text.trim() || saving) return;
    setSaving(true);
    setError("");
    const { error: rpcError } = await createClient().rpc("add_comment", {
      p_entity_type: kind, p_entity_id: id, p_text: text, p_mentions: mentions,
    });
    setSaving(false);
    if (rpcError) {
      setError("No se pudo guardar el comentario.");
      return;
    }
    setText("");
    setMentions([]);
    setPicking(false);
    await load();
  }

  async function remove(commentId: string) {
    if (!window.confirm("¿Borrar tu comentario?")) return;
    await createClient().rpc("delete_my_comment", { p_id: commentId });
    await load();
  }

  return (
    <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0F12]">
      <div className="flex items-center gap-3 border-b border-white/10 px-6 py-4">
        <MessageSquare size={17} className="text-[#45B8E8]" />
        <div>
          <h2 className="text-sm font-semibold">Comentarios <span className="ml-1 text-xs font-normal text-zinc-500">{comments.length}</span></h2>
          <p className="mt-0.5 text-xs text-zinc-600">Dejá un mensaje y elegí a quién avisarle.</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-3 border-b border-white/10 p-5">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Escribí un comentario..."
          className="w-full rounded-lg border border-white/10 bg-[#050607] px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-700 focus:border-[#20A4DD]" />
        <div className="flex flex-wrap items-center gap-2">
          {mentions.map((personId) => (
            <button key={personId} type="button" onClick={() => setMentions((list) => list.filter((m) => m !== personId))}
              className="rounded-full border border-[#20A4DD]/30 bg-[#20A4DD]/10 px-2.5 py-1 text-xs text-[#45B8E8]" title="Quitar">
              @{nameOf(personId)} ×
            </button>
          ))}
          <button type="button" onClick={() => setPicking((value) => !value)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-xs text-zinc-400 hover:text-white">
            <AtSign size={12} /> Avisar a...
          </button>
          <button type="submit" disabled={saving || !text.trim()}
            className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg bg-[#20A4DD] px-3 text-sm font-semibold text-black transition hover:brightness-110 disabled:opacity-40">
            <Send size={14} /> {saving ? "Enviando..." : "Comentar"}
          </button>
        </div>
        {picking && (
          <div className="flex flex-wrap gap-2 rounded-lg border border-white/10 p-3">
            {people.filter((p) => p.id !== me && !mentions.includes(p.id)).map((person) => (
              <button key={person.id} type="button" onClick={() => setMentions((list) => [...list, person.id])}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 py-1 pl-1 pr-3 text-xs text-zinc-300 hover:bg-white/5">
                <Avatar name={person.full_name} url={person.avatar_url} size={20} /> {person.full_name}
              </button>
            ))}
          </div>
        )}
        {error && <p className="text-xs text-red-300">{error}</p>}
      </form>

      {comments.length === 0 ? (
        <p className="px-6 py-5 text-sm text-zinc-600">Todavía no hay comentarios.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {comments.map((comment) => {
            const author = Array.isArray(comment.author) ? comment.author[0] : comment.author;
            return (
              <li key={comment.id} className="flex gap-3 px-6 py-4">
                <Avatar name={author?.full_name ?? "?"} url={author?.avatar_url ?? null} size={30} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-zinc-500">
                    <span className="font-medium text-zinc-300">{author?.full_name ?? "Usuario eliminado"}</span> · {timeAgo(comment.created_at)}
                    {comment.comment_mentions.length > 0 && (
                      <span> · avisó a {comment.comment_mentions.map((m) => nameOf(m.mentioned_user_id)).join(", ")}</span>
                    )}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">{comment.text}</p>
                </div>
                {comment.author_user_id === me && (
                  <button type="button" onClick={() => remove(comment.id)} aria-label="Borrar comentario" className="self-start text-zinc-700 hover:text-red-300">
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
