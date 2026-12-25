# Art direction

The look we are building, why, and the numbers to build it with. Render only: `src/sim/`
is untouched, and trunks and crowns stay inside the solids in `sim/props.ts`.

> **As shipped.** This is the brief the update was built from. Final colours and light
> levels live in `src/data/tracks/looks.ts` and win where they differ: several were
> brightened or cooled after critique. Measured cost (triangles over every pass, at 6, 12 and
> 24 s): desktop 0.7-1.9M (was 0.6-3.6M), phones 0.24-0.86M (was 0.4-2.0M). Vine Valley,
> Canopy Creek, Coconut Cove and Lava Run got cheaper; Treetop Tangle got dearer. Both
> tiers are still over the budgets in section 13.

## 1. Target look

**A sunlit toy jungle you want to touch.** Chunky, rounded, hand-built shapes with believable
materials: sun-baked clay road with real tooth, waxy leaves that glow when backlit, oiled
timber, chipped paint, plush fur. Light does the drama: one warm low sun, cool blue sky fill,
long soft shadows raking across the road, haze that layers the distance into bands. Shapes stay
cartoon, surfaces and light go modern. Colour is confident, not neon: warm road, cool shadows,
and the brightest and most saturated things on screen are always gameplay. Everything is
recognisable as a silhouette at 100 km/h. The identity is junk karts and gorillas; nothing
borrows another racer's props, characters or course furniture.

## 2. What dates it now (worst first, by screen area)

1. **The road (40–50% of every frame).** A 256 px tile of rectangles stretched over a 19 m wide
   road: blocks smear into dashes, painted ruts read as flat dark bands, "grass" is green
   pixels. No relief, no response to light.
2. **Three-band toon ramp everywhere.** Hard light steps on large smooth forms, no speculars,
   no material difference between fur, log, leaf and enamel.
3. **Faceted leaf masses.** Treetop crowns and the Canopy roof are raw icosahedra tens of
   metres wide with flat fills: the single most "prototype" shape in the game.
4. **Empty, flat distance.** The ground ends in a straight line; fog colour and sky horizon
   colour differ, so a seam shows (glaring on Lava Run: the pinkish sea meets a red sky).
5. **Stripy caterpillar clouds**, the same sprite 26 times, flat-lit.
6. **Barriers** are one brown extruded shape: no bark, no cut ends, hard kinks at every segment.
7. **Lighting has no temperature contrast** and shadows barely register in screenshots.
8. **Hills** show a round-blob camouflage texture (Cove) with no form at mid scale.
9. **Trunks**: 14-sided flat brown columns meeting the crown at a hard line.
10. **Thin things alias**: the composer's target has no MSAA, so fences and fronds crawl.
11. **Bugs to fix on the way.** Vine arches: the torus is turned 90° from its leaves, so it runs
    along the road and shows as a hoop beside floating leaves. `skyDome`, ink and lava shaders
    skip tone mapping and colour-space output, so phones (no OutputPass) see wrong colours.

## 3. Shading model

Replace toon with **stylised PBR**. `toon(color, opts)` stays the one entry point, so models
need no rewrite:

| Tier | Material | Lighting |
|---|---|---|
| Desktop | `MeshStandardMaterial` | sun + weak hemisphere + PMREM environment |
| Phone | `MeshLambertMaterial` | sun + full hemisphere, same colours, maps and vertex AO |

- Extend options with a `kind`: `matte` rough 0.9; `fur` 0.95; `leaf` 0.6; `wood` 0.8;
  `paint` 0.35; `rubber` 0.75; `metal` rough 0.35 metal 0.8; `stone` 0.85; `skin` 0.55.
  Cache by tier + kind + colour. Update the `instanceof MeshToonMaterial` checks in
  `polish.ts` or rim light and ink disappear silently.
