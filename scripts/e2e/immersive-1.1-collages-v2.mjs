import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const WORKTREE = process.cwd()
const AFTER_V1_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/after')
const AFTER_V2_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/after-v2')
const OUT_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/collages')
const ARTIFACT_OUT = process.env.COLLAGE_ARTIFACT_DIR ?? ''

await mkdir(OUT_DIR, { recursive: true })
if (ARTIFACT_OUT) await mkdir(ARTIFACT_OUT, { recursive: true })

async function savePng(canvas, outName) {
  const png = canvas.toBuffer('image/png')
  const outPath = resolve(OUT_DIR, outName)
  await writeFile(outPath, png)
  if (ARTIFACT_OUT) await writeFile(resolve(ARTIFACT_OUT, outName), png)
  return {
    name: outName,
    path: outPath,
    width: canvas.width,
    height: canvas.height,
    bytes: png.length,
    sha256: createHash('sha256').update(png).digest('hex'),
  }
}

async function makeV1VsV2Comparison({
  outName,
  title,
  subtitle,
  v1DeskPath,
  v1DeskLabel,
  v2DeskPath,
  v2DeskLabel,
  v1PhonePath,
  v1PhoneLabel,
  v2PhonePath,
  v2PhoneLabel,
  footerText,
}) {
  const [v1Desk, v2Desk, v1Phone, v2Phone] = await Promise.all([
    loadImage(v1DeskPath),
    loadImage(v2DeskPath),
    loadImage(v1PhonePath),
    loadImage(v2PhonePath),
  ])

  const pad = 28
  const gap = 22
  const headerH = 82
  const labelH = 34
  const panelH = 450
  const panels = [
    { img: v1Desk, w: Math.round(panelH * (v1Desk.width / v1Desk.height)), h: panelH, label: v1DeskLabel, accent: '#f59e0b', text: '#fde68a' },
    { img: v2Desk, w: Math.round(panelH * (v2Desk.width / v2Desk.height)), h: panelH, label: v2DeskLabel, accent: '#10b981', text: '#a7f3d0' },
    { img: v1Phone, w: Math.round(panelH * (v1Phone.width / v1Phone.height)), h: panelH, label: v1PhoneLabel, accent: v1PhoneLabel.startsWith('v2') ? '#10b981' : '#f59e0b', text: v1PhoneLabel.startsWith('v2') ? '#a7f3d0' : '#fde68a' },
    { img: v2Phone, w: Math.round(panelH * (v2Phone.width / v2Phone.height)), h: panelH, label: v2PhoneLabel, accent: '#10b981', text: '#a7f3d0' },
  ]
  const width = pad * 2 + panels.reduce((s, p) => s + p.w, 0) + gap * (panels.length - 1)
  const height = headerH + labelH + panelH + 46

  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0d1016'
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(title, pad, 38)
  ctx.fillStyle = '#94a3b8'
  ctx.font = '400 14px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(subtitle, pad, 62)

  const y = headerH + labelH
  let x = pad
  for (const p of panels) {
    ctx.fillStyle = p.accent
    ctx.fillRect(x, headerH + 6, 7, 20)
    ctx.fillStyle = p.text
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif'
    ctx.fillText(p.label, x + 13, headerH + 21)
    ctx.strokeStyle = p.accent
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 2
    ctx.strokeRect(x - 1, y - 1, p.w + 2, p.h + 2)
    ctx.globalAlpha = 1
    ctx.drawImage(p.img, x, y, p.w, p.h)
    x += p.w + gap
  }

  ctx.fillStyle = '#cbd5e1'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(footerText, pad, y + panelH + 28)

  return savePng(canvas, outName)
}

