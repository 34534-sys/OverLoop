// Injected into every page while recording: a Thai caption bar and a highlight ring.
(() => {
  if (window.__tutorial) return;
  const css = document.createElement("style");
  css.textContent = `
    #tut-cap{position:fixed;left:12px;right:12px;top:12px;z-index:2147483647;padding:12px 16px;border-radius:14px;
      background:rgba(15,23,20,.88);color:#fff;font:600 18px/1.45 "Noto Sans Thai",system-ui,sans-serif;
      box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none;transition:opacity .2s}
    #tut-ring{position:fixed;z-index:2147483646;border:4px solid #f5a524;border-radius:14px;pointer-events:none;
      box-shadow:0 0 0 9999px rgba(0,0,0,.18);transition:all .25s}
    nextjs-portal{display:none!important}`;
  document.documentElement.appendChild(css);
  const cap = document.createElement("div"); cap.id = "tut-cap"; cap.style.opacity = "0";
  const ring = document.createElement("div"); ring.id = "tut-ring"; ring.style.display = "none";
  document.documentElement.append(cap, ring);
  window.__tutorial = {
    caption(text) { cap.textContent = text; cap.style.opacity = text ? "1" : "0"; },
    ring(rect) {
      if (!rect) { ring.style.display = "none"; return; }
      Object.assign(ring.style, { display: "block", left: rect.x - 6 + "px", top: rect.y - 6 + "px",
        width: rect.width + 12 + "px", height: rect.height + 12 + "px" });
    },
  };
})();
