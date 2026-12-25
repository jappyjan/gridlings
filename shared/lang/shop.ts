// The texts about paid plans in every language, for the server and the tests. A page loads its own one only.
import type { Lang, ShopTexts } from "../say.ts"
import { de } from "./de/shop.ts"
import { en } from "./en/shop.ts"
import { es } from "./es/shop.ts"
import { fr } from "./fr/shop.ts"

export const SHOP: Record<Lang, ShopTexts> = { en, de, fr, es }
