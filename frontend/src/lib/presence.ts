import { useEffect, useState } from "react";
import { api } from "./api";

export type PicPresence = {
  id: string;
  nama: string;
  departemen?: string | null;
  email: string;
  online: boolean;
  last_seen_at?: string | null;
};

/**
 * Status online PIC (denyut terakhir < 90 detik). Dimuat ulang tiap 30 detik
 * selama tab terlihat. `loaded` menandai data pertama berhasil dimuat agar
 * label pemilih tidak berkedip "Offline" sebelum data tiba.
 */
export function usePicPresence(enabled = true) {
  const [pics, setPics] = useState<PicPresence[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    async function load() {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await api<{ data: PicPresence[] }>("/api/auth/presence");
        if (!active) return;
        const next = res.data || [];
        // Hanya update bila berubah — poller 30 detik yang selalu menaruh array
        // baru akan me-render ulang FindingsList & teman-temannya tiap kali.
        setPics((prev) =>
          prev.length === next.length && prev.every((p, i) => {
            const q = next[i];
            return p.id === q.id && p.online === q.online && p.last_seen_at === q.last_seen_at && p.nama === q.nama;
          })
            ? prev
            : next,
        );
        setLoaded(true);
      } catch {
        /* abaikan — indikator online bersifat informatif */
      }
    }
    void load();
    const timer = window.setInterval(() => { void load(); }, 30000);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled]);

  const onlineById: Record<string, boolean> = {};
  for (const p of pics) onlineById[p.id] = p.online;
  return { pics, onlineById, loaded };
}
