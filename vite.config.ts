import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { extname, join } from "node:path"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"
import { defineConfig, type Plugin } from "vite"

const DIST = join(import.meta.dirname, "dist")
/** Like SHRINKS in server/files.ts, which sends them */
const TEXT = new Set([".html", ".js", ".css", ".svg", ".json"])
/** The fonts that every page needs. The others are for letters that none of our languages uses. */
const FONTS = /\/(archivo-latin-wght-normal|pixelify-sans-latin-600-normal|archivo-wide)-[^/]+\.woff2$/

/** Tells the service worker which files there are. */
const worker: Plugin = {
  name: "gridlings-worker",
  generateBundle(_, bundle) {
    const all: string[] = [], words: Record<string, string[]> = {}
    for (const [name, f] of Object.entries(bundle)) {
      if (!name.startsWith("assets/") || (/\.woff2?$/.test(name) && !FONTS.test(name))) continue
      const lang = f.type === "chunk" ? /\/shared\/lang\/(\w\w)\/\w+\.ts$/.exec(f.facadeModuleId ?? "")?.[1] : undefined
      if (lang) (words[lang] ??= []).push(`/${name}`)
      else all.push(`/${name}`)
    }
    const version = createHash("sha256").update(JSON.stringify([all.sort(), words])).digest("hex").slice(0, 12), sw = bundle["sw.js"]
    if (sw?.type === "chunk") sw.code = sw.code.replace("__FILES__", () => JSON.stringify({ version, all, words }))
  },
}
/** Compressing takes long, so it is done once and as well as possible, not for every visitor. */
const shrink: Plugin = {
  name: "gridlings-shrink",
  closeBundle() {
    if (this.meta.watchMode) return
    for (const f of readdirSync(DIST, { recursive: true, encoding: "utf8" })) {
      const path = join(DIST, f)
      if (!TEXT.has(extname(f)) || /(^|\/)\./.test(f) || !statSync(path).isFile()) continue
      const data = readFileSync(path)
      writeFileSync(`${path}.br`, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }))
      writeFileSync(`${path}.gz`, gzipSync(data, { level: 9 }))
    }
  },
}

export default defineConfig({
  root: "web",
  plugins: [worker, shrink],
  build: {
    outDir: "../dist", emptyOutDir: true, target: "es2022", assetsInlineLimit: 0, chunkSizeWarningLimit: 900, manifest: true, modulePreload: { polyfill: false },
    rolldownOptions: {
      input: { index: join(import.meta.dirname, "web/index.html"), sw: join(import.meta.dirname, "web/sw.ts") },
      // Browsers look for a new worker at the same address, so its name has no hash.
      output: { entryFileNames: (c) => (c.name === "sw" ? "sw.js" : "assets/[name]-[hash].js") },
    },
  },
})
