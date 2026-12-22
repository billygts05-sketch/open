const STORAGE_KEY = "bugclear-draft-v1";

const fields = {
  title: document.getElementById("title"),
  severity: document.getElementById("severity"),
  environment: document.getElementById("environment"),
  version: document.getElementById("version"),
  steps: document.getElementById("steps"),
  expected: document.getElementById("expected"),
  actual: document.getElementById("actual"),
  evidence: document.getElementById("evidence"),
  impact: document.getElementById("impact"),
};

const templateSelect = document.getElementById("template");
const output = document.getElementById("output");
const statusEl = document.getElementById("status");
const qualityScoreEl = document.getElementById("quality-score");
const qualityBarEl = document.getElementById("quality-bar");
const qualityHintEl = document.getElementById("quality-hint");

const templates = {
  ui: {
    title: "[UI] ",
    severity: "Majeure",
    environment: "Navigateur, OS, URL/page",
    version: "",
    steps: "1. Ouvrir la page ...\n2. Cliquer sur ...\n3. Observer l'affichage/comportement ...",
    expected: "L'interface devrait ...",
    actual: "L'interface affiche / fait ...",
    evidence: "Capture d'écran / enregistrement",
    impact: "Utilisateurs concernés / parcours bloqué",
  },
  api: {
    title: "[API] ",
    severity: "Majeure",
    environment: "Environnement (prod/staging), client, endpoint",
    version: "Version API / commit",
    steps: "1. Envoyer une requête vers ...\n2. Avec le payload ...\n3. Observer la réponse ...",
    expected: "L'API devrait retourner ... (code/statut/payload)",
    actual: "L'API retourne ... (code/statut/payload/erreur)",
    evidence: "Requête cURL / ID de trace / logs",
    impact: "Fonctionnalité ou service impacté",
  },
  perf: {
    title: "[Perf] ",
    severity: "Majeure",
    environment: "Appareil, navigateur/OS, conditions réseau, page/action",
    version: "",
    steps: "1. Ouvrir ...\n2. Effectuer l'action ...\n3. Mesurer le temps de réponse ...",
    expected: "Le temps de chargement/réponse devrait être <= ...",
    actual: "Le temps observé est ... (mesure, percentile si dispo)",
    evidence: "Profiling, capture réseau, métriques",
    impact: "Volume d'utilisateurs / parcours impactés",
  },
};

function getData() {
  return Object.fromEntries(Object.entries(fields).map(([key, el]) => [key, el.value.trim()]));
}

function setData(data) {
  for (const [key, el] of Object.entries(fields)) {
    if (typeof data[key] === "string") el.value = data[key];
  }
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#b91c1c" : "";
}

function normalizeSteps(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return "- [À compléter]";
  return lines
    .map((line, index) => (/^(\d+\.|-|\*)\s+/.test(line) ? line : `${index + 1}. ${line}`))
    .join("\n");
}

function buildMarkdown(data) {
  const createdAt = new Date().toLocaleString("fr-FR");
  return [
    `## ${data.title || "[Titre du bug]"}`,
    "",
    `- **Sévérité:** ${data.severity || "Majeure"}`,
    `- **Environnement:** ${data.environment || "[À compléter]"}`,
    `- **Version / build:** ${data.version || "[Non précisé]"}`,
    `- **Date de signalement:** ${createdAt}`,
    "",
    "### Étapes de reproduction",
    normalizeSteps(data.steps),
    "",
    "### Comportement attendu",
    data.expected || "[À compléter]",
    "",
    "### Comportement observé",
    data.actual || "[À compléter]",
    "",
    "### Preuves / logs",
    data.evidence || "[À ajouter]",
    "",
    "### Impact",
    data.impact || "[À préciser]",
    "",
    "### Notes",
    "- Ticket généré avec BugClear (MVP).",
  ].join("\n");
}

