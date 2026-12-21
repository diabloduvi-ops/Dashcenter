import { createContext, useContext } from "react";
import type { InterfaceLanguage } from "../../shared/ui-language";
import { translator } from "./translate";

export const LanguageContext = createContext<InterfaceLanguage>("en");

export function useTranslation() {
  return translator(useContext(LanguageContext));
}
