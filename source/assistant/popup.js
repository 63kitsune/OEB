import {
  PROVIDERS,
  fetchProviderModels,
  modelImageCapability,
  newProviderAccount,
  normalizeProviderAccounts,
  providerDisplayName,
  validateProviderAccount
} from "./providers.js";

const PROVIDERS_KEY = "oebAiProviders";
const NOTE_KEY = "oebAiNote";
const DOMAINS_KEY = "oebAiEnabledDomains";
const LAST_RUN_KEY = "oebAiLastRun";
const NEXT_SHORTCUT_KEY = "oebNextPageShortcut";
const DEFAULT_NEXT_SHORTCUT = "Ctrl+Shift+X";
const byId = (id) => document.getElementById(id);

const elements = {
  viewTabs: [...document.querySelectorAll(".viewTab")],
  sebView: byId("sebView"),
  assistantView: byId("assistantView"),
  domain: byId("assistantDomain"),
  note: byId("assistantNote"),
  noteStatus: byId("assistantNoteStatus"),
  enabled: byId("assistantEnabled"),
  providerList: byId("providerList"),
  addProvider: byId("addProvider"),
  saveProviders: byId("saveProviders"),
  providerSaveStatus: byId("providerSaveStatus"),
  refresh: byId("assistantRefresh"),
  run: byId("assistantRun"),
  copy: byId("assistantCopy"),
  status: byId("assistantStatus"),
  questions: byId("assistantQuestions"),
  results: byId("assistantResults"),
  autofillShortcutSetting: byId("autofillShortcutSetting"),
  autofillShortcut: byId("autofillShortcut"),
  resetAutofillShortcut: byId("resetAutofillShortcut"),
  autofillShortcutStatus: byId("autofillShortcutStatus"),
  nextShortcut: byId("nextPageShortcut"),
  resetNextShortcut: byId("resetNextPageShortcut"),
  nextShortcutStatus: byId("nextPageShortcutStatus")
};

let activeTab;
let activeDomain;
let questions = [];
let providers = [];
let busy = false;
let providersDirty = false;
const expandedProviders = new Set();
let noteSaveQueue = Promise.resolve();

elements.note.addEventListener("input", () => {
  const value = elements.note.value;
  elements.noteStatus.textContent = "Saving…";
  noteSaveQueue = noteSaveQueue.catch(() => {}).then(() => browser.storage.local.set({ [NOTE_KEY]: value.trim() }));
  noteSaveQueue.then(() => {
    if (elements.note.value === value) elements.noteStatus.textContent = "Saved";
  }).catch((error) => {
    elements.noteStatus.textContent = `Not saved: ${error.message}`;
  });
});

for (const tab of elements.viewTabs) {
  tab.addEventListener("click", () => showView(tab.dataset.view));
  tab.addEventListener("keydown", (event) => {
    const index = elements.viewTabs.indexOf(tab);
    const target = event.key === "Home" ? 0 : event.key === "End" ? elements.viewTabs.length - 1
      : event.key === "ArrowRight" ? (index + 1) % elements.viewTabs.length
        : event.key === "ArrowLeft" ? (index + elements.viewTabs.length - 1) % elements.viewTabs.length : -1;
    if (target < 0) return;
    event.preventDefault();
    showView(elements.viewTabs[target].dataset.view);
    elements.viewTabs[target].focus();
  });
}

elements.addProvider.addEventListener("click", () => {
  const account = newProviderAccount("gemini");
  expandedProviders.clear();
  expandedProviders.add(account.id);
  providers.push(account);
  providersDirty = true;
  renderProviders();
  showProviderStatus("Service added. Enter your API key, then save.");
});

elements.saveProviders.addEventListener("click", saveProviders);
elements.enabled.addEventListener("change", saveDomainSetting);
elements.refresh.addEventListener("click", readQuestions);
elements.run.addEventListener("click", runAssistant);
elements.copy.addEventListener("click", copyQuestions);
elements.nextShortcut.addEventListener("keydown", captureNextShortcut);
elements.resetNextShortcut.addEventListener("click", () => saveNextShortcut(DEFAULT_NEXT_SHORTCUT));