function computeQuality(data) {
  const checks = [
    { ok: data.title.length >= 8, label: "titre précis" },
    { ok: data.environment.length >= 5, label: "environnement" },
    { ok: data.steps.split(/\r?\n/).filter((l) => l.trim()).length >= 2, label: "étapes (2+)" },
    { ok: data.expected.length >= 10, label: "comportement attendu" },
    { ok: data.actual.length >= 10, label: "comportement observé" },
    { ok: data.evidence.length >= 5, label: "preuve/log" },
    { ok: data.impact.length >= 5, label: "impact" },
  ];

  const passed = checks.filter((c) => c.ok).length;
  const score = Math.round((passed / checks.length) * 100);
  const missing = checks.filter((c) => !c.ok).map((c) => c.label);

  let hint = "Excellent : ticket clair et actionnable.";
  if (score < 100 && missing.length > 0) {
    hint = "À ajouter pour améliorer le ticket : " + missing.slice(0, 3).join(", ") + (missing.length > 3 ? "..." : ".");
  }
  if (score < 40) hint = "Rapport incomplet : risque d'allers-retours avec l'équipe.";

  return { score, hint };
}

function renderQuality(data) {
  const { score, hint } = computeQuality(data);
  qualityScoreEl.textContent = `${score}%`;
  qualityBarEl.style.width = `${score}%`;
  qualityHintEl.textContent = hint;
}

function generateReport() {
  const data = getData();
  if (!data.title || !data.environment || !data.steps || !data.expected || !data.actual) {
    setStatus("Merci de remplir les champs obligatoires (*).", true);
    renderQuality(data);
    output.value = buildMarkdown(data);
    return;
  }
  output.value = buildMarkdown(data);
  renderQuality(data);
  setStatus("Rapport généré.");
}

function applyTemplate(key) {
  const tpl = templates[key];
  if (!tpl) return;
  const current = getData();
  // Only overwrite empty fields except severity/title template prefix handling
  for (const [field, value] of Object.entries(tpl)) {
    if (field === "title") {
      if (!current.title || /^\[(UI|API|Perf)\]\s*/.test(current.title) || current.title === "") {
        fields.title.value = value;
      }
      continue;
    }
    if (!current[field]) fields[field].value = value;
  }
  if (tpl.severity) fields.severity.value = tpl.severity;
  renderQuality(getData());
  setStatus("Modèle appliqué (les champs déjà remplis sont conservés). ");
}

function saveDraft() {
  const data = getData();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  setStatus("Brouillon sauvegardé dans ce navigateur.");
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    setData(data);
    renderQuality(getData());
    setStatus("Brouillon chargé.");
  } catch {
    // ignore corrupted storage
  }
}

function clearForm() {
  document.getElementById("bug-form").reset();
  localStorage.removeItem(STORAGE_KEY);
  output.value = "";
  templateSelect.value = "custom";
  renderQuality(getData());
  setStatus("Formulaire effacé.");
}

async function copyReport() {
  const text = output.value.trim();
  if (!text) {
    setStatus("Générez d'abord un rapport.", true);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus("Rapport copié dans le presse-papiers.");
  } catch {
    output.focus();
    output.select();
    document.execCommand("copy");
    setStatus("Rapport copié (mode compatibilité). ");
  }
}

// Wire events
for (const el of Object.values(fields)) {
  el.addEventListener("input", () => {
    renderQuality(getData());
  });
}

document.getElementById("generate").addEventListener("click", generateReport);

document.getElementById("save").addEventListener("click", saveDraft);
document.getElementById("clear").addEventListener("click", clearForm);
document.getElementById("copy").addEventListener("click", copyReport);

templateSelect.addEventListener("change", (e) => {
  applyTemplate(e.target.value);
  if (e.target.value !== "custom") generateReport();
});

// Initial state
loadDraft();
renderQuality(getData());
if (!output.value) {
  output.value = buildMarkdown({
    title: "[Exemple] Le bouton Paiement ne répond pas sur mobile",
    severity: "Majeure",
    environment: "iOS 17 / Safari / Production",
    version: "v2.4.1",
    steps: "1. Ouvrir le panier\n2. Taper sur \"Payer\"\n3. Observer l'absence de réponse",
    expected: "Le paiement se lance et l'utilisateur est redirigé vers la confirmation",
    actual: "Aucune action, aucun message d'erreur",
    evidence: "Capture vidéo jointe",
    impact: "Parcours checkout bloqué sur mobile",
  });
}
