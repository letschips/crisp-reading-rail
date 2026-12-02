import { afterEach, describe, expect, it, vi } from "vitest";

// 界面语言跟随 Obsidian：中文显示中文，其他语言显示英文；读不到时用中文。
async function loadWith(language: string | undefined) {
  vi.resetModules();
  vi.doMock("obsidian", () => ({
    MarkdownView: class {},
    Platform: { isMobile: false },
    requestUrl: () => { throw new Error("offline"); },
    ...(language ? { getLanguage: () => language } : {}),
  }));
  const license = await import("../src/license");
  const orb = await import("../src/orb-styles");
  const sound = await import("../src/sound-styles");
  return { license, orb, sound };
}

afterEach(() => {
  vi.doUnmock("obsidian");
});

describe("interface language", () => {
  it("shows English when Obsidian is English", async () => {
    const { license, orb, sound } = await loadWith("en");
    expect(license.describeLicenseStatus({ valid: false, reason: "x" })).toBe("❌ Not activated (x)");
    expect(license.describeLicenseStatus({ valid: true, payload: { userName: "A", expiresAt: "2027-01-02T00:00:00Z" } } as never))
      .toBe("✅ Activated (Licensed to: A, Expires: 2027-01-02)");
    expect(orb.ORB_STYLE_OPTIONS.find((o) => o.value === "default")?.label).toBe("Default");
    expect(sound.READING_RAIL_SOUND_STYLE_OPTIONS[0].label).toBe("Follow Crisp File Explorer");
  });

  it("keeps Chinese for zh and zh-TW", async () => {
    for (const language of ["zh", "zh-TW"]) {
      const { license, orb } = await loadWith(language);
      expect(license.describeLicenseStatus({ valid: false, reason: "x" })).toBe("❌ 未激活（x）");
      expect(orb.ORB_STYLE_OPTIONS.find((o) => o.value === "default")?.label).toBe("默认");
    }
  });

  it("falls back to English for other languages and Chinese when unreadable", async () => {
    expect((await loadWith("ja")).orb.ORB_STYLE_OPTIONS[1].label).toBe("Default");
    expect((await loadWith(undefined)).orb.ORB_STYLE_OPTIONS[1].label).toBe("默认");
  });
});
