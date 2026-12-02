import { BUILD_FORMAT_VERSION, emptyBuild, type Build, type BuildSkillGroup } from "@poe2/engine";
import { deflate, fromBase64Url, inflate, toBase64Url, utf8 } from "./codec.ts";

/**
 * Our own build file and share code. The file is plain JSON of the build model, so it diffs
 * well and other tools can read it. The share code is the same JSON, compressed, as base64url
 * behind a short prefix that says what it is and which version wrote it.
 */

export const BUILD_FILE_KIND = "poe2-suite/build";
export const SHARE_CODE_PREFIX = "p2s1_";

export interface BuildFile {
  kind: typeof BUILD_FILE_KIND;
  formatVersion: number;
  savedAt?: string;
  build: Build;
}

export class BuildFileError extends Error {}

/** Build -> pretty JSON file text. */
export function writeBuildFile(build: Build, savedAt = new Date()): string {
  const file: BuildFile = { kind: BUILD_FILE_KIND, formatVersion: BUILD_FORMAT_VERSION, savedAt: savedAt.toISOString(), build };
  return JSON.stringify(file, null, 2) + "\n";
}

/** Build file text (or a bare Build JSON) -> Build, checked and with defaults filled in. */
export function readBuildFile(text: string): Build {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new BuildFileError(`Not a build file: ${(e as Error).message}`);
  }
  const obj = json as Partial<BuildFile> & Partial<Build>;
  const raw = obj.kind === BUILD_FILE_KIND ? obj.build : (obj as Partial<Build>);
  return normaliseBuild(raw);
}

/** Build -> share code (compressed JSON, base64url). Short enough for chat. */
export async function encodeShareCode(build: Build): Promise<string> {
  const json = JSON.stringify(stripDefaults(build));
  return SHARE_CODE_PREFIX + toBase64Url(await deflate(utf8.encode(json), "deflate-raw"));
}

export async function decodeShareCode(code: string): Promise<Build> {
  const trimmed = code.trim();
  if (!trimmed.startsWith(SHARE_CODE_PREFIX)) throw new BuildFileError("Not a poe2-suite share code");
  let text: string;
  try {
    text = utf8.decode(await inflate(fromBase64Url(trimmed.slice(SHARE_CODE_PREFIX.length)), "deflate-raw"));
  } catch {
    throw new BuildFileError("Share code is damaged (could not decompress)");
  }
  return readBuildFile(text);
}

/** Fill defaults and reject what can't be a build, so the engine and UI never see half a build. */
export function normaliseBuild(raw: Partial<Build> | undefined): Build {
  if (!raw || typeof raw !== "object") throw new BuildFileError("No build in file");
  const version = raw.formatVersion ?? BUILD_FORMAT_VERSION;
  if (version > BUILD_FORMAT_VERSION) throw new BuildFileError(`Build format ${version} is newer than this app (${BUILD_FORMAT_VERSION}); update the app`);
  if (typeof raw.className !== "string" || !raw.className) throw new BuildFileError("Build has no class");
  const base = emptyBuild(String(raw.gameVersion ?? "unknown"), raw.className);
  const nums = (a: unknown) => (Array.isArray(a) ? a.map(Number).filter(Number.isFinite) : undefined);
  const tree = raw.tree ?? base.tree;
  const skills: BuildSkillGroup[] = (raw.skills ?? [])
    .filter((g) => g && g.active && typeof g.active.skillId === "string")
    .map((g) => ({ ...g, supports: (g.supports ?? []).filter((s) => typeof s?.skillId === "string") }));
  const build: Build = {
    ...base,
    name: typeof raw.name === "string" ? raw.name : base.name,
    ascendancy: raw.ascendancy || undefined,
    level: clamp(Number(raw.level ?? 1), 1, 100),
    tree: {
      nodes: nums(tree.nodes) ?? [],
      ...(tree.choices ? { choices: tree.choices } : {}),
      ...(nums(tree.weaponSet1)?.length ? { weaponSet1: nums(tree.weaponSet1) } : {}),
      ...(nums(tree.weaponSet2)?.length ? { weaponSet2: nums(tree.weaponSet2) } : {}),
      ...(tree.jewels ? { jewels: tree.jewels } : {}),
    },
    items: raw.items ?? {},
    skills,
    mainSkill: clamp(Number(raw.mainSkill ?? 0), 0, Math.max(0, skills.length - 1)),
    config: {
      conditions: raw.config?.conditions ?? [],
      enemy: { ...base.config.enemy, ...raw.config?.enemy, resists: { ...raw.config?.enemy?.resists } },
      counters: raw.config?.counters ?? {},
    },
  };
  if (!build.ascendancy) delete build.ascendancy;
  for (const [slot, item] of Object.entries(build.items)) {
    if (!item || typeof item.baseId !== "string") throw new BuildFileError(`Item in ${slot} has no base`);
    item.mods = (item.mods ?? []).filter((m) => typeof m?.id === "string");
  }
  return build;
}

function clamp(n: number, lo: number, hi: number): number {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : lo;
}

/** Drop empty optional parts so share codes stay short. */
function stripDefaults(build: Build): unknown {
  return JSON.parse(JSON.stringify(build, (_k, v) => (Array.isArray(v) && v.length === 0 ? undefined : v)));
}
