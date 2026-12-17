import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

export type DashSection = "banner" | "kpi" | "worklist" | "cutoff" | "analysis";
export type FindingsColumnKey = "prioritas" | "nilai" | "diskusi";

export type DisplaySettings = {
  dashboard_sections: Record<DashSection, boolean>;
  findings_columns: Record<FindingsColumnKey, boolean>;
};

const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  dashboard_sections: { banner: true, kpi: true, worklist: true, cutoff: true, analysis: true },
  findings_columns: { prioritas: true, nilai: true, diskusi: true },
};

type DisplaySettingsContextValue = {
  settings: DisplaySettings;
  updateDashboardSections: (next: Record<DashSection, boolean>) => Promise<void>;
  updateFindingsColumns: (next: Record<FindingsColumnKey, boolean>) => Promise<void>;
};

const DisplaySettingsContext = createContext<DisplaySettingsContextValue | null>(null);

function mergeSettings(data: Partial<DisplaySettings> | undefined): DisplaySettings {
  return {
    dashboard_sections: { ...DEFAULT_DISPLAY_SETTINGS.dashboard_sections, ...(data?.dashboard_sections ?? {}) },
    findings_columns: { ...DEFAULT_DISPLAY_SETTINGS.findings_columns, ...(data?.findings_columns ?? {}) },
  };
}

/**
 * Pengaturan tampilan global yang ditetapkan Super Admin (Admin) di server dan
 * diikuti semua pengguna (Auditor & PIC). Gagal muat -> default semua tampil.
 *
 * Perubahan Admin harus langsung tampil juga di sesi PIC & Auditor yang sedang
 * login, jadi pengaturan dimuat ulang berkala (30 detik) dan setiap tab kembali
 * fokus — tanpa menunggu reload halaman / login ulang.
 */
const REFRESH_INTERVAL_MS = 30000;

export function DisplaySettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<DisplaySettings>(DEFAULT_DISPLAY_SETTINGS);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await api<{ data: DisplaySettings }>("/api/settings/display");
        if (active && res.data) setSettings(mergeSettings(res.data));
      } catch {
        /* gagal muat -> pertahankan tampilan terakhir / default semua tampil */
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_INTERVAL_MS);
    const onFocus = () => { void load(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  async function put(partial: Partial<DisplaySettings>) {
    const res = await api<{ data: DisplaySettings }>("/api/settings/display", {
      method: "PUT",
      body: JSON.stringify(partial),
    });
    if (res.data) setSettings(mergeSettings(res.data));
  }

  return (
    <DisplaySettingsContext.Provider
      value={{
        settings,
        updateDashboardSections: (next) => put({ dashboard_sections: next }),
        updateFindingsColumns: (next) => put({ findings_columns: next }),
      }}
    >
      {children}
    </DisplaySettingsContext.Provider>
  );
}

export function useDisplaySettings(): DisplaySettingsContextValue {
  const ctx = useContext(DisplaySettingsContext);
  if (!ctx) throw new Error("useDisplaySettings harus dipakai di dalam DisplaySettingsProvider");
  return ctx;
}
