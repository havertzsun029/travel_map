import type { BasemapProvider, CustomThemePreset, ProjectData } from '../types';
import { hydrateSerializedRoutes, serializeProjectCompact } from './importer';
import { DEFAULT_HUD, DEFAULT_STYLE } from '../presets/samples';

const LEGACY_STORAGE_KEY = 'routemap-studio-v2-project';
const SETTINGS_STORAGE_KEY = 'routemap-studio-v2-settings';
const CUSTOM_THEMES_KEY = 'routemap-studio-v2-custom-themes';
const DRAFT_STORAGE_KEY = 'routemap-studio-v2-draft';
const FONT_DB_NAME = 'routemap-studio-fonts-v1';
const FONT_STORE_NAME = 'fonts';

export function loadSavedBasemapSettings(): {
  basemapProvider: BasemapProvider;
  mapboxToken: string;
} {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        basemapProvider: parsed?.basemapProvider === 'mapbox' ? 'mapbox' : 'openfreemap',
        mapboxToken: typeof parsed?.mapboxToken === 'string' ? parsed.mapboxToken : '',
      };
    }
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      if (legacy?.style?.mapboxToken || legacy?.style?.basemapProvider) {
        return {
          basemapProvider: legacy.style.basemapProvider === 'mapbox' ? 'mapbox' : 'openfreemap',
          mapboxToken: typeof legacy.style.mapboxToken === 'string' ? legacy.style.mapboxToken : '',
        };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return { basemapProvider: 'openfreemap', mapboxToken: '' };
}

export function saveBasemapSettings(basemapProvider: BasemapProvider, mapboxToken: string): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ basemapProvider, mapboxToken }));
  } catch {
    // ignore storage error
  }
}

export function loadCustomThemes(): CustomThemePreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && t.patch);
  } catch {
    return [];
  }
}

export function saveCustomThemes(themes: CustomThemePreset[]): void {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(themes));
  } catch {
    // ignore
  }
}

export interface SavedDraftInfo {
  savedAt: number;
  project: ProjectData;
}

export function saveRecoveryDraft(project: ProjectData): void {
  try {
    if (project.nodes.length === 0 && project.routes.length === 0) {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      return;
    }
    const compact = serializeProjectCompact(project);
    const payload = JSON.stringify({ savedAt: Date.now(), project: compact });
    // Avoid blowing up localStorage quota if a huge track exceeds ~2MB
    if (payload.length < 2_200_000) {
      localStorage.setItem(DRAFT_STORAGE_KEY, payload);
    }
  } catch {
    // ignore quota error
  }
}

export function loadRecoveryDraft(): SavedDraftInfo | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.project || !Array.isArray(parsed.project.nodes)) return null;
    if (parsed.project.nodes.length === 0 && (!parsed.project.routes || parsed.project.routes.length === 0)) {
      return null;
    }
    return {
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      project: {
        version: 2,
        title: parsed.project.title || '未命名旅行路线',
        viewport: parsed.project.viewport ?? { center: [114.5, 29.0], zoom: 4.1 },
        nodes: parsed.project.nodes,
        routes: hydrateSerializedRoutes(parsed.project.routes || []),
        style: {
          ...DEFAULT_STYLE,
          ...(parsed.project.style ?? {}),
          hud: {
            ...DEFAULT_HUD,
            ...(parsed.project.style?.hud ?? {}),
          },
        },
      },
    };
  } catch {
    return null;
  }
}

export function clearRecoveryDraft(): void {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// IndexedDB helper for persisting user-uploaded custom fonts in-app across restarts
function openFontDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FONT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FONT_STORE_NAME)) {
        db.createObjectStore(FONT_STORE_NAME, { keyPath: 'name' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function persistCustomFont(name: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
      tx.objectStore(FONT_STORE_NAME).put({ name, buffer, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore IndexedDB error
  }
}

export async function removePersistedCustomFont(name: string): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
      tx.objectStore(FONT_STORE_NAME).delete(name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function loadPersistedCustomFonts(): Promise<string[]> {
  try {
    const db = await openFontDb();
    const records: Array<{ name: string; buffer: ArrayBuffer }> = await new Promise(
      (resolve, reject) => {
        const tx = db.transaction(FONT_STORE_NAME, 'readonly');
        const req = tx.objectStore(FONT_STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();

    const loadedNames: string[] = [];
    for (const rec of records) {
      if (!rec?.name || !rec?.buffer) continue;
      try {
        const face = new FontFace(rec.name, rec.buffer, { weight: '400 600' });
        await face.load();
        document.fonts.add(face);
        loadedNames.push(rec.name);
      } catch {
        // ignore corrupt font record
      }
    }
    return loadedNames;
  } catch {
    return [];
  }
}
