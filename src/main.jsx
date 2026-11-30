import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./styles.css";
import "./glass.css";
import { initGlassWallpaper } from "./glass-wallpaper.js";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

initGlassWallpaper();

if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
  let hadController = Boolean(navigator.serviceWorker.controller)
  let refreshOnReturn = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) refreshOnReturn = true
    hadController = true
  })
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js')
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return
        if (refreshOnReturn) window.location.reload()
        else registration.update().catch(() => {})
      })
      registration.update().catch(() => {})
    } catch {}
  })
}
