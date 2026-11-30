// Publishes the desktop wallpaper and this window's on-screen position as CSS
// variables. glass.css paints a blurred copy of the wallpaper behind each
// top-level glass surface, offset so it shows exactly the part of the desktop
// that sits behind that surface, and it follows the window while dragged.
const root = document.documentElement
const SURFACES = '.pet-launcher, .reminder-toast, .glass-backdrop'
let ready = false

function measureSurfaces() {
  if (!ready) return
  for (const element of document.querySelectorAll(SURFACES)) {
    const rect = element.getBoundingClientRect()
    element.style.setProperty('--sx', `${Math.round(rect.left)}px`)
    element.style.setProperty('--sy', `${Math.round(rect.top)}px`)
  }
}

function applyBounds(bounds) {
  if (!bounds || !bounds.display) return
  if (!bounds.primary) {
    // The wallpaper copy only matches the primary display; others get the plain tint.
    root.classList.remove('has-wallpaper')
    return
  }
  root.classList.add('has-wallpaper')
  root.style.setProperty('--wp-x', `${bounds.x - bounds.display.x}px`)
  root.style.setProperty('--wp-y', `${bounds.y - bounds.display.y}px`)
  root.style.setProperty('--wp-w', `${bounds.display.width}px`)
  root.style.setProperty('--wp-h', `${bounds.display.height}px`)
  measureSurfaces()
}

export async function initGlassWallpaper() {
  const api = window.desktopAPI
  if (!api?.getWallpaper) return
  try {
    const wallpaper = await api.getWallpaper(false)
    if (!wallpaper?.dataUrl) return
    root.style.setProperty('--wp-image', `url("${wallpaper.dataUrl}")`)
    ready = true
    applyBounds(wallpaper.bounds)
    api.onWindowBounds?.(applyBounds)
    // Surfaces mount/unmount (toast, panel) and move with layout; re-measure
    // on DOM changes and resizes, coalesced to one frame.
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; measureSurfaces() })
    }
    new MutationObserver(schedule).observe(document.getElementById('root'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    new ResizeObserver(schedule).observe(document.body)
    window.addEventListener('resize', schedule)
  } catch {}
}