function showView(name) {
  const assistant = name === "assistant";
  elements.sebView.hidden = assistant;
  elements.assistantView.hidden = !assistant;
  document.getElementById("statusPill").hidden = assistant;
  for (const tab of elements.viewTabs) {
    const selected = tab.dataset.view === name;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  localStorage.setItem("oebPopupView", name);
}

function showStatus(message) {
  elements.status.textContent = message;
}

function showProviderStatus(message) {
  elements.providerSaveStatus.textContent = message;
}

function controls() {
  const readyProvider = providers.some((account) => {
    const definition = PROVIDERS[account.provider];
    if (!account.enabled || !account.model || (!account.apiKey && !definition?.apiKeyOptional)) return false;
    return account.provider !== "custom" || Boolean(account.baseUrl);
  });
  elements.refresh.disabled = busy || !activeTab || !elements.enabled.checked;
  elements.run.disabled = busy || providersDirty || !activeTab || !elements.enabled.checked || !questions.length || !readyProvider;
  elements.copy.disabled = !questions.length;
  elements.addProvider.disabled = busy;
  elements.saveProviders.disabled = busy;
}

function setQuestions(value) {
  questions = Array.isArray(value) ? value : [];
  elements.questions.textContent = JSON.stringify(questions, (key, item) => {
    if (key === "src") return "[captured from page; this local URL is not sent to AI]";
    if (key !== "dataUrl") return item;
    const bytes = Math.ceil((String(item).split(',')[1]?.length || 0) * 0.75);
    return `[embedded image: ${Math.round(bytes / 1024)} KB — sent directly to supported models]`;
  }, 2);
  controls();
}

function renderProviders() {
  elements.providerList.replaceChildren();
  if (!providers.length) {
    const empty = document.createElement("p");
    empty.className = "emptyProviders";
    empty.textContent = "No AI services added yet. Add one to enable AI autofill.";
    elements.providerList.append(empty);
    controls();
    return;
  }

  providers.forEach((account, index) => elements.providerList.append(createProviderRow(account, index)));
  controls();
}

function createProviderRow(account, index) {
  const definition = PROVIDERS[account.provider];
  const row = document.createElement("article");
  row.className = "providerRow";
  row.dataset.id = account.id;

  const header = document.createElement("div");
  header.className = "providerRowHeader";
  const title = document.createElement("strong");
  title.textContent = `${index + 1}. ${providerDisplayName(account)}`;
  const editor = document.createElement("details");
  editor.className = "providerEditor";
  editor.open = expandedProviders.has(account.id);
  const editorTitle = document.createElement("summary");
  editorTitle.textContent = account.model || "Service settings";
  editor.addEventListener("toggle", () => {
    if (editor.open) expandedProviders.add(account.id);
    else expandedProviders.delete(account.id);
  });
  const rowActions = document.createElement("div");
  rowActions.className = "rowActions";
  rowActions.append(
    iconButton("↑", "Move service up", () => moveProvider(index, -1), index === 0),
    iconButton("↓", "Move service down", () => moveProvider(index, 1), index === providers.length - 1),
    iconButton("Remove", "Remove service", () => removeProvider(index))
  );
  header.append(title, rowActions);

  const grid = document.createElement("div");
  grid.className = "providerGrid";

  const enabled = checkboxField("Use this service", account.enabled, (checked) => {
    account.enabled = checked;
    markProvidersDirty();
  });
  enabled.classList.add("providerEnabled");

  const providerSelect = document.createElement("select");
  providerSelect.className = "providerType";
  for (const [id, item] of Object.entries(PROVIDERS)) providerSelect.add(new Option(item.name, id));
  providerSelect.value = account.provider;
  providerSelect.addEventListener("change", () => {
    account.provider = providerSelect.value;
    account.model = "";
    account.baseUrl = "";
    providersDirty = true;
    renderProviders();
    showProviderStatus("Provider type changed. Save providers before running AI autofill.");
  });

  const labelInput = textInput(account.label, "e.g. Personal Gemini", (value) => {
    account.label = value;
    title.textContent = `${index + 1}. ${providerDisplayName(account)}`;
    markProvidersDirty();
  });
  const keyInput = textInput(account.apiKey, definition.keyPlaceholder, (value) => {
    account.apiKey = value;
    markProvidersDirty();
  }, "password");
  keyInput.autocomplete = "off";

  const modelListId = `models-${account.id}`;
  let loadedModels = [];
  const imageSupport = document.createElement("small");
  imageSupport.className = "providerStatus imageSupport";
  const updateImageSupport = () => {
    const metadata = loadedModels.find((model) => model.id === account.model);
    const capability = modelImageCapability(account, account.model, metadata);
    imageSupport.textContent = capability === true
      ? "✓ Supports image questions"
      : capability === false
        ? "Text-only model — image questions will use the next provider"
        : "Image support unknown — check this model's documentation";
    imageSupport.classList.toggle("supportsImages", capability === true);
    imageSupport.classList.toggle("textOnly", capability === false);
  };
  const modelInput = textInput(account.model, definition.modelPlaceholder, (value) => {
    account.model = value;
    editorTitle.textContent = value || "Service settings";
    updateImageSupport();
    markProvidersDirty();
  });
  modelInput.autocomplete = "off";
  modelInput.setAttribute("role", "combobox");
  modelInput.setAttribute("aria-autocomplete", "list");
  modelInput.setAttribute("aria-controls", modelListId);
  modelInput.setAttribute("aria-expanded", "false");
  const modelList = document.createElement("div");
  modelList.className = "modelResults";
  modelList.hidden = true;
  modelList.setAttribute("role", "listbox");
  modelList.setAttribute("aria-label", "Available models");
  modelList.id = modelListId;

  grid.append(
    enabled,
    field("Provider", providerSelect),
    field("Display name", labelInput),
    field("API key", keyInput)
  );

  if (definition.customBaseUrl) {
    const baseInput = textInput(account.baseUrl, "https://api.example.com/v1", (value) => {
      account.baseUrl = value;
      markProvidersDirty();
    }, "url");
    grid.append(field("Base URL", baseInput));
  }

  const modelWrap = document.createElement("div");
  modelWrap.className = "modelInputRow";
  const loadButton = document.createElement("button");
  loadButton.type = "button";
  loadButton.className = "secondary smallButton";
  loadButton.textContent = "Load models";
  const modelStatus = document.createElement("small");
  modelStatus.className = "providerStatus";
  modelStatus.setAttribute("role", "status");
  let active = -1;
  let revision = 0;
  let open = false;

  function closeList() {
    open = false;
    active = -1;
    modelList.hidden = true;
    modelInput.setAttribute("aria-expanded", "false");
    modelInput.removeAttribute("aria-activedescendant");
    modelStatus.textContent = "";
  }

  function showModels(query) {
    active = -1;
    modelInput.removeAttribute("aria-activedescendant");
    const matches = loadedModels.filter(model => model.id.toLowerCase().includes(query.trim().toLowerCase()));
    modelList.replaceChildren(...matches.map((model, index) => {
      const option = document.createElement("div");
      option.id = modelListId + "-" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(model.id === account.model));
      const name = document.createElement("span");
      name.textContent = model.id;
      const badge = document.createElement("small");
      badge.textContent = model.supportsImages === true ? "Images" : model.supportsImages === false ? "Text only" : "Unknown";
      option.append(name, badge);
      option.addEventListener("mousedown", event => event.preventDefault());
      option.addEventListener("click", () => {
        modelInput.value = model.id;
        modelInput.dispatchEvent(new Event("input"));
        closeList();
        modelInput.focus();
        modelInput.select();
      });
      return option;
    }));
    modelList.scrollTop = 0;
    modelList.hidden = !matches.length;
    modelInput.setAttribute("aria-expanded", String(!modelList.hidden));
    modelStatus.textContent = matches.length ? matches.length + " available" :
      loadedModels.length ? "No matches. You can enter a model ID manually." : "No models returned. Enter a model ID manually.";
  }

  async function browseModels(query = "", refresh = false) {
    open = true;
    if (loadedModels.length && !refresh) return showModels(query);
    if (loadButton.disabled) return;
    const request = revision;
    const initialValue = modelInput.value;
    loadButton.disabled = true;
    modelStatus.textContent = "Loading models…";
    try {
      const models = await fetchProviderModels(account);
      if (request !== revision) return;
      loadedModels = models;
      loadButton.textContent = "Refresh";
      updateImageSupport();
      if (open) showModels(modelInput.value === initialValue ? query : modelInput.value);
    } catch (error) {
      if (request === revision && open) modelStatus.textContent = error.message;
    } finally {
      if (request === revision) loadButton.disabled = false;
    }
  }

  for (const input of grid.querySelectorAll('input[type="password"], input[type="url"]')) {
    input.addEventListener("input", () => {
      revision++;
      loadedModels = [];
      loadButton.disabled = false;
      loadButton.textContent = "Load models";
      closeList();
      updateImageSupport();
    });
  }

  modelInput.addEventListener("click", () => {
    if (!open) {
      modelInput.select();
      browseModels();
    }
  });
  modelInput.addEventListener("input", () => browseModels(modelInput.value));
  modelInput.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeList();
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      modelList.children[active].click();
    } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      if (!open) browseModels();
      if (modelList.hidden) return;
      const options = modelList.children;
      options[active]?.classList.remove("active");
      active = event.key === "ArrowDown" ? (active + 1) % options.length :
        active <= 0 ? options.length - 1 : active - 1;
      options[active].classList.add("active");
      modelInput.setAttribute("aria-activedescendant", options[active].id);
      options[active].scrollIntoView({ block: "nearest" });
    }
  });

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "secondary modelToggle";
  toggle.textContent = "⌄";
  toggle.setAttribute("aria-label", "Toggle model list");
  toggle.addEventListener("click", () => {
    modelInput.focus();
    if (open) closeList();
    else {
      modelInput.select();
      browseModels();
    }
  });
  loadButton.addEventListener("click", () => {
    modelInput.focus();
    modelInput.select();
    browseModels("", true);
  });
  modelWrap.append(modelInput, toggle, loadButton);
  const modelField = document.createElement("div");
  modelField.className = "providerField modelField";
  const label = document.createElement("label");
  label.textContent = "Model";
  modelInput.id = modelListId + "-input";
  label.htmlFor = modelInput.id;
  modelField.append(label, modelWrap, modelList, modelStatus, imageSupport);
  modelField.addEventListener("focusout", event => {
    if (!modelField.contains(event.relatedTarget)) closeList();
  });
  grid.append(modelField);
  updateImageSupport();
  editor.append(editorTitle, grid);
  row.append(header, editor);
  return row;
}

