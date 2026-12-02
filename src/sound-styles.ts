import { t } from "./i18n";
export const READING_RAIL_SOUND_STYLE_OPTIONS = [
  {
    value: "followFileExplorer",
    label: t("跟随 Crisp File Explorer", "Follow Crisp File Explorer"),
  },
  { value: "soft", label: t("轻柔滴答", "Soft tick") },
  { value: "scale", label: t("马林巴八音盒音阶", "Marimba music box scale") },
  { value: "wooden", label: t("清脆木块", "Wooden block") },
  { value: "mechanical", label: t("机械青轴", "Mechanical blue switch") },
  { value: "raindrop", label: t("水晶水滴", "Crystal water drop") },
  { value: "retro8bit", label: t("复古 8-bit 游戏", "Retro 8-bit game") },
  { value: "watchgear", label: t("复古腕表齿轮", "Vintage watch gear") },
  { value: "bubble", label: t("泡泡破裂", "Bubble pop") },
] as const;

export type ReadingRailSoundStyle =
  typeof READING_RAIL_SOUND_STYLE_OPTIONS[number]["value"];

const SOUND_STYLES = new Set<string>(
  READING_RAIL_SOUND_STYLE_OPTIONS.map((option) => option.value),
);

export function normalizeSoundStyle(value: unknown): ReadingRailSoundStyle {
  return typeof value === "string" && SOUND_STYLES.has(value)
    ? value as ReadingRailSoundStyle
    : "followFileExplorer";
}

// Crisp File Explorer resolves "match orb" into these voices; they are not
// selectable here, but a follower must still play them instead of falling back to soft.
export const COMPANION_ONLY_SOUND_STYLES = [
  "bounce",
  "thump",
  "pop",
  "chime",
  "spark",
  "bell",
] as const;

export type ResolvedSoundStyle =
  | Exclude<ReadingRailSoundStyle, "followFileExplorer">
  | typeof COMPANION_ONLY_SOUND_STYLES[number];

const COMPANION_ONLY_STYLES = new Set<string>(COMPANION_ONLY_SOUND_STYLES);

export function normalizeResolvedSoundStyle(value: unknown): ResolvedSoundStyle {
  if (value === "wood") {
    return "wooden";
  }
  if (value === "digital") {
    return "mechanical";
  }
  if (typeof value === "string" && COMPANION_ONLY_STYLES.has(value)) {
    return value as ResolvedSoundStyle;
  }
  const normalized = normalizeSoundStyle(value);
  return normalized === "followFileExplorer" ? "soft" : normalized;
}
