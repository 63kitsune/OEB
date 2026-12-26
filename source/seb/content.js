const SEB_SCHEME = /^(?:sebs?):\/\//i;
const SEB_FILE = /(?:^|[/?=&])[^/?=&]*\.seb(?:$|[?#&])/i;
const STARTUP_FRAME_ID = "seb-local-startup-frame";
const TASKBAR_FRAME_ID = "seb-local-taskbar-frame";
const QUIT_FRAME_ID = "seb-local-quit-frame";
const QUIT_BLACKOUT_ID = "seb-local-quit-blackout";
const PENDING_CAPTURE_KEY = "oeb-pending-seb-capture-v1";
const IS_TOP_FRAME = window === window.top;
let cancelStartup;
let hoveredCursorElement;
let cursorProbeActive = false;
let presentationSettings = { showStartupAnimation: true, taskbarMode: "auto", taskbarScale: 100, config: { taskbar: {} } };

browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!IS_TOP_FRAME && request?.type?.startsWith("SEB_")) {
    if (request.type === "SEB_APPLY_PRESENTATION") setDefaultCursor(request.settings?.defaultWindowsCursor);
    if (request.type === "SEB_UNLOAD_PRESENTATION") setDefaultCursor(false);
    return false;
  }
  switch (request?.type) {
    case "SEB_SHOW_STARTUP":
      showStartup(request.settings || {});
      sendResponse({ ok: true });
      break;
    case "SEB_APPLY_PRESENTATION":
      applyPresentation(request.settings || {});
      if (request.settings?.fullscreenOnReload && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
      sendResponse({ ok: true });
      break;
    case "SEB_UNLOAD_PRESENTATION":
      removePresentation();
      sendResponse({ ok: true });
      break;
    case "SEB_BEGIN_QUIT_BLACKOUT": {
      document.documentElement.setAttribute("data-oeb-quit-blackout", request.showCursor ? "show" : "hide");
      let blackoutStyle = document.getElementById("oeb-quit-blackout-style");
      if (!blackoutStyle) {
        blackoutStyle = document.createElement("style");
        blackoutStyle.id = "oeb-quit-blackout-style";
        blackoutStyle.textContent = `
          html[data-oeb-quit-blackout="hide"],
          html[data-oeb-quit-blackout="hide"] * { cursor: none !important; }
          html[data-oeb-quit-blackout="show"],
          html[data-oeb-quit-blackout="show"] * { cursor: default !important; }
        `;
        document.documentElement.append(blackoutStyle);
      }
      let blackout = document.getElementById(QUIT_BLACKOUT_ID);
      if (!blackout) {
        blackout = document.createElement("div");
        blackout.id = QUIT_BLACKOUT_ID;
        blackout.setAttribute("aria-hidden", "true");
        blackout.style.cssText = "position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;background:#000!important;z-index:2147483647!important;";
        document.documentElement.append(blackout);
      }
      blackout.style.setProperty("cursor", request.showCursor ? "default" : "none", "important");
      let answered = false;
      const acknowledge = () => {
        if (answered) return;
        answered = true;
        sendResponse({ ok: true });
      };
      requestAnimationFrame(() => setTimeout(acknowledge, 0));
      setTimeout(acknowledge, 150);
      return true;
    }
    case "SEB_END_QUIT_BLACKOUT":
      document.getElementById(QUIT_BLACKOUT_ID)?.remove();
      document.getElementById("oeb-quit-blackout-style")?.remove();
      document.documentElement.removeAttribute("data-oeb-quit-blackout");
      sendResponse({ ok: true });
      break;
    case "SEB_RESET_MOODLE_ACCESS":
      resetMoodleSebAccess(request.cmid).then(sendResponse);
      return true;
    default:
      return false;
  }
  return false;
});

document.addEventListener("click", (event) => {
  if (event.button !== 0 || event.defaultPrevented) return;

  const target = event.target instanceof Element ? event.target : null;
  const control = target?.closest("a, button, input[type=button], input[type=submit]");
  if (!control) return;

  const url = findUrl(control);
  if (url && isSebUrl(url)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    sendUrl(url, "detected page control");
  }
}, true);

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;

  const submitter = event.submitter;
  const action = submitter?.getAttribute("formaction") || form.action;
  if (!isSebUrl(action)) return;

  const formData = new FormData(form, submitter || undefined);
  if (Array.from(formData.values()).some((value) => value instanceof File && value.size > 0)) return;

  const method = (submitter?.getAttribute("formmethod") || form.method || "GET").toUpperCase();
  const params = new URLSearchParams();
  for (const [key, value] of formData) params.append(key, String(value));

  let url = new URL(action, location.href);
  let body;
  if (method === "GET") {
    for (const [key, value] of params) url.searchParams.append(key, value);
  } else if (method === "POST") {
    body = params.toString();
  } else {
    return;
  }

  event.preventDefault();
  event.stopImmediatePropagation();
  sendUrl(url.href, "detected page form", method, body);
}, true);