function field(labelText, control) {
  const label = document.createElement("label");
  label.className = "providerField";
  const span = document.createElement("span");
  span.textContent = labelText;
  label.append(span, control);
  return label;
}

function checkboxField(labelText, checked, onChange) {
  const label = document.createElement("label");
  label.className = "checkboxField";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  const span = document.createElement("span");
  span.textContent = labelText;
  label.append(input, span);
  return label;
}

function textInput(value, placeholder, onInput, type = "text") {
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  input.placeholder = placeholder;
  input.addEventListener("input", () => onInput(input.value.trim()));
  return input;
}

function iconButton(text, title, onClick, disabled = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary iconButton";
  button.textContent = text;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.disabled = disabled;
  button.addEventListener("click", onClick);
  return button;
}

function moveProvider(index, offset) {
  const target = index + offset;
  if (target < 0 || target >= providers.length) return;
  [providers[index], providers[target]] = [providers[target], providers[index]];
  providersDirty = true;
  renderProviders();
  showProviderStatus("Fallback order changed. Save when ready.");
}

function removeProvider(index) {
  providers.splice(index, 1);
  providersDirty = true;
  renderProviders();
  showProviderStatus("Provider removed. Save when ready.");
}

async function saveProviders() {
  try {
    const normalized = normalizeProviderAccounts(providers);
    for (const account of normalized.filter((item) => item.enabled)) validateProviderAccount(account);
    providers = normalized;
    await browser.storage.local.set({ [PROVIDERS_KEY]: providers });
    providersDirty = false;
    renderProviders();
    showProviderStatus(`Saved ${providers.length} provider${providers.length === 1 ? "" : "s"}.`);
  } catch (error) {
    showProviderStatus(`Not saved: ${error.message} Disable unfinished providers or complete their settings.`);
  }
}

