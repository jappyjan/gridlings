// The pictures of the public pages are committed, because the build has no browser. They must not fall behind.
import assert from "node:assert/strict"
import { readdir, readFile } from "node:fs/promises"
import { test } from "node:test"
import { guidePicture } from "../server/pages.ts"
import { hashOf, looksLike, menuSays, PICTURES, type Stamp } from "../scripts/stamp.ts"
import { GUIDES } from "../shared/places.ts"
import { LANGS } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"

const stamp = JSON.parse(await readFile(PICTURES + "pictures.json", "utf8")) as Stamp

test("every starter looks like its picture", () => {
  const now = Object.fromEntries(Object.entries(STARTERS).filter(([k]) => k !== "empty").map(([k, d]) => [k, looksLike(d)]))
  assert.deepEqual(stamp.drawings, now, "A starter has changed. Run: pnpm pictures")
})
test("the guides show the download menu as it is", () => {
  assert.deepEqual(stamp.menus, Object.fromEntries(LANGS.map((l) => [l, menuSays(l)])), "The download menu says something else now. Run: pnpm pictures")
})
test("all pictures are there and are the ones that were made", async () => {
  const wanted = [...Object.keys(stamp.drawings).map((k) => `starters/${k}.webp`), ...["start", ...GUIDES].map((k) => `og/${k}.jpg`),
    ...LANGS.flatMap((l) => (["editor", "download", "agent", "parts"] as const).map((p) => guidePicture(l, p)))]
  assert.deepEqual(Object.keys(stamp.pictures).sort(), [...new Set(wanted)].sort())
  for (const [name, { hash }] of Object.entries(stamp.pictures)) assert.equal(hashOf(await readFile(PICTURES + name)), hash, name)
  const files = (await readdir(PICTURES, { recursive: true })).filter((f) => /\.\w+$/.test(f) && f !== "pictures.json" && !/\.DS_Store$/.test(f))
  assert.deepEqual(files.sort(), Object.keys(stamp.pictures).sort(), "nothing else lies there")
})