function findUrl(control) {
  const candidates = [
    control.href,
    control.dataset?.url,
    control.dataset?.href,
    control.getAttribute?.("data-download-url"),
    control.getAttribute?.("formaction")
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const resolved = SEB_SCHEME.test(candidate) ? candidate : new URL(candidate, location.href).href;
      if (isSebUrl(resolved)) return resolved;
    } catch {
      // Try the next candidate.
    }
  }
}

function isSebUrl(url) {
  if (SEB_SCHEME.test(url) || SEB_FILE.test(url)) return true;
  try {
    return /\/mod\/quiz\/accessrule\/seb\/config\.php$/i.test(new URL(url, location.href).pathname);
  } catch { return false; }
}

async function sendUrl(url, source, method = "GET", body, canRecover = true) {
  showLinkStatus("Loading the SEB configuration…");
  try {
    const response = await browser.runtime.sendMessage({
    type: "SEB_CAPTURE_URL",
    url,
    source,
    autoLaunch: true,
    method,
    body,
    pageUrl: location.href
    });
    if (!response?.ok) throw new Error(response?.error || "Could not load the configuration. Reload this page and try again.");
    if (response.state?.status === "password-needed") {
      showLinkStatus("This SEB file needs a password. Open the OEB popup to unlock it.");
    } else {
      document.getElementById("oeb-seb-link-status")?.remove();
    }
  } catch (error) {
    if (canRecover && /extension context (?:has been |was )?invalidated/i.test(error?.message || "")) {
      try {
        sessionStorage.setItem(PENDING_CAPTURE_KEY, JSON.stringify({
          url, source, method, body, pageUrl: location.href, savedAt: Date.now()
        }));
        location.reload();
        return;
      } catch { /* Show the error if this page blocks session storage or reload. */ }
    }
    showLinkStatus(`Could not open the quiz: ${error.message}`, true);
  }
}

function resumePendingCapture() {
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_CAPTURE_KEY) || "null");
    if (pending?.pageUrl === location.href) sessionStorage.removeItem(PENDING_CAPTURE_KEY);
  } catch { return; }
  if (!pending || pending.pageUrl !== location.href || Date.now() - pending.savedAt > 30_000) return;
  if (typeof pending.url !== "string" || !isSebUrl(pending.url)) return;
  sendUrl(pending.url, pending.source || "recovered page control", pending.method || "GET", pending.body, false);
}

function showLinkStatus(message, error = false) {
  document.getElementById("oeb-seb-link-status")?.remove();
  const notice = document.createElement("div");
  notice.id = "oeb-seb-link-status";
  notice.setAttribute("role", error ? "alert" : "status");
  Object.assign(notice.style, { position: "fixed", top: "12px", right: "12px", zIndex: "2147483647",
    maxWidth: "420px", padding: "14px", color: "#fff", background: error ? "#991b1b" : "#1e293b",
    borderRadius: "8px", font: "14px/1.5 system-ui", boxShadow: "0 4px 16px #0004" });
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Dismiss";
  close.style.marginLeft = "12px";
  close.addEventListener("click", () => notice.remove());
  notice.append(text, close);
  document.documentElement.append(notice);
}

async function initializePresentation() {
  try {
    const response = await browser.runtime.sendMessage({ type: "SEB_GET_PAGE_PRESENTATION" });
    if (!response?.ok) return;
    if (!response.presentation?.loaded) {
      if (response.presentation?.afterQuitCursor) setDefaultCursor(true);
      return;
    }

    await whenDocumentLoaded();
    applyPresentation(response.presentation.settings);
    if (response.presentation.settings.fullscreenOnReload) {
      browser.runtime.sendMessage({ type: "SEB_PAGE_READY" }).catch(() => {});
    }
    if (response.presentation.afterReload) {
      browser.runtime.sendMessage({ type: "SEB_TRANSITION_FINISHED" }).catch(() => {});
    }
  } catch {
    // The extension may have been reloaded while this document was loading.
  }
}

