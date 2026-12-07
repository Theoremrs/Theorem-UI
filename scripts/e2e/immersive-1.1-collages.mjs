import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const WORKTREE = process.cwd()
const BEFORE_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/before')
const AFTER_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/after')
const OUT_DIR = resolve(WORKTREE, 'docs/plans/evidence/immersive-1.1/collages')
const ARTIFACT_OUT = process.env.COLLAGE_ARTIFACT_DIR ?? ''

await mkdir(OUT_DIR, { recursive: true })
if (ARTIFACT_OUT) await mkdir(ARTIFACT_OUT, { recursive: true })

async function makeSideBySideCollage({
  outName,
  title,
  subtitle,
  leftPath,
  leftLabel,
  leftNotes,
  rightPath,
  rightLabel,
  rightNotes,
}) {
  const [leftImg, rightImg] = await Promise.all([loadImage(leftPath), loadImage(rightPath)])
  const panelW = 860
  const panelH = Math.round((panelW * 900) / 1440) // 538
  const pad = 28
  const gap = 24
  const headerH = 82
  const labelH = 38
  const footerH = 44
  const width = pad * 2 + panelW * 2 + gap
  const height = headerH + labelH + panelH + footerH + pad

  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')

  // Background
  ctx.fillStyle = '#0d1016'
  ctx.fillRect(0, 0, width, height)

  // Header
  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(title, pad, 38)
  ctx.fillStyle = '#94a3b8'
  ctx.font = '400 14px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(subtitle, pad, 62)

  // Left card (BEFORE)
  const leftX = pad
  const imgY = headerH + labelH
  ctx.fillStyle = '#ef4444'
  ctx.fillRect(leftX, headerH + 6, 8, 22)
  ctx.fillStyle = '#fecaca'
  ctx.font = '700 15px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(leftLabel, leftX + 16, headerH + 22)

  ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)'
  ctx.lineWidth = 2
  ctx.strokeRect(leftX - 1, imgY - 1, panelW + 2, panelH + 2)
  ctx.drawImage(leftImg, leftX, imgY, panelW, panelH)

  ctx.fillStyle = '#cbd5e1'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(leftNotes, leftX, imgY + panelH + 26)

  // Right card (AFTER)
  const rightX = pad + panelW + gap
  ctx.fillStyle = '#10b981'
  ctx.fillRect(rightX, headerH + 6, 8, 22)
  ctx.fillStyle = '#a7f3d0'
  ctx.font = '700 15px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(rightLabel, rightX + 16, headerH + 22)

  ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)'
  ctx.lineWidth = 2
  ctx.strokeRect(rightX - 1, imgY - 1, panelW + 2, panelH + 2)
  ctx.drawImage(rightImg, rightX, imgY, panelW, panelH)

  ctx.fillStyle = '#a7f3d0'
  ctx.font = '400 13px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText(rightNotes, rightX, imgY + panelH + 26)

  const png = canvas.toBuffer('image/png')
  const outPath = resolve(OUT_DIR, outName)
  await writeFile(outPath, png)
  if (ARTIFACT_OUT) await writeFile(resolve(ARTIFACT_OUT, outName), png)
  return {
    name: outName,
    path: outPath,
    width,
    height,
    bytes: png.length,
    sha256: createHash('sha256').update(png).digest('hex'),
  }
}

