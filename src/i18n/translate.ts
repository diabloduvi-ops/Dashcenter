import type { InterfaceLanguage } from "../../shared/ui-language.js";
import { messages } from "./messages.js";

function dictionary(index: 0 | 1 | 2) {
  return (key: string) => Object.hasOwn(messages, key) ? messages[key][index] : key;
}

const translators = { en: (key: string) => key, sk: dictionary(0), cs: dictionary(1), de: dictionary(2) };

export function translator(language: InterfaceLanguage) {
  return translators[language];
}