function showStartup(settings) {
  presentationSettings = { ...presentationSettings, ...settings };
  if (!settings.showStartupAnimation || document.getElementById(STARTUP_FRAME_ID)) return;
  document.getElementById(TASKBAR_FRAME_ID)?.remove();

  const frame = document.createElement("iframe");
  frame.id = STARTUP_FRAME_ID;
  frame.title = "Safe Exam Browser startup";
  frame.src = browser.runtime.getURL("seb/assets/startup.html");
  frame.setAttribute("aria-hidden", "true");
  document.documentElement.append(frame);

  let finished = false;
  const finish = async () => {
    if (finished) return;
    finished = true;
    window.removeEventListener("message", onMessage);
    browser.runtime.sendMessage({ type: "SEB_STARTUP_FINISHED" }).catch(() => {
      frame.remove();
    });
  };
  const onMessage = (event) => {
    if (event.source === frame.contentWindow && event.data?.type === "SEB_STARTUP_COMPLETE") finish();
  };
  window.addEventListener("message", onMessage);
  cancelStartup = () => { finished = true; window.removeEventListener("message", onMessage); };
}

function applyPresentation(settings) {
  presentationSettings = { ...presentationSettings, ...settings };
  setDefaultCursor(presentationSettings.defaultWindowsCursor);
  const taskbar = presentationSettings.config?.taskbar || {};
  const visible = presentationSettings.taskbarMode === "show" ||
    (presentationSettings.taskbarMode !== "hide" && taskbar.visible !== false);
  if (visible) showSebBar(taskbar, presentationSettings.taskbarScale);
  else document.getElementById(TASKBAR_FRAME_ID)?.remove();
}

function setDefaultCursor(enabled) {
  let cursorStyle = document.getElementById("oeb-default-cursor-style");
  if (enabled) {
    if (!cursorStyle) {
      cursorStyle = document.createElement("style");
      cursorStyle.id = "oeb-default-cursor-style";
      const hotspots = { arrow: [0, 0], beam: [8, 9], busy: [16, 16], cross: [16, 16],
        ew: [11, 4], helpsel: [0, 0], link: [6, 0], move: [11, 11], nesw: [8, 8],
        ns: [4, 11], nwse: [8, 8], unavail: [8, 8], working: [0, 8] };
      const cursor = (name, fallback) =>
        `cursor: url("${browser.runtime.getURL(`seb/icons/aero_${name}.png`)}") ${hotspots[name][0]} ${hotspots[name][1]}, ${fallback} !important`;
      cursorStyle.textContent = `
        html, body, body * { ${cursor("arrow", "default")}; }
        p, span, label, li, td, th, h1, h2, h3, h4, h5, h6,
        strong, em, small, b, i, blockquote, pre, code { ${cursor("beam", "text")}; }
        textarea, input:not([type]), input[type="text"], input[type="search"],
        input[type="email"], input[type="password"], input[type="url"], input[type="tel"],
        input[type="number"], [contenteditable]:not([contenteditable="false"]), [role="textbox"],
        :is([contenteditable]:not([contenteditable="false"]), [role="textbox"]) *
          { ${cursor("beam", "text")}; }
        a[href], area[href], button, select, summary, input[type="button"],
        input[type="submit"], input[type="reset"], input[type="checkbox"],
        input[type="radio"], [role="button"], [role="link"], [role="checkbox"],
        [role="radio"], [role="option"], [onclick], [data-action], [tabindex="0"],
        [style*="cursor: pointer"], [style*="cursor:pointer"],
        :is(a[href], button, select, summary, [role="button"], [role="link"],
          [role="option"], [onclick], [data-action], [tabindex="0"]) *
          { ${cursor("link", "pointer")}; }
        :disabled, [aria-disabled="true"], [style*="cursor: not-allowed"], [style*="cursor:not-allowed"]
          { ${cursor("unavail", "not-allowed")}; }
        [style*="cursor: move"], [style*="cursor:move"], [style*="cursor: grab"], [style*="cursor:grab"]
          { ${cursor("move", "move")}; }
        [style*="cursor: crosshair"], [style*="cursor:crosshair"]
          { ${cursor("cross", "crosshair")}; }
        [style*="cursor: help"], [style*="cursor:help"]
          { ${cursor("helpsel", "help")}; }
        [style*="cursor: wait"], [style*="cursor:wait"]
          { ${cursor("busy", "wait")}; }
        [style*="cursor: progress"], [style*="cursor:progress"]
          { ${cursor("working", "progress")}; }
        [style*="cursor: ns-resize"], [style*="cursor:ns-resize"]
          { ${cursor("ns", "ns-resize")}; }
        [style*="cursor: ew-resize"], [style*="cursor:ew-resize"]
          { ${cursor("ew", "ew-resize")}; }
        [style*="cursor: nesw-resize"], [style*="cursor:nesw-resize"]
          { ${cursor("nesw", "nesw-resize")}; }
        [style*="cursor: nwse-resize"], [style*="cursor:nwse-resize"]
          { ${cursor("nwse", "nwse-resize")}; }
        html body [data-oeb-cursor="pointer"] { ${cursor("link", "pointer")}; }
        html body [data-oeb-cursor="text"] { ${cursor("beam", "text")}; }
        html body [data-oeb-cursor="crosshair"] { ${cursor("cross", "crosshair")}; }
        html body [data-oeb-cursor="move"] { ${cursor("move", "move")}; }
        html body [data-oeb-cursor="not-allowed"] { ${cursor("unavail", "not-allowed")}; }
        html body [data-oeb-cursor="wait"] { ${cursor("busy", "wait")}; }
        html body [data-oeb-cursor="progress"] { ${cursor("working", "progress")}; }
        html body [data-oeb-cursor="help"] { ${cursor("helpsel", "help")}; }
        html body [data-oeb-cursor="ns-resize"] { ${cursor("ns", "ns-resize")}; }
        html body [data-oeb-cursor="ew-resize"] { ${cursor("ew", "ew-resize")}; }
        html body [data-oeb-cursor="nesw-resize"] { ${cursor("nesw", "nesw-resize")}; }
        html body [data-oeb-cursor="nwse-resize"] { ${cursor("nwse", "nwse-resize")}; }
      `;
      document.documentElement.append(cursorStyle);
    }
    if (!cursorProbeActive) {
      document.addEventListener("pointerover", probeOriginalCursor, true);
      cursorProbeActive = true;
    }
  } else {
    cursorStyle?.remove();
    document.removeEventListener("pointerover", probeOriginalCursor, true);
    cursorProbeActive = false;
    hoveredCursorElement?.removeAttribute("data-oeb-cursor");
    hoveredCursorElement = undefined;
  }
}