- **Environment**: per track, render the sky dome plus a ground-coloured lower hemisphere once
  through `PMREMGenerator.fromScene`, set `scene.environment`, intensity in §12. Dispose the old
  target. Do not include clouds or the sun disc.
- **Baked vertex AO** in `PartBuilder`: `ao = mix(0.62, 1, smoothstep(0, h, y))` over the
  lowest part of a model, and leaf clumps darken toward the crown's centre (0.55 inside, 1
  outside). Multiplied through vertex colours, so phones get it free.
- **Rim** (characters and pickups only): sky-tinted, power 3, strength 0.35, weighted by
  `0.5 + 0.5 * normal.y`.

## 4. Light, tone mapping, shadows

- `NeutralToneMapping`, exposure 1.0: it holds saturated yellows and greens, where ACES greys
  them. Every custom shader ends with `<tonemapping_fragment>` and `<colorspace_fragment>`.
- Sun drops from about 53° to **38°** elevation: direction `(62, 60, 45)` normalised, shared by
  the light, sky disc and shaders as one constant. Lava Run uses 22°.
- Shadows, desktop: PCFSoft 2048², box ±48 m centred **28 m ahead** of the player, far 260,
  `bias -0.0004`, `normalBias 0.05`, `radius 3`. **Snap the box centre to shadow texels** or
  edges shimmer. Karts, trunks, crowns, barriers, arches and ramps cast; tufts, flowers and
  ferns do not.
- Shadow colour comes from the sky fill and must read blue-violet, never black: aim for 45% of
  lit luminance.
- Phones: no shadow maps. Keep the contact blob, and add one baked cue: a soft darkening at the
  foot of barriers in the road shader (last 0.8 m of the road, 25%).
- AO: vertex AO + contact blob only. **No GTAO/SSAO**: it needs a second normal pass over all
  foliage and buys little here.

## 5. Sky, clouds, fog

- Sky shader: three stops (horizon, mid at 18°, zenith), a sun disc with
  `pow(d, 900)` core, `pow(d, 24) * 0.35` halo and `pow(d, 4) * 0.12` warm wash.
- **Horizon colour == fog colour, exactly**, on every track. That removes the seam.
- Clouds: shader on the dome, not sprites. 4-octave value noise on `dir.xz / (dir.y + 0.15)`,
  coverage smoothstep(0.52, 0.72), second sample offset toward the sun for a lit edge, faded out
  below 6° elevation, drift 0.004/s. Phones use a baked 512² noise texture, one fetch per sample.
  Canopy Creek has none.
- Fog: patch the fog chunks so fog colour warms toward the sun:
  `mix(fog, sunGlow, 0.5 * pow(max(dot(view, sun), 0), 6))`. Keep linear near/far.
- **Horizon silhouettes**: two rings of low-poly ridges at 380 m and 620 m, colour
  `mix(green, fog, 0.55)` and `0.8`, 60–110 m tall, no fog on the material. About 400 triangles.
  Not on Canopy Creek; Cove shows them as islands on the sea side.

## 6. Surfaces

All textures are canvas/DataTexture, seeded, tileable, 512², mipmapped, anisotropy 8 (phones 4).
Write one generator: tileable value-noise fBm height → albedo ramp + Sobel normal + roughness.
Budget: 400 ms total generation, built once and shared between tracks.

- **Road (top priority).** UVs in **metres**, tile every 5 m both ways, so nothing stretches.
  Albedo: fBm clay with low contrast (±8% value), scattered pebbles 2–6 cm, small cracks.
  Normal scale 0.7, roughness 0.75–0.95. Break the tiling in shader with a second sample at
  0.23× scale (multiply 0.85–1.1).
  Lane features come from a lateral attribute in the shader, not the texture: two soft worn
  racing ruts 12% darker and smoother, 1.4 m wide with noisy edges; loose lighter dirt between;
  a grass verge in the outer 1.6 m whose edge is noise-thresholded, so it is ragged, not tiled.
