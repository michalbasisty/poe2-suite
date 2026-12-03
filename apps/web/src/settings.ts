/** Web UI settings, remembered per browser. Small on purpose: only what the pages let you change. */
export interface WebSettings {
  league?: string;
  modRange?: number;
  sameBase?: boolean;
  sameIlvl?: boolean;
  stashBase?: string;
  stashMinSell?: number;
  stashLookups?: number;
}

const KEY = "poe2-web:settings";

export function loadSettings(): WebSettings {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as WebSettings;
  } catch {
    return {};
  }
}

export function saveSettings(patch: WebSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadSettings(), ...patch }));
  } catch {
    /* storage blocked */
  }
}
