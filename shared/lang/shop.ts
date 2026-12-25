// Everything about paid plans in every language, for the server and the tests. A page loads the texts of its own one only.
import type { Lang, ShopTexts } from "../say.ts"
import { de as deLetters } from "./de/letters.ts"
import { de } from "./de/shop.ts"
import { de as deTerms } from "./de/terms.ts"
import { en as enLetters, type LetterTexts } from "./en/letters.ts"
import { en } from "./en/shop.ts"
import { en as enTerms, type TermsTexts } from "./en/terms.ts"
import { es as esLetters } from "./es/letters.ts"
import { es } from "./es/shop.ts"
import { es as esTerms } from "./es/terms.ts"
import { fr as frLetters } from "./fr/letters.ts"
import { fr } from "./fr/shop.ts"
import { fr as frTerms } from "./fr/terms.ts"

export const SHOP: Record<Lang, ShopTexts> = { en, de, fr, es }
export const TERMS_TEXTS: Record<Lang, TermsTexts> = { en: enTerms, de: deTerms, fr: frTerms, es: esTerms }
export const LETTERS: Record<Lang, LetterTexts> = { en: enLetters, de: deLetters, fr: frLetters, es: esLetters }
