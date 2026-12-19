import React, { useEffect, useState } from 'react';
import { Coins, Loader2, LogOut, Sparkles, Upload, X } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient';

interface CharacterJob {
  id: string;
  character_name: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  pack_url: string | null;
  error_message: string | null;
  cost_credits: number;
  created_at: string;
}

interface InstantGeneratorModalProps {
  open: boolean;
  onClose: () => void;
}

export const InstantGeneratorModal: React.FC<InstantGeneratorModalProps> = ({ open, onClose }) => {
  const supabase = getSupabaseClient();
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authBusy, setAuthBusy] = useState(false);
  const [credits, setCredits] = useState<number>(0);
  const [jobs, setJobs] = useState<CharacterJob[]>([]);
  const [characterName, setCharacterName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open || !supabase) return;
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [open, supabase]);

  useEffect(() => {
    if (!open || !supabase || !user) {
      setCredits(0);
      setJobs([]);
      return;
    }
    const loadAccountData = async () => {
      const [{ data: creditRow }, { data: jobRows }] = await Promise.all([
        supabase.from('user_credits').select('balance').eq('user_id', user.id).maybeSingle(),
        supabase
          .from('character_jobs')
          .select('id, character_name, status, pack_url, error_message, cost_credits, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);
      setCredits(creditRow?.balance ?? 0);
      setJobs((jobRows as CharacterJob[] | null) ?? []);
    };
    void loadAccountData();
  }, [open, supabase, user]);

  if (!open) return null;

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setMessage(null);
    try {
      const res =
        authMode === 'signin'
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });
      if (res.error) throw res.error;
      setMessage({
        kind: 'ok',
        text:
          authMode === 'signin'
            ? 'Berhasil masuk.'
            : 'Akun dibuat. Cek email Anda untuk verifikasi jika diperlukan.',
      });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Gagal autentikasi.' });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user || !file || !characterName.trim()) return;
    setUploading(true);
    setMessage(null);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const masterPath = `${user.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('character-masters')
        .upload(masterPath, file, { contentType: file.type || 'image/png', upsert: false });
      if (upErr) throw upErr;

      const { data, error: fnErr } = await supabase.functions.invoke('generate-live2d', {
        body: { characterName: characterName.trim(), masterPath },
      });
      if (fnErr) throw fnErr;

      setMessage({
        kind: 'ok',
        text: `Berhasil diproses (${data?.layerCount ?? 0} layer). Saldo kredit: ${data?.balance ?? credits}.`,
      });
      setCharacterName('');
      setFile(null);

      const [{ data: creditRow }, { data: jobRows }] = await Promise.all([
        supabase.from('user_credits').select('balance').eq('user_id', user.id).maybeSingle(),
        supabase
          .from('character_jobs')
          .select('id, character_name, status, pack_url, error_message, cost_credits, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);
      setCredits(creditRow?.balance ?? 0);
      setJobs((jobRows as CharacterJob[] | null) ?? []);
    } catch (err) {
      setMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses karakter.',
      });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      style={{ background: 'rgba(10, 14, 24, 0.55)', backdropFilter: 'blur(8px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Instant Live2D Generator"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-[24px] sm:rounded-[24px] p-5 hig-material-elevated"
        style={{ color: 'var(--md-sys-color-on-surface)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[var(--md-sys-color-primary)]" />
            <h2 className="text-base font-semibold">Instant Live2D Generator</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{ background: 'var(--md-sys-color-surface-container)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!isSupabaseConfigured ? (
          <div
            className="rounded-2xl p-4 text-sm space-y-2"
            style={{ background: 'var(--md-sys-color-surface-container)' }}
          >
            <p className="font-medium">Supabase belum dikonfigurasi</p>
            <p className="opacity-80">
              Salin <code>.env.example</code> menjadi <code>.env.local</code>, isi{' '}
              <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>, lalu
              terapkan migration <code>supabase/migrations/20261219000100_live2d_saas.sql</code>{' '}
              dan deploy Edge Function <code>generate-live2d</code> dengan secret{' '}
              <code>GEMINI_API_KEY</code>.
            </p>
          </div>
        ) : !user ? (
          <form onSubmit={handleAuth} className="space-y-3">
            <p className="text-sm opacity-80">
              Masuk untuk mengunggah karakter dan membuat pack Live2D secara instan.
            </p>
            <input
              type="email"
              required
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-11 px-3 rounded-xl text-sm border"
              style={{
                background: 'var(--md-sys-color-surface)',
                borderColor: 'var(--hig-separator)',
              }}
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-11 px-3 rounded-xl text-sm border"
              style={{
                background: 'var(--md-sys-color-surface)',
                borderColor: 'var(--hig-separator)',
              }}
            />
            <button
              type="submit"
              disabled={authBusy}
              className="w-full h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              style={{
                background: 'var(--md-sys-color-primary)',
                color: 'var(--md-sys-color-on-primary)',
              }}
            >
              {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              {authMode === 'signin' ? 'Masuk' : 'Daftar Akun'}
            </button>
            <button
              type="button"
              onClick={() => setAuthMode(authMode === 'signin' ? 'signup' : 'signin')}
              className="w-full text-xs underline opacity-80 cursor-pointer"
            >
              {authMode === 'signin' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div
              className="flex items-center justify-between rounded-2xl px-3.5 py-2.5"
              style={{ background: 'var(--md-sys-color-surface-container)' }}
            >
              <div className="min-w-0">
                <div className="text-xs opacity-70 truncate">{user.email}</div>
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <Coins className="w-4 h-4 text-[var(--md-sys-color-primary)]" />
                  <span>{credits} Kredit</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void supabase?.auth.signOut()}
                className="px-3 h-9 rounded-xl text-xs flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--md-sys-color-surface)' }}
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>

            <form onSubmit={handleGenerate} className="space-y-3">
              <input
                type="text"
                required
                maxLength={80}
                placeholder="Nama karakter"
                value={characterName}
                onChange={(e) => setCharacterName(e.target.value)}
                className="w-full h-11 px-3 rounded-xl text-sm border"
                style={{
                  background: 'var(--md-sys-color-surface)',
                  borderColor: 'var(--hig-separator)',
                }}
              />
              <label
                className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border border-dashed cursor-pointer text-sm"
                style={{ borderColor: 'var(--hig-separator)' }}
              >
                <Upload className="w-5 h-5 opacity-70" />
                <span className="truncate max-w-full">
                  {file ? file.name : 'Pilih gambar front A-pose (PNG/JPG)'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="submit"
                disabled={uploading || !file || !characterName.trim()}
                className="w-full h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                style={{
                  background: 'var(--md-sys-color-primary)',
                  color: 'var(--md-sys-color-on-primary)',
                }}
              >
                {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {uploading ? 'Memproses...' : 'Generate Live2D (1 Kredit)'}
              </button>
            </form>

            {jobs.length > 0 && (
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--hig-separator)' }}>
                <div className="text-xs font-semibold opacity-70">Riwayat Generate</div>
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between text-xs rounded-xl px-3 py-2"
                    style={{ background: 'var(--md-sys-color-surface-container)' }}
                  >
                    <span className="font-medium truncate mr-2">{job.character_name}</span>
                    <span className="opacity-80 shrink-0">{job.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {message && (
          <div
            className="mt-3 rounded-xl px-3 py-2 text-xs"
            style={{
              background:
                message.kind === 'ok'
                  ? 'var(--md-sys-color-primary-container)'
                  : 'var(--md-sys-color-error-container)',
              color:
                message.kind === 'ok'
                  ? 'var(--md-sys-color-on-primary-container)'
                  : 'var(--md-sys-color-on-error-container)',
            }}
          >
            {message.text}
          </div>
        )}
      </div>
    </div>
  );
};