function probeOriginalCursor(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const clickable = target.closest('a[href], area[href], button, select, summary, [role="button"], [role="link"], [role="option"], [onclick], [data-action], [tabindex="0"]');
  const editable = target.closest('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="password"], input[type="url"], input[type="tel"], input[type="number"], [contenteditable]:not([contenteditable="false"]), [role="textbox"]');
  const style = document.getElementById("oeb-default-cursor-style")?.sheet;
  if (!style) return;
  style.disabled = true;
  let original;
  try { original = getComputedStyle(target).cursor; }
  catch { return; }
  finally { style.disabled = false; }
  hoveredCursorElement?.removeAttribute("data-oeb-cursor");
  hoveredCursorElement = target;
  const role = clickable && !editable ? "pointer" : ({ pointer: "pointer", text: "text", crosshair: "crosshair", move: "move",
    grab: "move", grabbing: "move", "not-allowed": "not-allowed", wait: "wait", progress: "progress",
    help: "help", "ns-resize": "ns-resize", "row-resize": "ns-resize",
    "ew-resize": "ew-resize", "col-resize": "ew-resize", "nesw-resize": "nesw-resize",
    "nwse-resize": "nwse-resize" })[original];
  if (role) target.setAttribute("data-oeb-cursor", role);
}

function showSebBar(taskbar = {}, configuredScale = 100) {
  let frame = document.getElementById(TASKBAR_FRAME_ID);
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = TASKBAR_FRAME_ID;
    frame.title = "Safe Exam Browser taskbar";
    document.documentElement.append(frame);
  }
  const baseHeight = Math.max(32, Math.min(80, Number(taskbar.height) || 40));
  const scale = Math.max(50, Math.min(300, Number(configuredScale) || 100));
  const height = Math.max(20, Math.min(240, Math.round(baseHeight * scale / 100)));
  const query = new URLSearchParams({
    height: String(height),
    clock: taskbar.showClock === false ? "0" : "1",
    keyboard: taskbar.showKeyboard === false ? "0" : "1",
    network: taskbar.showNetwork ? "1" : "0",
    audio: taskbar.showAudio ? "1" : "0",
    reload: taskbar.showReload ? "1" : "0",
    reloadWarning: taskbar.reloadWarning === false ? "0" : "1",
    quit: taskbar.showQuit === false ? "0" : "1",
    cursor: presentationSettings.defaultWindowsCursor ? "1" : "0"
  });
  const desired = browser.runtime.getURL(`seb/assets/taskbar.html?${query}`);
  if (frame.src !== desired) frame.src = desired;
  frame.style.setProperty("height", `${height}px`, "important");
}