- **Bark road (Treetop)**: same scheme. Fibres run along the branch, fBm stretched 8:1, plates
  with dark cracks, moss only in the outer 1.6 m. **No green in the racing area.** Value contrast
  is half of today's.
- **Ground**: world-space UVs, 6 m tile + 41 m macro variation in value (±12%) and hue (toward
  yellow in patches). Delete the drawn circles.
- **Terrain**: vertex colour by height as now × the ground detail texture; steep slopes go to
  rock by smoothstep(0.25, 0.5) on slope with strata normals. No black blotches.
- **Planks**: 5 boards per tile, each its own hue offset, bevelled gaps in the normal map, nail
  heads, grain. The yellow chevron edge stays and gets brighter: `#ffc928` with an emissive 0.15.

## 7. Foliage

- **Leaf clump** replaces every icosahedron crown: a subdivided, noise-displaced core (dark)
  plus 60–90 folded-diamond leaf cards on its surface, tilted out by 25–50°, **normals taken
  from the clump's sphere** so shading stays soft. Leaves are real triangles, no alpha test.
  Three variants. Crown keeps its collision radius: leaves reach at most 1.15× the drawn radius.
- Sizes: broadleaf leaf 0.35 m, giant crown 1.1 m, treetop sea: core only.
- **Colour**: per-instance hue ±4%, value ±12% via `instanceColor`; vertex gradient dark-inside,
  light-top.
- **Translucency** (shader patch on `leaf`): add
  `albedo * sun * 0.45 * pow(max(dot(-view, sun), 0), 3) * thin`, tinted `#c8f060`. Desktop only.
- **Wind** in the vertex shader, one shared `time` uniform: trunk sway
  `sin(t*0.9 + x*0.05 + z*0.07) * 0.012 * y²/9` capped at 0.25 m, leaf flutter
  `sin(t*5 + hash) * 0.04`. Phones get sway only. Sway is visual; never exceed 0.25 m.
- **Palms**: keep the model; bend each leaflet with one more segment, mid-frond droop, value
  gradient from the rib out.
- **Trunks**: 16 sides with fluting (radius ±6%), root flare in the bottom 15%, bark normal map,
  moss tint on one side, limbs vanishing into the crown so there is no flat join.
- **Canopy roof**: clumps of leaf cards at the lattice points, value-lit so it is **lighter
  toward gaps**, with a few open holes where the sunbeams come from. Beams: 14 rather than 34,
  opacity 0.22, soft edges, never at eye level on the racing line.
- **Undergrowth**: ferns become 9 arching fronds, bushes use clumps, tufts become 7 curved blades
  with a tip gradient; group them into drifts rather than an even spread.

## 8. Barriers

- Logs: 10 sides, slight taper, bark normal map, **pale cut ends `#d9b27c` with rings**, value
  jitter ±10% per log, moss on the top of one in four. Overlap neighbours 0.15 m so corners do
  not gap or kink.
- Stakes: varied height and lean, rope wrap `#d8c08a` round every other joint.
- Outside of every corner over 60° total: arrow boards, cream `#fff3d0` with a `#e2432a` chevron,
  one per 10 m, above the logs. Best possible readability gain for the area.
- Vine rails: thicker (0.09), sagging between posts, leaves every metre or so.

## 9. Water and lava

- **Water** (river, creek, fords, sea; one material): `MeshStandardMaterial`, roughness 0.12,
  two scrolling normal maps, shallow → deep colour by UV distance from the edge or depth from
  terrain, white foam band at shorelines from noise-thresholded distance, sun glints from the
  normals. Opacity 0.82 on fords so the road still shows. Phones: Lambert, scrolling
  albedo with the same foam, no normals. The sea fades into the fog colour at the horizon.
- **Lava**: domain-warped fBm, black crust plates `#1a0c0a` parted by glowing cracks
  `#ff5a14` → `#ffd060`, emissive at 2.5× so bloom catches it; front edge stays hottest;
  crust scrolls downhill at 1.2 m/s. The cut-off at `front` stays exactly as is.
