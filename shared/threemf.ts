// Writes a 3MF with one part per colour.
//
// "standard" is plain 3MF with base materials. Bambu Studio (checked with 2.9) opens its
// colour import for it and matches every colour to a filament. It does so only while the
// file has no Metadata/*.config, so do not add those here.
// For OrcaSlicer (checked with 2.3.2), which ignores base materials, they are added. The
// printer must be named too: picking one after opening throws the filament colours away.
import { strToU8, zipSync } from "fflate"
import type { Doc } from "./doc.ts"
import { bodies, build, layout } from "./solid.ts"

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
const n = (v: number) => String(+v.toFixed(4))
/** Middle of the plate; fits every bed from the A1 mini (180 mm) up. */
const CENTRE = 90

export const fileName = (d: Doc) =>
  (d.name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "mini") + ".3mf"

/** OrcaSlicer's own preset names: printer, process, filament. All with a 0.4 mm nozzle. */
export const ORCA_PRINTERS: Record<string, { name: string; process: string; filament: string }> = {
  a1mini: { name: "Bambu Lab A1 mini", process: "A1M", filament: "A1M" },
  a1: { name: "Bambu Lab A1", process: "A1", filament: "A1" },
  p1s: { name: "Bambu Lab P1S", process: "X1C", filament: "X1C" },
  p2s: { name: "Bambu Lab P2S", process: "P2S", filament: "P2S" },
  x1c: { name: "Bambu Lab X1 Carbon", process: "X1C", filament: "X1C" },
  h2s: { name: "Bambu Lab H2S", process: "H2S", filament: "H2S" },
}

/** `key` if there is such a printer. It may be anything somebody sent. */
export const orcaPrinter = (key: unknown) => (typeof key === "string" && Object.hasOwn(ORCA_PRINTERS, key) ? key : undefined)

/** `orca`: a key of ORCA_PRINTERS for a file with OrcaSlicer settings. */
export function to3mf(d: Doc, orca?: string): Uint8Array<ArrayBuffer> | null {
  const model = build(d), printer = orca ? ORCA_PRINTERS[orca] : undefined
  if (!model) return null
  const filaments = [...new Set(bodies(model).flatMap((b) => b.parts.map((p) => p.hex)))]
  const { places, size } = layout(model)

  let id = 1
  const meshes: string[] = [], groups: string[] = [], items: string[] = [], objects: string[] = [], instances: string[] = []
  for (const { body, x, y } of places) {
    const partIds: number[] = []
    for (const p of body.parts) {
      partIds.push(++id)
      let v = "", t = ""
      for (let i = 0; i < p.positions.length; i += 3) v += `<vertex x="${n(p.positions[i]!)}" y="${n(p.positions[i + 1]!)}" z="${n(p.positions[i + 2]!)}"/>`
      for (let i = 0; i < p.triangles.length; i += 3) t += `<triangle v1="${p.triangles[i]}" v2="${p.triangles[i + 1]}" v3="${p.triangles[i + 2]}"/>`
      meshes.push(`<object id="${id}" name="${esc(p.name)}" type="model" pid="1" pindex="${filaments.indexOf(p.hex)}"><mesh><vertices>${v}</vertices><triangles>${t}</triangles></mesh></object>`)
    }
    const whole = ++id
    groups.push(`<object id="${whole}" name="${esc(body.name)}" type="model"><components>${partIds.map((p) => `<component objectid="${p}"/>`).join("")}</components></object>`)
    items.push(`<item objectid="${whole}" transform="1 0 0 0 1 0 0 0 1 ${n(CENTRE - size[0] / 2 + x - body.origin[0])} ${n(CENTRE - size[1] / 2 + y - body.origin[1])} 0" printable="1"/>`)
    objects.push(`  <object id="${whole}">
    <metadata key="name" value="${esc(body.name)}"/>
    <metadata key="extruder" value="${filaments.indexOf(body.parts[0]!.hex) + 1}"/>
${body.parts.map((p, i) => `    <part id="${partIds[i]}" subtype="normal_part">
      <metadata key="name" value="${esc(p.name)}"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
      <metadata key="extruder" value="${filaments.indexOf(p.hex) + 1}"/>
    </part>`).join("\n")}
  </object>`)
    instances.push(`    <model_instance><metadata key="object_id" value="${whole}"/><metadata key="instance_id" value="0"/></model_instance>`)
  }

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
  const files: Record<string, string> = {
    "[Content_Types].xml": `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="application/octet-stream"/></Types>`,
    "_rels/.rels": `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    "3D/3dmodel.model": `${xml}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${esc(d.name)}</metadata><metadata name="Application">Gridlings</metadata><resources><basematerials id="1">${filaments.map((f) => `<base name="${f}" displaycolor="${f.toUpperCase()}FF"/>`).join("")}</basematerials>${meshes.join("")}${groups.join("")}</resources><build>${items.join("")}</build></model>`,
  }
  const process = `0.20mm Standard @BBL ${printer?.process}`, filament = `Bambu PLA Basic @BBL ${printer?.filament}`
  if (printer) Object.assign(files, {
    "Metadata/model_settings.config": `${xml}<config>\n${objects.join("\n")}\n  <plate>\n    <metadata key="plater_id" value="1"/>\n${instances.join("\n")}\n  </plate>\n</config>\n`,
    "Metadata/project_settings.config": JSON.stringify({
      from: "project", name: "project_settings", version: "2.3.2.60",
      printer_model: printer.name, printer_variant: "0.4", nozzle_diameter: ["0.4"],
      printer_settings_id: `${printer.name} 0.4 nozzle`,
      print_settings_id: process, filament_settings_id: filaments.map(() => filament),
      inherits_group: [process, ...filaments.map(() => filament), `${printer.name} 0.4 nozzle`],
      different_settings_to_system: ["layer_height;initial_layer_print_height", ...filaments.map(() => ""), ""],
      filament_colour: filaments.map((f) => f.toUpperCase()), filament_type: filaments.map(() => "PLA"),
      // Orca's default spot for the prime tower is off the plate on an A1 mini.
      wipe_tower_x: ["60"], wipe_tower_y: [n(CENTRE + size[1] / 2 + 10)],
      layer_height: String(d.print.layer), initial_layer_print_height: String(d.print.layer),
    }, null, 2),
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 })
}
