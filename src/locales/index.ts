import en from "./en.json";

export { en };
export type LocaleKey = keyof typeof en;
export type LocalePack = Partial<Record<LocaleKey, string>>;

export type PackName = "en";

export const localePacks: Readonly<Record<string, PackName>> = {
  en: "en",
};

export const locales: Record<string, LocalePack> = { en };

export async function loadLocalePack(_tag: string): Promise<LocalePack | undefined> {
  return en;
}

export const localeChoices: ReadonlyArray<{ code: string; label: string }> = [
  { code: "en", label: "English" },
];