function markProvidersDirty() {
  providersDirty = true;
  showProviderStatus("Unsaved changes. Save providers before running AI autofill.");
  controls();
}

async function saveDomainSetting() {
  if (!activeDomain) return;
  const desired = elements.enabled.checked;
  try {
    const stored = await browser.storage.local.get(DOMAINS_KEY);
    const domains = stored[DOMAINS_KEY] || {};
    if (desired) domains[activeDomain] = true;
    else delete domains[activeDomain];
    await browser.storage.local.set({ [DOMAINS_KEY]: domains });
    if (desired) await readQuestions();
    else {
      setQuestions([]);
      showStatus("AI autofill is disabled for this domain.");
    }
  } catch (error) {
    elements.enabled.checked = !desired;
    showStatus(`Could not save the domain setting: ${error.message}`);
  }
  controls();
}

async function readQuestions() {
  if (!activeTab || busy || !elements.enabled.checked) return;
  busy = true;
  controls();
  showStatus("Reading Moodle questions…");
  try {
    const response = await browser.tabs.sendMessage(activeTab.id, { type: "OEB_AI_EXTRACT" });
    if (!response?.ok) throw new Error(response?.error || "The page did not respond.");
    setQuestions(response.questions);
    showStatus(questions.length
      ? `${questions.length} question${questions.length === 1 ? "" : "s"} found.`
      : "No Moodle questions were found on this page.");
  } catch (error) {
    setQuestions([]);
    showStatus(`Could not read the page: ${friendlyContentError(error)}`);
  } finally {
    busy = false;
    controls();
  }
}

