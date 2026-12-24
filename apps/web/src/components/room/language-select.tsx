"use client";

import { isLanguage, LANGUAGES, type Language } from "@/lib/languages";

interface LanguageSelectProps {
  value: Language;
  onChange: (next: Language) => void;
  disabled?: boolean;
}

/** `<select>` nativo (teclado e leitor de tela de graça) estilizado como os inputs. */
export function LanguageSelect({ value, onChange, disabled = false }: LanguageSelectProps) {
  return (
    <select
      aria-label="Linguagem do editor"
      value={value}
      disabled={disabled}
      onChange={(event) => {
        if (isLanguage(event.target.value)) {
          onChange(event.target.value);
        }
      }}
      className="h-8 max-w-36 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
    >
      {LANGUAGES.map((language) => (
        <option key={language.value} value={language.value}>
          {language.label}
        </option>
      ))}
    </select>
  );
}
