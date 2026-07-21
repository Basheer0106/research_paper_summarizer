import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getMyProfile, saveGeminiKey, clearGeminiKey } from "@/lib/profile.functions";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "Your profile — PAPER/LENS" },
      { name: "description", content: "Manage your Gemini API key and account." },
      { property: "og:title", content: "Your profile — PAPER/LENS" },
      { property: "og:description", content: "Add your Gemini API key to power your analyses." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const getProfile = useServerFn(getMyProfile);
  const saveKey = useServerFn(saveGeminiKey);
  const clearKey = useServerFn(clearGeminiKey);

  const initialFocus = typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("focus") === "key";

  const { data: profile, isLoading } = useQuery({
    queryKey: ["profile"],
    queryFn: () => getProfile(),
  });

  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (initialFocus) {
      const el = document.getElementById("gemini-key-input") as HTMLInputElement | null;
      el?.focus();
    }
  }, [initialFocus]);

  async function save() {
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      await saveKey({ data: { apiKey } });
      setApiKey("");
      setMsg("Gemini API key saved.");
      qc.invalidateQueries({ queryKey: ["profile"] });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save key");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      await clearKey();
      setMsg("Key removed.");
      qc.invalidateQueries({ queryKey: ["profile"] });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to remove key");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/auth" });
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-border">
        <div className="mx-auto max-w-4xl px-6 py-4 flex items-center justify-between">
          <Link to="/" className="font-display text-xl italic text-primary">PAPER/LENS</Link>
          <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">← Back to dashboard</Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10 space-y-8">
        <div>
          <h1 className="font-display text-4xl">Your profile</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {isLoading ? "Loading…" : profile?.email ?? "Signed in"}
          </p>
        </div>

        <section className="rounded-3xl border border-border bg-[color:var(--surface-1)]/80 p-6 md:p-8">
          <h2 className="font-display text-2xl">Gemini API key</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Your key is used only to run your own analyses. It's stored securely
            against your account and never shared.
          </p>

          {profile?.hasKey ? (
            <div className="mt-5 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-primary flex items-center justify-between gap-3">
              <span>Key on file: <span className="font-mono">{profile.keyPreview}</span></span>
              <button
                onClick={remove}
                disabled={saving}
                className="text-xs text-primary/80 hover:text-primary underline"
              >
                Remove
              </button>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              No key on file. Add one below to enable analyses.
            </div>
          )}

          <div className="mt-5">
            <label className="text-sm font-medium">Paste a new Gemini API key</label>
            <div className="mt-2 flex gap-2">
              <input
                id="gemini-key-input"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="AIza…"
                className="flex-1 rounded-xl border border-border bg-[color:var(--surface-2)] px-4 py-3 text-sm outline-none focus:border-primary/60 font-mono"
              />
              <button
                onClick={save}
                disabled={saving || apiKey.trim().length < 10}
                className="rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition"
              >
                {saving ? "…" : "Save key"}
              </button>
            </div>
            {msg && <p className="mt-2 text-sm text-primary">{msg}</p>}
            {err && <p className="mt-2 text-sm text-destructive">{err}</p>}
          </div>

          <div className="mt-6 rounded-xl border border-border bg-[color:var(--surface-2)] p-4">
            <p className="text-sm font-medium">Don't have a key yet?</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Create a free Gemini API key in Google AI Studio. It takes about a minute.
            </p>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 transition"
            >
              Create Gemini API key →
            </a>
          </div>
        </section>

        <section className="rounded-3xl border border-border bg-[color:var(--surface-1)]/60 p-6">
          <h2 className="font-display text-xl">Account</h2>
          <button
            onClick={signOut}
            className="mt-4 rounded-xl border border-border px-4 py-2 text-sm hover:border-destructive/50 hover:text-destructive transition"
          >
            Sign out
          </button>
        </section>
      </main>
    </div>
  );
}