async function runAssistant() {
  if (!activeTab || busy) return;
  busy = true;
  controls();
  elements.results.textContent = "Trying the first configured provider…";
  showStatus("Asking AI providers. You may close the popup; the background page will continue.");
  try {
    await noteSaveQueue;
    const run = await browser.runtime.sendMessage({ type: "OEB_AI_RUN", tabId: activeTab.id });
    if (run?.error) throw Object.assign(new Error(run.error), { run });
    elements.results.textContent = JSON.stringify({
      provider: run.provider,
      previousFailures: run.attempts || [],
      answers: run.answers || [],
      results: run.results || []
    }, null, 2);
    showStatus(run.message || "AI autofill finished.");
  } catch (error) {
    elements.results.textContent = JSON.stringify({
      error: error.message,
      attempts: error.run?.attempts || []
    }, null, 2);
    showStatus(`AI autofill failed: ${error.message}`);
  } finally {
    busy = false;
    controls();
  }
}

async function copyQuestions() {
  try {
    await navigator.clipboard.writeText(elements.questions.textContent);
    showStatus("Question JSON copied.");
  } catch (error) {
    showStatus(`Copy failed: ${error.message}`);
  }
}

async function loadAutofillShortcut() {
  const commands = await browser.commands.getAll();
  const command = commands.find((item) => item.name === "answer-questions");
  elements.autofillShortcut.value = command?.shortcut || "";
  elements.autofillShortcut.placeholder = "No shortcut assigned";
}

async function updateAutofillShortcut(shortcut) {
  elements.autofillShortcut.disabled = true;
  elements.resetAutofillShortcut.disabled = true;
  try {
    if (shortcut === null) await browser.commands.reset("answer-questions");
    else await browser.commands.update({ name: "answer-questions", shortcut });
    await loadAutofillShortcut();
    elements.autofillShortcutStatus.textContent = elements.autofillShortcut.value
      ? `Saved. Press ${elements.autofillShortcut.value} to ask AI and fill answers.`
      : "No shortcut assigned. Choose another combination.";
  } catch (error) {
    elements.autofillShortcutStatus.textContent = `Could not save shortcut: ${error.message}`;
  } finally {
    elements.autofillShortcut.disabled = false;
    elements.resetAutofillShortcut.disabled = false;
  }
}