async function makeComposerAndToolsCollage() {
  const [hopExp, gdTools, liveComp] = await Promise.all([
    loadImage(resolve(AFTER_V2_DIR, 'scenery-hopfield-desktop-composer-expanded.png')),
    loadImage(resolve(AFTER_V2_DIR, 'scenery-gradient-descent-desktop-tools-expanded.png')),
    loadImage(resolve(AFTER_V2_DIR, 'live-stack-composer-coexistence.png')),
  ])

  const pad = 28
  const gap = 22
  const headerH = 82
  const labelH = 34
  const panelW = 620
  const panelH = Math.round((panelW * 900) / 1440) // 388
  const width = pad * 2 + panelW * 3 + gap * 2
  const height = headerH + labelH + panelH + 46

  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0d1016'
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('Immersive 1.1 Controls & Framing — Composer Coexistence & Zero-Collision Expanded Tools', pad, 38)
  ctx.fillStyle = '#94a3b8'
  ctx.font = '400 14px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('136/136 assertions passed · 0.0px² overlap across Desktop, Tablet, and Phone · Live signed-in composer expands (48→96px), selects text, and sends HTTP 201', pad, 62)

  const y = headerH + labelH
  const items = [
    { img: hopExp, label: 'Hopfield: Multi-line Composer Expanded (0.0px² overlap)' },
    { img: gdTools, label: 'Gradient Descent: Expanded Probe + Compare (0.0px² collision)' },
    { img: liveComp, label: 'Live Signed-In Shell: Composer Typing, Selection & HTTP 201 Send' },
  ]
  let x = pad
  for (const item of items) {
    ctx.fillStyle = '#38bdf8'
    ctx.fillRect(x, headerH + 6, 7, 20)
    ctx.fillStyle = '#e0f2fe'
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif'
    ctx.fillText(item.label, x + 13, headerH + 21)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)'
    ctx.lineWidth = 2
    ctx.strokeRect(x - 1, y - 1, panelW + 2, panelH + 2)
    ctx.drawImage(item.img, x, y, panelW, panelH)
    x += panelW + gap
  }

  ctx.fillStyle = '#a7f3d0'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('All controls built on scenerystack/sun RectangularPushButton (≥38px desktop / ≥44px phone, ≥12px text, zero <0.99 shrinking transforms) with pointer + keyboard disclosure.', pad, y + panelH + 28)

  return savePng(canvas, 'collage-controls-composer-v2.png')
}

const results = [
  await makeV1VsV2Comparison({
    outName: 'collage-hopfield-v2-before-after.png',
    title: 'Hopfield Associative Memory — Framing & Shared Control Preset (1.1 v1 → 1.1 v2)',
    subtitle: 'Subject-first fitSubject framing (Desktop 53→62.3px cells, Phone 15→33.0px cells) · Store Memory moved beside memories · Zero top-right 5-button bar',
    v1DeskPath: resolve(AFTER_V1_DIR, 'hopfield-1.1-after-dark.png'),
    v1DeskLabel: 'v1 Desktop (53px cells, top-right bar)',
    v2DeskPath: resolve(AFTER_V2_DIR, 'scenery-hopfield-desktop-dark.png'),
    v2DeskLabel: 'v2 Desktop (62.3px cells, composer-above preset)',
    v1PhonePath: resolve(AFTER_V1_DIR, 'hopfield-1.1-after-mobile.png'),
    v1PhoneLabel: 'v1 Phone (15px cells)',
    v2PhonePath: resolve(AFTER_V2_DIR, 'scenery-hopfield-phone-dark.png'),
    v2PhoneLabel: 'v2 Phone (33.0px cells)',
    footerText: 'Shared @theorem/scenery preset: compact Energy probe pill + Keep-first compare button + prominent Retrieve + contextual More disclosure + Store Memory beside memories.',
  }),
  await makeV1VsV2Comparison({
    outName: 'collage-gradient-descent-v2-before-after.png',
    title: 'Gradient Descent Landscape — Light-Mode Presence & Shared Control Preset (1.1 v1 → 1.1 v2)',
    subtitle: 'Restored oceanic-blue light-mode contour hierarchy · Run/Pause primary + contextual Step + Presets disclosure · Zero <0.99 scale shrinking across Tablet & Phone',
    v1DeskPath: resolve(AFTER_V1_DIR, 'gradient-descent-1.1-after-light.png'),
    v1DeskLabel: 'v1 Light Desktop (faint field, top-right presets)',
    v2DeskPath: resolve(AFTER_V2_DIR, 'scenery-gradient-descent-desktop-light.png'),
    v2DeskLabel: 'v2 Light Desktop (rich contours, Run/Pause preset)',
    v1PhonePath: resolve(AFTER_V2_DIR, 'scenery-gradient-descent-tablet-light.png'),
    v1PhoneLabel: 'v2 Tablet Light (768×1024)',
    v2PhonePath: resolve(AFTER_V2_DIR, 'scenery-gradient-descent-phone-light.png'),
    v2PhoneLabel: 'v2 Phone Light (390×844)',
    footerText: 'Subject fills 75.4% clear height on desktop and 85.4% width on phone; Probe & Compare stay compact by default and expand with 0.0px² collision.',
  }),
  await makeComposerAndToolsCollage(),
]

console.log(JSON.stringify(results, null, 2))
