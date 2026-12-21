export type InterfaceLanguage = "en" | "sk" | "cs" | "de";

export function interfaceLanguage(locale?: string): InterfaceLanguage {
  const language = locale?.toLowerCase().split(/[-_]/)[0];
  return language === "sk" || language === "cs" || language === "de" ? language : "en";
}