elements.autofillShortcut.addEventListener("keydown", (event) => {
  if (event.key === "Tab" || event.key === "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  let shortcut = shortcutFromEvent(event);
  if (!shortcut) return;
  // Firefox command names differ from DOM key names, especially on macOS.
  if (/Mac/i.test(navigator.platform)) shortcut = shortcut.replace(/^Ctrl(?=\+)/, "MacCtrl");
  shortcut = shortcut.replace(/\bMeta\b/, "Command").replace(/Arrow(Up|Down|Left|Right)$/, "$1");
  if (/^(Key[A-Z]|Digit[0-9])$/.test(event.code)) {
    shortcut = shortcut.replace(/[^+]+$/, event.code.replace(/^(Key|Digit)/, ""));
  }
  updateAutofillShortcut(shortcut);
});
elements.resetAutofillShortcut.addEventListener("click", () => updateAutofillShortcut(null));

function shortcutFromEvent(event) {
  if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return "";
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  let key = event.key === " " ? "Space" : event.key;
  if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join("+");
}

function captureNextShortcut(event) {
  event.preventDefault();
  event.stopPropagation();
  const shortcut = shortcutFromEvent(event);
  if (!shortcut) {
    elements.nextShortcutStatus.textContent = "Keep holding the modifier, then press a letter or other key.";
    return;
  }
  if (!event.ctrlKey && !event.altKey && !event.metaKey) {
    elements.nextShortcutStatus.textContent = "Include Ctrl, Alt, or Meta so normal typing is not intercepted.";
    return;
  }
  saveNextShortcut(shortcut);
}

async function saveNextShortcut(shortcut) {
  try {
    await browser.storage.local.set({[NEXT_SHORTCUT_KEY]: shortcut});
    elements.nextShortcut.value = shortcut;
    elements.nextShortcutStatus.textContent = `Saved. Press ${shortcut} on a Moodle quiz page to continue.`;
  } catch (error) {
    elements.nextShortcutStatus.textContent = `Could not save shortcut: ${error.message}`;
  }
}

function friendlyContentError(error) {
  return /Receiving end does not exist|Could not establish connection/i.test(error.message)
    ? "Reload this tab once so OEB can connect to it."
    : error.message;
}

async function initialize() {
  showView(new URL(location.href).searchParams.get("file") === "1" ? "seb" : localStorage.getItem("oebPopupView") === "assistant" ? "assistant" : "seb");
  if (browser.commands?.update && browser.commands?.getAll && browser.commands?.reset) {
    elements.autofillShortcutSetting.hidden = false;
    try {
      await loadAutofillShortcut();
    } catch (error) {
      elements.autofillShortcutStatus.textContent = `Could not read shortcut: ${error.message}`;
    }
  }
  const stored = await browser.storage.local.get([PROVIDERS_KEY, DOMAINS_KEY, LAST_RUN_KEY, NEXT_SHORTCUT_KEY, NOTE_KEY]);
  elements.note.value = typeof stored[NOTE_KEY] === "string" ? stored[NOTE_KEY] : "";
  elements.nextShortcut.value = stored[NEXT_SHORTCUT_KEY] || DEFAULT_NEXT_SHORTCUT;
  providers = normalizeProviderAccounts(stored[PROVIDERS_KEY]);
  renderProviders();
  document.querySelector("#providerSetup").open = !providers.length;

  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab?.url);
    if (!tab?.id || !["http:", "https:"].includes(url.protocol)) throw new Error("Open a normal HTTP or HTTPS page first.");
    activeTab = tab;
    activeDomain = url.hostname.toLowerCase();
    elements.domain.textContent = activeDomain;
    elements.enabled.checked = stored[DOMAINS_KEY]?.[activeDomain] === true;
    elements.enabled.disabled = false;

    const lastRun = stored[LAST_RUN_KEY];
    if (lastRun?.tabId === tab.id && lastRun.url === tab.url) {
      elements.results.textContent = lastRun.error || JSON.stringify({
        provider: lastRun.provider,
        previousFailures: lastRun.attempts || [],
        answers: lastRun.answers || [],
        results: lastRun.results || []
      }, null, 2);
      showStatus(lastRun.message);
    } else if (elements.enabled.checked) {
      await readQuestions();
    } else {
      showStatus("Turn on the assistant for this website to read its questions.");
    }
  } catch (error) {
    elements.domain.textContent = "No supported page open";
    showStatus(error.message);
  }
  controls();
}

initialize().catch((error) => showStatus(`Could not initialize AI autofill: ${error.message}`));