- Road near the front gets an orange glow along the last 12 m, in the shader. No new lights.

## 10. Karts and gorillas

- **Fur**: fine noise normal plus rim. No shell fur. A soft lighter value on the shoulders and
  crest; `furDark` underneath. Raise black fur: nothing below `#2a2830` in the lit base, or it
  crushes to a blob.
- **Face**: bigger eyes (white 0.05 → 0.062) with a glossy highlight dot, eyelids following the
  brow. Skin roughness 0.55.
- **Paint** (`paint`): 0.35 roughness picks up the sky. Chamfer every kart box (0.04 m, use
  `RoundedBoxGeometry`, 2 segments). Bathtub: enamel, roughness 0.15. Barrel hoops, pipes,
  axles, springs: `metal`.
- **Wood parts**: grain normal and pale cut ends, as the barriers.
- **Spheres and capsules**: 14×10 → 20×14 on desktop only.
- **Ink outline**: keep, 0.035 → **0.022**, colour `#2a1a14`, characters and karts only. It is
  part of the identity and separates rivals from the road.

## 11. Post stack (desktop)

Render into a HalfFloat composer target with **`samples: 4`** → bloom → grade → OutputPass.

- Bloom: strength 0.28, radius 0.5, threshold 1.0 (HDR only: lava, sun, pickups, boosts).
- Grade: saturation 1.08, contrast 1.05, split tone (shadows × `(0.96, 0.99, 1.06)`, highlights ×
  `(1.04, 1.01, 0.96)`), vignette 0.22.
- No other passes.

## 12. Per-track palette

`skyHorizon` always equals `fog`. Intensities are for the desktop tier; on phones
hemisphere × 2.2 replaces the environment.

| | Vine Valley | Canopy Creek | Treetop Tangle | Coconut Cove | Lava Run |
|---|---|---|---|---|---|
| Mood | golden mid-morning | green cathedral | high, airy, late sun | bright tropical noon | furnace dusk |
| skyTop | `#2f86d8` | `#1d4a36` | `#3a7fd6` | `#1577d4` | `#2a1622` |
| skyMid | `#7cc4ee` | `#4f8a5a` | `#8cc3ee` | `#62bff0` | `#7c2f2a` |
| horizon = fog | `#d6ebdf` | `#8fbf86` | `#f0e3cd` | `#cfeef2` | `#d9764a` |
| fogNear / fogFar | 90 / 420 | 30 / 190 | 110 / 520 | 110 / 560 | 80 / 460 |
| sun | `#ffe2b0` | `#fff0b8` | `#ffd59a` | `#fff0d2` | `#ff9a5c` |
| sunIntensity | 3.4 | 2.4 | 3.4 | 3.8 | 2.6 |
| hemiSky | `#bcdcff` | `#bfe6b0` | `#c4d8ff` | `#c4e8ff` | `#c08a9a` |
| hemiGround | `#7a7a45` | `#3f5a2c` | `#6a7a3c` | `#a89a68` | `#5a2c1c` |
| hemiIntensity | 0.55 | 0.9 | 0.55 | 0.6 | 0.7 |
| envIntensity | 0.55 | 0.6 | 0.55 | 0.6 | 0.5 |
| ground | `#6a9a3a` | `#3f6e30` | `#3f7a30` | `#6fa843` | `#4e4a2c` |
| road base | `#c98f58` | `#a87a4c` | `#94694a` | `#d9ad74` | `#8a5a44` |
| verge | `#7fae3e` | `#4f8a38` | `#6f9a40` | `#8fbe4c` | `#6b6a34` |
| leaf dark / light | `#2f6e34` / `#8cc64a` | `#1f5634` / `#6fb04a` | `#2f6e38` / `#a6c850` | `#23784a` / `#8ed050` | `#3a4a26` / `#7e8436` |
| log | `#8f6038` | `#6e4e34` | `#7a5638` | `#a5794c` | `#5e3c2e` |
| water shallow / deep | `#6fd6cf` / `#1f7fa8` | `#7cc8a0` / `#2a6e62` | none | `#6fe6dc` / `#1478b8` | `#a8604c` / `#4a2a34` |
| clouds | `#ffffff` | none | `#fff2e0` | `#ffffff` | `#5a3438` |

