const { nativeImage, screen } = require('electron')
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

let cached = null

function queryRegistryWallpaper() {
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], { windowsHide: true, timeout: 3000 }, (error, stdout) => {
      if (error) return resolve(null)
      const match = /WallPaper\s+REG_SZ\s+(.+)/i.exec(String(stdout))
      resolve(match ? match[1].trim() : null)
    })
  })
}

async function findWallpaperPath() {
  const candidates = []
  if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper'))
  const registry = await queryRegistryWallpaper()
  if (registry) candidates.push(registry)
  return candidates.find((file) => {
    try { return fs.statSync(file).isFile() } catch { return false }
  }) || null
}

// Read-only: loads the current desktop wallpaper, scales it to cover the primary
// display, and returns a JPEG data URL. Nothing is written to disk.
async function loadWallpaper(force = false) {
  if (cached && !force) return cached
  const file = await findWallpaperPath()
  if (!file) return null
  const image = nativeImage.createFromBuffer(fs.readFileSync(file))
  if (image.isEmpty()) return null
  const { width, height } = screen.getPrimaryDisplay().size
  const source = image.getSize()
  const scale = Math.max(width / source.width, height / source.height)
  const scaledWidth = Math.max(width, Math.round(source.width * scale))
  const scaledHeight = Math.max(height, Math.round(source.height * scale))
  const resized = image.resize({ width: scaledWidth, height: scaledHeight, quality: 'good' })
  const cropped = resized.crop({ x: Math.floor((scaledWidth - width) / 2), y: Math.floor((scaledHeight - height) / 2), width, height })
  cached = { dataUrl: `data:image/jpeg;base64,${cropped.toJPEG(82).toString('base64')}`, width, height }
  return cached
}

module.exports = { loadWallpaper }
