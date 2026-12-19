import { describe, expect, it } from "vitest";
import { createSystemMatcher, formatGameTitle, normalizeForMatch, slugify, titlePrefix } from "./gameSystems";

describe("formatGameTitle", () => {
  it("unwraps the «Оцінка (…)» the /rate poll puts around a session name", () => {
    expect(formatGameTitle("Оцінка (D&D: Шахти)")).toBe("D&D: Шахти");
    expect(formatGameTitle("Оцінка(Delta Green)")).toBe("Delta Green");
  });

  it("keeps parentheses inside the name", () => {
    expect(formatGameTitle("Оцінка (D&D: Дракон (частина 2))")).toBe("D&D: Дракон (частина 2)");
  });

  it("leaves anything that is not wrapped that way alone", () => {
    expect(formatGameTitle("Просто назва")).toBe("Просто назва");
    expect(formatGameTitle("Оцінка ()")).toBe("Оцінка ()");
    expect(formatGameTitle("Оцінка (D&D) і ще")).toBe("Оцінка (D&D) і ще");
  });
});

describe("normalizeForMatch", () => {
  it("ignores case, diacritics and punctuation", () => {
    expect(normalizeForMatch("Mörk Borg")).toBe("mork borg");
    expect(normalizeForMatch("  D&D: Шахти!  ")).toBe("d&d шахти");
    expect(normalizeForMatch("Root №1")).toBe("root 1");
  });

  it("keeps the ampersand — 'D&D' is not 'd d'", () => {
    expect(normalizeForMatch("D&D")).toBe("d&d");
  });

  it("keeps Cyrillic letters and digits, and collapses runs of separators", () => {
    expect(normalizeForMatch("Клинки   в--пітьмі 2")).toBe("клинки в пітьмі 2");
  });

  it("is empty for text with nothing to match on", () => {
    expect(normalizeForMatch("!!! ...")).toBe("");
  });
});

describe("createSystemMatcher", () => {
  const systems = [
    { systemId: "dnd", name: "D&D", aliases: ["DnD", "Dungeons and Dragons"] },
    { systemId: "mork", name: "Mork", aliases: [] },
    { systemId: "mork-borg", name: "Mork Borg", aliases: [] },
    { systemId: "blades", name: "Клинки в пітьмі", aliases: ["Blades in the Dark"] },
    { systemId: "blank", name: "!!!" },
  ];
  const match = createSystemMatcher(systems);

  it("matches a title that is the system's name, or starts with it as whole words", () => {
    expect(match("Оцінка (D&D)")).toBe("dnd");
    expect(match("Оцінка (D&D: Шахти)")).toBe("dnd");
    expect(match("Оцінка (D&D. Дракон)")).toBe("dnd");
    expect(match("Оцінка (D&D 5e Ліс)")).toBe("dnd");
  });

  it("matches by alias, in any case, ignoring punctuation and diacritics", () => {
    expect(match("Оцінка (dnd - Ліс)")).toBe("dnd");
    expect(match("Оцінка (Dungeons and Dragons: Ліс)")).toBe("dnd");
    expect(match("Оцінка (blades in the dark #3)")).toBe("blades");
    expect(match("Оцінка (Mörk Borg: Чума)")).toBe("mork-borg");
  });

  it("matches a title that is not wrapped in «Оцінка (…)» too", () => {
    expect(match("D&D: Шахти")).toBe("dnd");
  });

  it("does not match the middle of a word or the middle of a title", () => {
    expect(match("Оцінка (D&Dx)")).toBeNull();
    expect(match("Оцінка (Моя D&D гра)")).toBeNull();
    expect(match("Оцінка (Клинки)")).toBeNull();
  });

  it("lets the longest name win, so a short alias cannot steal a longer system's games", () => {
    expect(match("Оцінка (Mork Borg: Чума)")).toBe("mork-borg");
    expect(match("Оцінка (Mork: Інше)")).toBe("mork");
  });

  it("matches nothing for an unknown system or an empty title", () => {
    expect(match("Оцінка (Невідома гра)")).toBeNull();
    expect(match("")).toBeNull();
  });

  it("ignores names that normalize to nothing, rather than matching everything", () => {
    expect(match("Оцінка (Будь-що)")).toBeNull();
  });

  it("works with no systems at all", () => {
    expect(createSystemMatcher([])("Оцінка (D&D)")).toBeNull();
  });
});

describe("titlePrefix", () => {
  it.each([
    ["Оцінка (ShadowCity: Кров та Неон)", "ShadowCity"],
    ["Оцінка (Остання справа - гра #1)", "Остання справа"],
    ["Оцінка (Delta Green – Справа)", "Delta Green"],
    ["Оцінка (Root №1)", "Root"],
    ["Оцінка (Каїрн #3)", "Каїрн"],
    ["Оцінка (Одне слово)", "Одне слово"],
    ["Без обгортки: тут", "Без обгортки"],
  ])("takes the system part out of %s", (title, prefix) => {
    expect(titlePrefix(title)).toBe(prefix);
  });

  it("falls back to the whole title when it starts with a separator", () => {
    expect(titlePrefix("Оцінка (#1 Прелюдія)")).toBe("#1 Прелюдія");
  });
});

describe("slugify", () => {
  it.each([
    ["D&D", "dnd"],
    ["Dragonbane", "dragonbane"],
    ["Vampire the Masquerade", "vampire-the-masquerade"],
    ["Cosmere RPG", "cosmere-rpg"],
    ["Yipee Ki-Yay 2", "yipee-ki-yay-2"],
    ["Mörk Borg", "mork-borg"],
    ["Dungeons & Dragons", "dungeons-and-dragons"],
    ["Rock & Roll", "rock-and-roll"],
  ])("turns the Latin name %s into %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it.each([
    ["Клинки в пітьмі", "klynky-v-pitmi"],
    ["Каїрн", "kairn"],
    ["Маусріттер", "mausritter"],
    ["10 Свічок", "10-svichok"],
    ["Архетерика", "arkheteryka"],
    ["КамеХамеХа", "kamekhamekha"],
    ["Щука ґанок", "shchuka-ganok"],
  ])("transliterates %s the official way", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("spells є, ї, й, ю, я differently at the start of a word", () => {
    expect(slugify("Їжак Яр")).toBe("yizhak-yar");
    expect(slugify("Маяк")).toBe("maiak");
    expect(slugify("Юність")).toBe("yunist");
  });

  it("drops apostrophes inside a word", () => {
    expect(slugify("п'ять")).toBe("piat");
    expect(slugify("п’ять")).toBe("piat");
  });

  it("only ever produces lowercase letters, digits and single hyphens", () => {
    for (const name of ["  --D&D!!  ", "A  B   C", "№1 ★ Гра", "~~~"]) {
      expect(slugify(name)).toMatch(/^([a-z0-9]+(-[a-z0-9]+)*)?$/);
    }
  });

  it("is empty when nothing usable is left, so the caller can fall back to the id", () => {
    expect(slugify("!!!")).toBe("");
    expect(slugify("")).toBe("");
    expect(slugify("★ ☆")).toBe("");
  });

  it("cuts long names at 60 characters without leaving a trailing hyphen", () => {
    const slug = slugify("слово ".repeat(30));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
  });
});