## 13. Tiers and budgets

| | Desktop | Phone |
|---|---|---|
| Triangles in view | ≤ 900 k | ≤ 280 k (never above 1.15× today) |
| Draw calls | ≤ 350 | ≤ 220 |
| Leaf cards per clump | 60–90 | 0–16, core carries the form |
| Broadleaf tree / palm | 4 k / 3 k tris | 1.4 k / 1.5 k tris |
| Materials | Standard + environment | Lambert |
| Normal maps, translucency, flutter | yes | no |
| Shadows, post, ink | yes | no |
| Kept on both | road shader, vertex AO, palette, sky, ridges, sway, arrow boards | same |

Instance scenery in **chunks of about 120 m of track** so frustum culling works: today one
InstancedMesh covers the whole map and every tree is always submitted. This pays for the richer
leaves. Swiftshader stays usable for tests: check tuning with `--mobile` first.

## 14. Readability rules

1. Value order, bright to dark: pickups > ramp edges > road > rivals' ink > verge > scenery.
   Squint at a screenshot: the road must be one continuous light shape.
2. Yellow `#ffc928` belongs to pickups, ramp lips and HUD. No scenery flower, leaf or cloth uses
   it in the driving view beyond small tufts.
3. The road's texture contrast stays under ±10% value, so shells, peels and coconuts show on it.
4. Peels, coconuts and rival karts always have ink (desktop) or rim (all) and a contact shadow.
5. The road edge is marked twice: verge colour change and barrier shadow foot.
6. Every ramp shows its lip from 60 m, and nothing green sits on its face.
7. Fog never hides the next corner: fogNear is at least 80 m, except Canopy Creek (30, with
   lighter fog so barriers silhouette against it).
8. Pickup glow is emissive and blooms; nothing else within 5 m of the racing line may bloom
   except lava and boosts.

## 15. Do not

- No depth of field, film grain, chromatic aberration, lens flares, motion blur or SSAO.
- No ACES. No alpha-tested foliage sheets, no transparent leaves (sorting, overdraw).
- No added dynamic lights beyond the sun, hemisphere and the existing crater and fissure glows.
- No photoreal noise: every texture must still look designed at 2 m and calm at 40 m.
- No geometry over the road below 5 m; no trunk or crown larger than its solid.
- No new physics, seeded placement or `Track` edits to suit a visual.
- No external assets, fonts or new dependencies.
- No random per frame shimmer: wind and water are smooth functions of time.

## 16. Landmarks

One per track, over 25 m tall or 50 m long, standing where the course points at it for a stretch:
Vine Valley a gorilla's head in rock beyond the start straight; Canopy Creek a waterfall in a
shaft of light; Treetop Tangle a lantern-lit treehouse village; Coconut Cove the wrecked
freighter the karts were built from; Lava Run burning watchtowers. The silhouette must be
nameable at 150 m through the haze. Faces need the sun on them: it stands toward +X +Z on every track.

## 17. Build order

1. Material factory, tone mapping, environment, palette, horizon = fog. 2. Road and bark shader.
3. Sky and clouds, ridges. 4. Leaf clumps, trunks, canopy, chunking. 5. Shadows, MSAA, post.
6. Barriers, planks, arch fix, arrow boards. 7. Ground and terrain. 8. Karts and gorillas.
9. Water and lava. 10. Wind and translucency.
Shoot all five tracks after steps 1, 2, 4 and 10 with `tools/looks.ts`.