function removePresentation() {
  setDefaultCursor(false);
  cancelStartup?.();
  cancelStartup = undefined;
  document.getElementById(STARTUP_FRAME_ID)?.remove();
  document.getElementById(TASKBAR_FRAME_ID)?.remove();
  document.getElementById(QUIT_FRAME_ID)?.remove();
}

async function openQuitDialog() {
  if (document.getElementById(QUIT_FRAME_ID)) return;
  const response = await browser.runtime.sendMessage({ type: "SEB_GET_QUIT_REQUIREMENTS" });
  if (!response?.ok || !response.allowQuit) return;

  const frame = document.createElement("iframe");
  frame.id = QUIT_FRAME_ID;
  frame.title = "Quit Safe Exam Browser";
  const query = new URLSearchParams({
    password: response.passwordRequired ? "1" : "0",
    disabled: "0",
    cursor: presentationSettings.defaultWindowsCursor ? "1" : "0",
    hideCursorOnQuit: ["custom-page", "screenshot"].includes(presentationSettings.afterQuit)
      && !presentationSettings.showCursorOnBlack ? "1" : "0"
  });
  frame.src = browser.runtime.getURL(`seb/assets/quit.html?${query}`);
  document.documentElement.append(frame);
}

async function handlePresentationMessage(event) {
  const taskbar = document.getElementById(TASKBAR_FRAME_ID);
  const quitFrame = document.getElementById(QUIT_FRAME_ID);
  if (taskbar && event.source === taskbar.contentWindow && event.data?.type === "SEB_QUIT_REQUEST") {
    await openQuitDialog();
    return;
  }
  if (taskbar && event.source === taskbar.contentWindow && event.data?.type === "SEB_RELOAD_REQUEST") {
    if (!event.data.warning || confirm("Would you like to reload the current page?")) location.reload();
    return;
  }
  if (taskbar && event.source === taskbar.contentWindow && event.data?.type === "SEB_AUDIO_TOGGLE") {
    const media = [...document.querySelectorAll("audio, video")];
    const muted = media.some(element => !element.muted);
    media.forEach(element => { element.muted = muted; });
    taskbar.contentWindow?.postMessage({ type: "SEB_AUDIO_STATE", muted }, "*");
    return;
  }
  if (!quitFrame || event.source !== quitFrame.contentWindow) return;
  if (event.data?.type === "SEB_QUIT_CANCEL") {
    quitFrame.remove();
    return;
  }
  if (event.data?.type === "SEB_QUIT_SUBMIT") {
    let response;
    try {
      response = await browser.runtime.sendMessage({
        type: "SEB_QUIT",
        confirmed: true,
        password: event.data.password || ""
      });
    } catch (error) {
      response = { ok: false, error: error.message };
    }
    if (!response?.ok) {
      quitFrame.contentWindow?.postMessage({ type: "SEB_QUIT_ERROR", error: response?.error || "Could not quit." }, "*");
    }
  }
}

async function resetMoodleSebAccess(cmid) {
  try {
    const logoutLink = document.querySelector('a[href*="/login/logout.php"][href*="sesskey="]');
    const inputKey = document.querySelector('input[name="sesskey"]')?.value;
    const linkedKey = logoutLink ? new URL(logoutLink.href).searchParams.get("sesskey") : undefined;
    const markupKey = document.documentElement.innerHTML.match(/"sesskey"\s*:\s*"([A-Za-z0-9]+)"/)?.[1];
    const sesskey = inputKey || linkedKey || markupKey;
    if (!sesskey || !cmid) return { ok: false, error: "Could not find the Moodle session key." };

    const body = new URLSearchParams({ sesskey, cmid: String(cmid) });
    const response = await fetch("/mod/quiz/accessrule/seb/clear_session.php", {
      method: "POST",
      credentials: "same-origin",
      signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body
    });
    return response.ok ? { ok: true } : { ok: false, error: `Moodle reset failed with HTTP ${response.status}.` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function whenDocumentLoaded() {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
}

if (IS_TOP_FRAME) {
  window.addEventListener("message", handlePresentationMessage);
  initializePresentation();
} else {
  browser.runtime.sendMessage({ type: "SEB_GET_PAGE_PRESENTATION" }).then(response => {
    if (response?.presentation?.loaded) setDefaultCursor(response.presentation.settings.defaultWindowsCursor);
    else if (response?.presentation?.afterQuitCursor) setDefaultCursor(true);
  }).catch(() => {});
}
resumePendingCapture();