async function makeToolkitAndResponsiveCollage() {
  const [primImg, tabImg, mobImg] = await Promise.all([
    loadImage(resolve(AFTER_DIR, 'primitives-1.1-after-dark.png')),
    loadImage(resolve(AFTER_DIR, 'hopfield-1.1-after-tablet.png')),
    loadImage(resolve(AFTER_DIR, 'hopfield-1.1-after-mobile.png')),
  ])

  const pad = 28
  const gap = 22
  const headerH = 82
  const labelH = 34
  const mainW = 920
  const mainH = Math.round((mainW * 900) / 1440) // 575
  const tabW = Math.round((mainH * 768) / 1024) // 431
  const mobW = Math.round((mainH * 390) / 844) // 266
  const width = pad * 2 + mainW + tabW + mobW + gap * 2
  const height = headerH + labelH + mainH + 40

  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0d1016'
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('Immersive Artifact Framework 1.1 — Complete 6-Primitive Toolkit & Responsive Viewports', pad, 38)
  ctx.fillStyle = '#94a3b8'
  ctx.font = '400 14px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.fillText('All 6 rendered SceneryStack primitives live on one Display (grab, paint, connect, probe, compare, edit) + tablet (768×1024) & narrow mobile (390×844) · Zero visible sliders', pad, 62)

  const y = headerH + labelH
  const drawPanel = (img, x, w, h, label) => {
    ctx.fillStyle = '#38bdf8'
    ctx.fillRect(x, headerH + 6, 7, 20)
    ctx.fillStyle = '#e0f2fe'
    ctx.font = '700 14px -apple-system, BlinkMacSystemFont, sans-serif'
    ctx.fillText(label, x + 14, headerH + 21)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)'
    ctx.lineWidth = 2
    ctx.strokeRect(x - 1, y - 1, w + 2, h + 2)
    ctx.drawImage(img, x, y, w, h)
  }

  drawPanel(primImg, pad, mainW, mainH, 'All 6 Rendered Primitives Live (1440×900 dark)')
  drawPanel(tabImg, pad + mainW + gap, tabW, mainH, 'Hopfield Tablet (768×1024)')
  drawPanel(mobImg, pad + mainW + gap + tabW + gap, mobW, mainH, 'Hopfield Mobile (390×844)')

  const png = canvas.toBuffer('image/png')
  const outName = 'collage-primitives-and-responsive.png'
  const outPath = resolve(OUT_DIR, outName)
  await writeFile(outPath, png)
  if (ARTIFACT_OUT) await writeFile(resolve(ARTIFACT_OUT, outName), png)
  return {
    name: outName,
    path: outPath,
    width,
    height,
    bytes: png.length,
    sha256: createHash('sha256').update(png).digest('hex'),
  }
}

const manifest = [
  await makeSideBySideCollage({
    outName: 'collage-hopfield-before-after.png',
    title: 'Hopfield Associative Memory — Before (1.0) vs After (1.1 Direct SceneryStack)',
    subtitle: 'Controlled reference (SPEC §7.1) · 1440×900 dark · Browser compositor screenshots',
    leftPath: resolve(BEFORE_DIR, 'hopfield-1.0-before.png'),
    leftLabel: 'BEFORE (1.0) — Titled dashboard cards + 2 visible sliders',
    leftNotes: 'Header + prose + 3 boxed cards, 2 <input type="range"> sliders, caption clipped behind composer',
    rightPath: resolve(AFTER_DIR, 'hopfield-1.1-after-dark.png'),
    rightLabel: 'AFTER (1.1) — Full-bleed SceneryStack stage + SceneryRegionBrush + zero sliders',
    rightNotes: 'Subject fills 1440×900 stage; direct 8×8 Scenery brush grid, ProbeGate & CompareKeep, 0 sliders',
  }),
  await makeSideBySideCollage({
    outName: 'collage-gradient-descent-before-after.png',
    title: 'Gradient Descent Landscape — Before (1.0) vs After (1.1 Direct SceneryStack)',
    subtitle: 'Rotated quadratic E(x,y) = ½u² + 1/16 v² (P-01 oracle) · 1440×900 light',
    leftPath: resolve(BEFORE_DIR, 'gradient-descent-1.0-before.png'),
    leftLabel: 'BEFORE (1.0) — Hand-rolled canvas + Parameters drawer',
    leftNotes: 'Custom canvas picking & parameter panel; not built on public SceneryStack components',
    rightPath: resolve(AFTER_DIR, 'gradient-descent-1.1-after-light.png'),
    rightLabel: 'AFTER (1.1) — SceneryStack Display + GrabHandle + VectorHandle + Probe + Compare',
    rightNotes: 'Direct Scenery Path contours, RichDragListener handle, −α∇E vector handle, Energy probe, 0 sliders',
  }),
  await makeSideBySideCollage({
    outName: 'collage-pendulum-before-after.png',
    title: 'Constrained Pendulum — Before (1.0) vs After (1.1 Direct SceneryStack)',
    subtitle: 'Radial circle constraint L = 2 around pivot (0, 0) (P-01 constraint oracle) · 1440×900 light',
    leftPath: resolve(BEFORE_DIR, 'pendulum-1.0-before.png'),
    leftLabel: 'BEFORE (1.0) — Hand-drawn canvas pendulum',
    leftNotes: 'Ad-hoc canvas drag plumbing; host-only fixture glue',
    rightPath: resolve(AFTER_DIR, 'pendulum-1.1-after-light.png'),
    rightLabel: 'AFTER (1.1) — SceneryGrabHandle radial projection + SceneryProbeGate',
    rightNotes: 'Real SceneryStack Display/RichDragListener radial projection + Radial Distance probe, 0 sliders',
  }),
  await makeToolkitAndResponsiveCollage(),
]

await writeFile(resolve(OUT_DIR, 'collages-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify(manifest, null, 2))
