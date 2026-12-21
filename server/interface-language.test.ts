import assert from "node:assert/strict";
import test from "node:test";
import { interfaceLanguage } from "../shared/ui-language.js";
import { messages } from "../src/i18n/messages.js";
import { translator } from "../src/i18n/translate.js";

test("interface locales include regional variants and fall back safely", () => {
  for (const [locale, text] of [["sk-SK", "Služby"], ["cs_CZ", "Služby"], ["de-AT", "Dienste"], ["en-US", "Services"], ["fr", "Services"]]) {
    const t = translator(interfaceLanguage(locale));
    assert.equal(t("Services"), text);
    assert.equal(t("Untranslated example"), "Untranslated example");
    assert.equal(t("constructor"), "constructor");
  }
  assert.equal(interfaceLanguage(), "en");
});

test("every catalog entry has nonempty translations for all three languages", () => {
  for (const [key, values] of Object.entries(messages)) {
    assert.equal(values.length, 3, key);
    assert.ok(values.every((text) => text.trim() === text && text.length > 0), key);
    assert.equal(translator("en")(key), key);
  }
});
