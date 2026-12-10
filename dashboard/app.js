const PLANET_IDS = ["gj887b", "hd20794d", "kepler22b", "kepler442b", "taucetf", "toi715b"];
const SCENT_RECOMMENDATIONS = {gj887b:'Struck match', hd20794d:'Rain on cold metal', kepler22b:'Wet coastal stone', kepler442b:'Damp iron-rich clay', taucetf:'Cold snow air', toi715b:'Sulphur hot spring'};
const PLANET_SKINS = {
  gj887b: { color: "#C1440E", label: "BURNT-ORANGE", material: "burnt sulphur world" },
  hd20794d: { color: "#8B7D6B", label: "GREY-BROWN", material: "ancient mineral face" },
  kepler22b: { color: "#7FA6B2", label: "MINERAL BLUE-GREY", material: "mineral ocean world" },
  kepler442b: { color: "#A0522D", label: "TERRACOTTA", material: "terracotta hematite world" },
  taucetf: { color: "#A8C4D4", label: "ICE-BLUE", material: "ice mist world" },
  toi715b: { color: "#B0304A", label: "CRIMSON", material: "red-dwarf solar face" },
};
const state = {
  payload: { planets: [], participants: [], counts: {}, m3_space: { axis_labels: ["PC1", "PC2", "PC3"], planets: [], samples: [] } },
  selectedId: "",
  source: "live",
  selectedAgent: "",
  tuiPart: "part1",
  overlay: "",
  world: null,
  pairIndex: 0,
  audioIndex: 0,
  planetBodies: [],
  particles: [],
  rotationX: -0.22,
  rotationY: 0.28,
  rotationZ: 0,
  cameraZoom: 1,
  cameraOffset: { x: 0, y: 0, z: 0 },
  dragging: false,
  pointer: { x: -1000, y: -1000, downX: 0, downY: 0 },
  hoverParticle: null,
  worldCache: new Map(),
  completionShown: false,
};

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));

function participantId(p) {
  return p?.participant_id || p?.sample_id || "";
}

function participantNumber(p) {
  const trial=p?.trial_number || state.payload.pipeline?.sessions?.find(s=>s.sample_id===participantId(p))?.trial_number;
  return Number(trial || p?.numeric_id || participantId(p).match(/\d+/g)?.at(-1) || 0);
}

function lslNumber(p) {
  if (/^LSL-\d{4}$/.test(participantId(p))) return participantId(p);
  return `LSL-${String(participantNumber(p) || 0).padStart(4, "0")}`;
}

function agentToken(id) {
  const planet = planetById(id);
  const source = `${planet.display_name || ""} ${id || ""}`;
  const digits = source.match(/\d+/)?.[0];
  if (digits) return digits;
  if (id === "taucetf") return "Tau Cet";
  return String(id || "Unknown").replace(/[^a-z0-9]+/gi, " ").trim() || "Unknown";
}

function agentName(id) {
  return `Earth ${agentToken(id)}`;
}

function agentShortName(id) {
  return `E${agentToken(id).replace(/\s+/g, "")}`;
}

function planetById(id) {
  return state.payload.planets.find(p => p.planet_id === id) || {};
}

function participantById(id) {
  return state.payload.participants.find(p => participantId(p) === id);
}

function selectedParticipant() {
  return participantById(state.selectedId) || state.payload.participants.at(-1);
}

function selectedPlanet() {
  const participant = selectedParticipant();
  return planetById(state.selectedAgent || participant?.winner);
}

function skinFor(id) {
  return PLANET_SKINS[id] || { color: "#a8c4d4", label: "UNKNOWN", material: "unclassified world" };
}

function normalizeParticipant(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (/^(?:LSL|P1)-\d+$/.test(raw) || /^S-\d+$/.test(raw)) return raw;
  const digits = raw.match(/\d+/g)?.at(-1);
  const prefix = state.source === "live" ? "LSL" : "P1";
  return digits ? `${prefix}-${digits.padStart(4, "0")}` : raw;
}

function valueOf(value) {
  if (value && typeof value === "object") return value.value ?? "?";
  return value ?? "?";
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function scoreOf(p, id) {
  return Number(p?.probabilities?.[id] || 0);
}

function colorParts(hex) {
  const raw = String(hex || "#a8c4d4").replace("#", "");
  const full = raw.length === 3 ? raw.split("").map(ch => ch + ch).join("") : raw.padEnd(6, "0").slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function rgba(hex, alpha = 1, shade = 1) {
  const color = colorParts(hex);
  const clamp = value => Math.max(0, Math.min(255, Math.round(value)));
  return `rgba(${clamp(color.r * shade)},${clamp(color.g * shade)},${clamp(color.b * shade)},${alpha})`;
}

function posterImage(p) {
  if (p?.pipeline_stage) {
    // A live participant must never inherit another participant's planet poster.
    // The transparent pixel keeps the poster frame and its progress label visible.
    return p.has_poster && p.poster_url ? p.poster_url : 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  }
  const planet = planetById(p?.winner);
  return p?.poster_url || planet.latest_poster_url || p?.dino_analysis?.representative_image_url ||
    p?.earth_memory_image_url || planet.surface_url || planet.material_url || planet.image_urls?.[0] || "";
}

function posterStatus(p) {
  if (!p?.pipeline_stage || p.has_poster) return 'PARTICIPANT POSTER / OPEN JOURNEY';
  if (p.generation_error || p.pipeline_stage==='m5_blocked') return 'PERSONAL POSTER / GENERATION PAUSED';
  return p.pipeline_stage==='m5_running' ? 'PERSONAL POSTER / GENERATING' : 'PERSONAL POSTER / QUEUED';
}

function cleanTrackName(name) {
  return String(name || "archive audio")
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function planetMotion(id) {
  const planet = planetById(id);
  return planet.motion_profile || {
    speed_factor: 1,
    trail_length: 0.55,
    gravity: 0.32,
    camera_pull: 1,
    eccentricity: 0.05,
  };
}

function orbitPeriod(id) {
  const motion = planetMotion(id);
  return Math.max(1, num(motion.orbital_period_days, 80));
}

function angularSpeedForPeriod(period) {
  const normalized = Math.pow(365 / Math.max(1, period), 0.58);
  return 0.000045 * Math.max(0.34, Math.min(7.5, normalized));
}

const RAW_PAYLOAD_URL = "https://raw.githubusercontent.com/morggan-lgtm/LSL-Result/main/dashboard/payload.json";
async function fetchPayload() {
  const urls = [`${RAW_PAYLOAD_URL}?t=${Date.now()}`, `payload.json?t=${Date.now()}`];
  let error;
  for (const url of urls) {
    try {
      const response = await fetch(url, {cache:"no-store"});
      if (!response.ok) throw new Error(`payload ${response.status}`);
      return await response.json();
    } catch (caught) { error = caught; }
  }
  throw error;
}

function renderDataSource() {
  state.source=state.payload.source;
  const select=$("#dataSource");
  select.value=state.source;
  select.options[0].textContent="PREVIOUS RECORDS (LOCAL ONLY)";
  select.options[0].disabled=true;
  select.options[1].textContent=`LIVE TUI (${state.payload.available_sources?.live || 0})`;
  $("#participantInput").placeholder=state.source === "live" ? "LSL-0001" : "P1-0105";
}

async function loadPayload() {
  state.payload = await fetchPayload(state.source);
  renderDataSource();
  state.payload.planets.forEach(planet => {
    planet.display_color = skinFor(planet.planet_id).color;
  });
  const participants = [...state.payload.participants].sort((a, b) => participantNumber(a) - participantNumber(b));
  const latest = participants.at(-1);
  state.selectedId = participantId(latest);
  state.selectedAgent = latest?.winner || PLANET_IDS[0];
  seedParticles();
  renderAll();
  bindEvents();
  startCosmos();
  renderPipelineStatus();
  if (latest?.pipeline_stage === "completed") window.setTimeout(() => showTrainingComplete(latest), 700);
  window.setInterval(refreshLivePayload,10000);
}

function renderPipelineStatus() {
  const pipeline=state.payload.pipeline;
  const box=$("#pipelineStatus");
  if (!pipeline) { box.hidden=true; $("#systemStatus").textContent=`${state.payload.counts?.participants || 0} ${state.source === "archive" ? "PREVIOUS" : "LIVE"} RECORDS`; return; }
  box.hidden=false;
  const stale=Date.now()-Date.parse(pipeline.updated_at)>30000;
  const exhibitionSessions=(pipeline.sessions || []).filter(s=>s.participant_registration);
  const lines=[`${exhibitionSessions.length} exhibition participant(s) · ${exhibitionSessions.filter(s=>s.assigned_planet).length} classified · ${exhibitionSessions.filter(s=>s.stage === "completed").length} generated`];
  if (state.source === "archive") lines.unshift(`Showing ${state.payload.participants.length} previous records. Select LIVE TUI to follow the new pilot test.`);
  if (pipeline.error) lines.push(pipeline.error);
  else if (stale) lines.push("Watcher update overdue. Start the TUI pipeline watcher.");
  else if (pipeline.status === "waiting_capture") lines.push("Complete PART 1, 2 and 3 and press each physical COMPLETE button.");
  for (const [id,missing] of Object.entries(pipeline.incomplete || {})) if (/^LSL-\d{4}$/.test(id)) lines.push(`${id}: waiting for ${missing.join(", ")}`);
  for (const session of exhibitionSessions) {
    if (session.stage === "waiting_calibration") {
      for (const issue of session.calibration_issues || []) {
        if (issue.startsWith("exploration_rate:") && session.raw?.PART_2?.session_time === 0) {
          lines.push(`${session.sample_id}: PART 2 session_time = 0 s; slider travel/time cannot be calculated. This saved trial cannot be classified.`);
        } else if (issue === "exploration_rate: no variation across complete trials") {
          const valid=(pipeline.sessions || []).filter(s=>s.raw?.PART_2?.session_time>0 && Number.isFinite(s.raw?.PART_2?.total_travel)).length;
          lines.push(`${session.sample_id}: slider travel/time has ${valid} valid complete trial(s) and no calibration range. Complete another trial with a different slider movement rate (total travel / movement time).`);
        } else lines.push(`${session.sample_id}: ${issue}.`);
      }
    }
    if (session.m5?.error) lines.push(`${session.sample_id}: ${session.m5.error}`);
  }
  if (pipeline.status === "waiting_calibration") lines.push("Raw trials are saved. M3 classification and M5 generation wait until M2 can calculate all five axes.");
  box.textContent=lines.join("\n");
  if (state.source === "live" && !state.payload.participants.length) {
    $("#selectedParticipant").textContent=exhibitionSessions.length ? "WAITING FOR RESULT" : "WAITING FOR SCAN";
    renderParticipantRail();
  }
  $("#systemStatus").textContent=state.source === "archive" ? `${state.payload.participants.length} PREVIOUS RECORDS` : (stale?"WATCHER OFFLINE":String(pipeline.status || "waiting").replaceAll("_"," ").toUpperCase());
}

let refreshInProgress=false;
async function refreshLivePayload() {
  if (refreshInProgress) return;
  refreshInProgress=true;
  try {
    const incoming=await fetchPayload(state.source);
    const changed=JSON.stringify(incoming.participants)!==JSON.stringify(state.payload.participants) || incoming.pipeline?.dataset_id!==state.payload.pipeline?.dataset_id;
    const previousLatestId=participantId(state.payload.participants.at(-1));
    const incomingLatestId=participantId(incoming.participants.at(-1));
    const wasComplete=selectedParticipant()?.pipeline_stage === "completed";
    state.payload=incoming;
    renderDataSource();
    if (changed) {
      const newParticipant=state.source === "live" && incomingLatestId && incomingLatestId !== previousLatestId;
      const selected=(newParticipant ? incoming.participants.at(-1) : participantById(state.selectedId)) || incoming.participants.at(-1);
      state.selectedId=participantId(selected); state.selectedAgent=selected?.winner || PLANET_IDS[0];
      seedParticles(); renderAll();
      if ((newParticipant || !wasComplete) && selected?.pipeline_stage === "completed") { state.completionShown=false; showTrainingComplete(selected); }
    }
    renderPipelineStatus();
  } catch (error) { $("#systemStatus").textContent="PIPELINE CONNECTION LOST"; }
  finally { refreshInProgress=false; }
}

function seedParticles() {
  state.planetBodies = PLANET_IDS.map((id, index) => {
    const motion = planetMotion(id);
    const period = orbitPeriod(id);
    const eccentricity = Math.min(0.42, Math.max(0.02, num(motion.eccentricity, 0.04)));
    const semiMajor = 0.39 + index * 0.115;
    return {
      id,
      planetId: id,
      angle: index * 0.88,
      phase: index * 1.17,
      semiMajor,
      semiMinor: semiMajor * (1 - eccentricity * 0.72),
      zRadius: 0.17 + index * 0.045,
      tilt: -0.56 + index * 0.2,
      speed: angularSpeedForPeriod(period),
      period,
      eccentricity,
      x: 0,
      y: 0,
      z: 0,
      screenX: 0,
      screenY: 0,
      depth: 0,
    };
  });

  state.particles = state.payload.participants.map((participant, index) => {
    const odour = participant.odour || {};
    const motion = planetMotion(participant.winner);
    const angle = index * 2.399963;
    const totalScore = PLANET_IDS.reduce((sum, id) => sum + Math.max(0, scoreOf(participant, id)), 0) || 1;
    const weights = PLANET_IDS.map(id => ({ id, value: Math.max(0, scoreOf(participant, id)) / totalScore }));
    const strongest = Math.max(...weights.map(item => item.value));
    const localRadius = 0.035 + (1 - strongest) * 0.19 + num(odour.persistence, 0) * 0.04 + num(odour.association_diversity, 0) * 0.035;
    const localZ = 0.025 + num(odour.volatility, 0) * 0.075 + num(odour.valence, 0) * 0.028;
    const localTilt = -0.65 + (index % 9) * 0.16;
    return {
      id: participantId(participant),
      planetId: participant.winner,
      participant,
      x: 0,
      y: 0,
      z: 0,
      screenX: 0,
      screenY: 0,
      depth: 0,
      phase: index * 0.71,
      weights,
      orbitSlot: index % 17,
      localRadius,
      localZ,
      localTilt,
      localSpeed: angularSpeedForPeriod(orbitPeriod(participant.winner)) * (2.4 + num(odour.volatility, 0) * 2.2),
      size: 5.8 + num(odour.intensity) * 4.8 + scoreOf(participant, participant.winner) * 4.2,
      speed: (0.34 + motion.speed_factor) * (0.65 + num(odour.volatility) * 0.65),
      trail: [],
    };
  });
}

function renderAll() {
  const participant = selectedParticipant();
  const planet = selectedPlanet();
  renderParticipantRail();
  renderAgentScores();
  renderOracleGreeting();
  renderAudio();
  $("#participantInput").value = state.selectedId;
  $("#selectedParticipant").textContent = participant ? `WELCOME NO.${participantNumber(participant)}` : (state.payload.pipeline?.captured_count>0 ? "WAITING FOR CALIBRATION" : "WAITING FOR TUI DATA");
  $("#selectedGlyph").textContent = participant ? agentShortName(participant.winner) : "LIVE TUI";
  $("#fieldCount").textContent = `${String(state.payload.participants.length).padStart(3, "0")} BODIES`;
  const skin = skinFor(planet.planet_id);
  document.documentElement.style.setProperty("--planet", skin.color);
  setSurfaceBackdrop(participant);
}

function setSurfaceBackdrop(participant) {
  const planet = planetById(participant?.winner);
  const image = planet.surface_url || planet.material_url || planet.image_urls?.[0] || "";
  document.documentElement.style.setProperty("--surface-image", image ? `url("${image}")` : "none");
}

function infoCell(label, value) {
  return `<div class="info-cell"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
}

function formatMetricValue(metric) {
  const numeric = Number(metric?.value || 0);
  const formatted = Number.isFinite(numeric) ? (Math.abs(numeric) >= 100 ? numeric.toFixed(0) : numeric.toFixed(2)) : metric?.value;
  return `${formatted}${metric?.unit || ""}`;
}

function scanCells(items) {
  return `<div class="scan-grid">${items.map((item, index) => `
    <div class="scan-cell" style="--i:${index}">
      <span>${esc(item.label)}</span>
      <strong>${esc(item.value)}</strong>
    </div>`).join("")}</div>`;
}

function infoTable(items) {
  return `<div class="visitor-info-table">${items.map(item => `
    <div><span>${esc(item.label)}</span><strong>${esc(item.value)}</strong></div>`).join("")}</div>`;
}

function tuiMarquee(participantsTui) {
  const rows = Object.entries(participantsTui || {}).flatMap(([part, station]) => {
    const partNo = part.replace(/\D+/g, "").padStart(2, "0");
    return (station.metrics || []).map(metric => ({
      part: `PART ${partNo}`,
      label: metric.label,
      value: formatMetricValue(metric),
    }));
  });
  if (!rows.length) return '<div class="error-state compact">NO STATION DATA</div>';
  const repeated = [...rows, ...rows];
  return `<div class="tui-marquee" style="--rows:${rows.length};--duration:${Math.max(rows.length * 0.9, 7).toFixed(2)}s">
    <div class="tui-marquee-track">
      ${repeated.map(row => `
        <div class="tui-row">
          <span>${esc(row.part)}</span>
          <b>${esc(row.label)}</b>
          <strong>${esc(row.value)}</strong>
        </div>`).join("")}
    </div>
  </div>`;
}

function metricList(part) {
  const metrics = selectedParticipant()?.tui?.[part]?.metrics || [];
  if (!metrics.length) return '<div class="error-state compact">NO STATION DATA</div>';
  return `<div class="metric-list">${metrics.map(metric => {
    const max = Number(metric.max || 100);
    const numeric = Number(metric.value || 0);
    const width = Math.max(0, Math.min(100, max ? numeric / max * 100 : 0));
    const formatted = Number.isFinite(numeric) ? (Math.abs(numeric) >= 100 ? numeric.toFixed(0) : numeric.toFixed(2)) : metric.value;
    return `<div class="metric" title="${esc(metric.label)}">
      <label>${esc(metric.label)}</label>
      <div class="metric-track"><i style="--value:${width}%"></i></div>
      <b>${esc(formatted)}${esc(metric.unit || "")}</b>
    </div>`;
  }).join("")}</div>`;
}

function renderParticipantRail() {
  const p = selectedParticipant();
  if (!p) {
    const registered=(state.payload.pipeline?.sessions || []).filter(s=>s.participant_registration).length;
    $("#participantRail").innerHTML=`<div class="error-state">${registered ? "Participant data is being processed. The result will appear here and in ALL RECORDS." : "Waiting for a new participant scan."}</div>`;
    return;
  }
  const planet = planetById(p.winner);
  const skin = skinFor(p.winner);
  const hard = planet.hard_data || {};
  const motion = planet.motion_profile || {};
  const scores = PLANET_IDS.map(id => {
    const planetSkin = skinFor(id);
    return `<i style="--value:${Math.round(scoreOf(p, id) * 100)}%;--color:${planetSkin.color}"></i>`;
  }).join("");
  const odourVector = Object.entries(p.odour || {})
    .map(([key, value]) => `${key.slice(0, 3).toUpperCase()} ${Number(value || 0).toFixed(2)}`)
    .join(" / ");
  const visitorItems = [
    { label: "Assigned world", value: p.winner_display || planet.display_name || p.winner },
    { label: "Material", value: skin.label },
    { label: "Orbit speed", value: `${num(motion.speed_factor, 1).toFixed(2)}x` },
    { label: "Odour vector", value: odourVector || "NO TRACE" },
  ];

  $("#participantRail").innerHTML = `
    <section class="visitor-card" style="--planet:${skin.color}">
      <div class="visitor-header">
        <div>
          <span class="eyebrow">VISITOR TRAINING RECORD</span>
          <h2>${esc(participantId(p))}</h2>
          <p>${esc(p.winner_display || planet.display_name || p.winner)}<br>${esc(p.timestamp || "LOCAL DATASET")}</p>
        </div>
        <div class="agent-seal">NO.${String(participantNumber(p)).padStart(3, "0")}</div>
      </div>
      <div class="visitor-table-head">ASSIGNMENT / PLANETARY MATCH</div>
      ${infoTable(visitorItems)}
    </section>

    <section class="info-block">
      <h3>${esc(posterStatus(p))}</h3>
      <button id="posterButton" class="poster-button" type="button" style="--planet:${skin.color}">
        <img src="${esc(posterImage(p))}" alt="${esc(participantId(p))} ${p.pipeline_stage && !p.has_poster ? 'planet style preview; personal image pending' : 'generated planetary poster'}">
        <div class="poster-noise" aria-hidden="true"></div>
        <div class="poster-xray" aria-hidden="true">
          <i></i><i></i><i></i><i></i>
        </div>
        <div class="poster-vertical">${esc(planet.display_name || p.winner)}</div>
        <div class="poster-top"><span>${p.pipeline_stage && !p.has_poster ? 'PERSONAL POSTER PENDING' : 'LSL-M6 / PLANETARY XRAY'}</span><b>SIGNAL ${Math.round(scoreOf(p, p.winner) * 100)}%</b></div>
        <div class="poster-bottom">
          <small>TRAINING SPECIMEN / ${esc(agentName(p.winner))}</small>
          <strong>${esc(lslNumber(p))}</strong>
          <em>${esc(planet.display_name || p.winner)} / ${esc(skin.material)}</em>
          <div class="poster-scoreline">${scores}</div>
        </div>
        <span class="poster-open">&gt;</span>
      </button>
    </section>

    <section class="info-block compact-block">
      <h3>TUI OPERATION DATA / LIVE SCAN</h3>
      ${tuiMarquee(p.tui)}
    </section>`;

  $("#posterButton")?.addEventListener("click", () => openJourney(p));
}

function axisMetrics(axes, color) {
  return `<div class="metric-list">${Object.entries(axes).map(([key, value]) => `
    <div class="metric">
      <label>${esc(key.toUpperCase())}</label>
      <div class="metric-track"><i style="--value:${Math.round(Number(value || 0) * 100)}%;background:${color}"></i></div>
      <b>${Number(value || 0).toFixed(2)}</b>
    </div>`).join("")}</div>`;
}

function polarPoint(cx, cy, radius, angle) {
  const rad = (angle - 90) * Math.PI / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

function donutPath(cx, cy, outer, inner, start, end) {
  const large = end - start > 180 ? 1 : 0;
  const outerStart = polarPoint(cx, cy, outer, end);
  const outerEnd = polarPoint(cx, cy, outer, start);
  const innerStart = polarPoint(cx, cy, inner, start);
  const innerEnd = polarPoint(cx, cy, inner, end);
  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outer} ${outer} 0 ${large} 0 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    `A ${inner} ${inner} 0 ${large} 1 ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function renderSignalPie(p, winnerId) {
  const total = PLANET_IDS.reduce((sum, id) => sum + Math.max(0, scoreOf(p, id)), 0) || 1;
  let cursor = 0;
  const cx = 180;
  const cy = 110;
  const outer = 58;
  const inner = 32;
  const slices = PLANET_IDS.map((id, index) => {
    const raw = Math.max(0, scoreOf(p, id));
    const start = cursor * 360;
    cursor += raw / total;
    const end = cursor * 360;
    const mid = (start + end) / 2;
    const anchor = polarPoint(cx, cy, outer + 8, mid);
    return { id, start, end, mid, anchor, score: raw };
  });
  for (const side of [-1, 1]) {
    const items = slices.filter(s => (s.anchor.x < cx ? -1 : 1) === side).sort((a,b) => a.anchor.y-b.anchor.y);
    items.forEach((s, i) => { s.pos = {x:side < 0 ? 8 : 352, y: (i + 1) * 220 / (items.length + 1), anchor:side < 0 ? 'start' : 'end', side}; });
  }

  return `<div class="agent-pie-board">
    <svg class="signal-pie-svg" viewBox="0 0 360 220" aria-label="Planet probability pie chart">
      <circle class="pie-guide" cx="${cx}" cy="${cy}" r="69"></circle>
      ${slices.map(slice => `<path class="pie-slice pie-slice-click ${slice.id === winnerId ? "winner" : ""}" role="button" tabindex="0" data-agent="${esc(slice.id)}" d="${donutPath(cx, cy, outer, inner, slice.start, slice.end)}" fill="${esc(skinFor(slice.id).color)}"></path>`).join("")}
      ${slices.map(slice => {
        const planet = planetById(slice.id);
        const skin = skinFor(slice.id);
        return `<g class="pie-label ${winnerId === slice.id ? "winner" : ""}">
          <path class="pie-leader" stroke="${esc(skin.color)}" d="M ${slice.anchor.x} ${slice.anchor.y} L ${slice.pos.side < 0 ? 102 : 258} ${slice.pos.y+3} L ${slice.pos.side < 0 ? 76 : 284} ${slice.pos.y+3}" />
          <text x="${slice.pos.x}" y="${slice.pos.y}" text-anchor="${slice.pos.anchor}" fill="${esc(skin.color)}">${esc(planet.display_name || slice.id)}</text>
          <text class="sub" x="${slice.pos.x}" y="${slice.pos.y + 11}" text-anchor="${slice.pos.anchor}">${(slice.score * 100).toFixed(1)}%</text>
        </g>`;
      }).join("")}
      <circle class="pie-core" cx="${cx}" cy="${cy}" r="${inner - 3}"></circle>
    </svg>
    <button type="button" class="dominant-signal" data-agent="${esc(winnerId)}" style="--color:${skinFor(winnerId).color}">
      <span>DOMINANT SIGNAL</span>
      <strong>${esc(planetById(winnerId).display_name || winnerId)}</strong>
      <small>${(scoreOf(p, winnerId) * 100).toFixed(1)}%</small>
    </button>
  </div>`;
}

function renderRightOdourTrace(p) {
  const skin = skinFor(p.winner);
  return `<section class="right-odour-trace" style="--planet:${skin.color}">
    <div class="section-title mini"><span>ODOUR MAPPING / FIVE-AXIS TRACE</span><b>LIVE</b></div>
    ${axisMetrics(p.odour || {}, skin.color)}
  </section>`;
}

function renderOdourAxis(p) {
  const axes = ['volatility', 'chemistry', 'intensity'];
  const position = values => axes.map(key => values?.[key] == null ? NaN : Number(values[key]));
  const project = ([x,y,z]) => [150 + (x-y)*105, 207 + (x+y)*48 - z*145];
  const line = (a,b) => { const A=project(a), B=project(b); return `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}"/>`; };
  let grid = '';
  for (let i=0;i<=4;i++) { const v=i/4; grid += line([v,0,0],[v,1,0])+line([0,v,0],[1,v,0])+line([0,1,v],[1,1,v])+line([0,1,v],[0,0,v])+line([v,1,0],[v,1,1])+line([0,v,0],[0,v,1]); }
  const regions = PLANET_IDS.map(id => {
    const center=position(planetById(id).odour_axes);
    if (!center.every(Number.isFinite)) return '';
    const [cx,cy]=project(center); const color=skinFor(id).color;
    return `<g class="pom-region" style="color:${color}"><circle cx="${cx}" cy="${cy}" r="4" fill="currentColor"/><text x="${cx+5}" y="${cy-5}">${esc(planetById(id).display_name || id)}</text></g>`;
  }).join('');
  const point=position(p.odour);
  if (!point.every(Number.isFinite)) return '<section class="odour-space">CALIBRATED M2 COORDINATES UNAVAILABLE</section>';
  const [px,py]=project(point);
  const winner=position(planetById(p.winner).odour_axes);
  const matchLine=winner.every(Number.isFinite) ? `<g class="pom-grid">${line(point,winner)}</g>` : '';
  return `<section class="odour-space"><div class="section-title mini"><span>PERSONAL ODOUR MAP / 3D</span><b>0–1</b></div><svg class="personal-pom" viewBox="25 50 250 260" role="img" aria-label="Calibrated M2 volatility, chemistry and intensity coordinates for ${esc(lslNumber(p))}"><g class="pom-grid">${grid}</g>${regions}${matchLine}<circle cx="${px}" cy="${py}" r="4" fill="#fff" stroke="#111"/><text class="pom-visitor" x="${px+6}" y="${py+10}">${esc(lslNumber(p))}</text><text class="pom-axis-label" x="185" y="303">X / VOLATILITY</text><text class="pom-axis-label" x="27" y="303">Y / CHEMISTRY</text><text class="pom-axis-label" x="27" y="60">Z / INTENSITY</text></svg><div class="pom-note">CALIBRATED M2 COORDINATES · X ${point[0].toFixed(3)} / Y ${point[1].toFixed(3)} / Z ${point[2].toFixed(3)}<br>PLANET POINTS: M0 REFERENCE VECTORS · MATCH USES ALL FIVE AXES</div></section>`;
/*
  const rawParticipant = m3SamplePoint(p);
  const toCoord = value => `${(value * 45).toFixed(1)}px`;
  const dotStyle = (point, color) =>
    `--x:${toCoord(point.x)};--y:${toCoord(-point.y)};--z:${(point.z * 12).toFixed(1)}px;--color:${color}`;
  const selectedId = participantId(p);
  const sampleDots = (state.payload.m3_space?.samples || []).map(sample => {
    const point = m3PointFromArray(sample.pos);
    const color = sample.col || skinFor(sample.winner).color;
    return { ...sample, point, color };
  });
  const planetDots = PLANET_IDS.map(id => {
    const planet = planetById(id);
    const point = m3PlanetPoint(id);
    return { id, planet, point, skin: skinFor(id) };
  });
  return `<section class="odour-space">
    <div class="section-title mini"><span>3D ODOUR MAP / PC1-PC2 PROJECTION</span><b>PC1 = X / PC2 = Y</b></div>
    <div class="odour-cube-scene m3-space-scene pc12-projection" aria-label="M3 PCA odour coordinate grid with PC1 on X axis and PC2 on Y axis">
      <div class="m3-star-field" aria-hidden="true"></div>
      <div class="odour-cube">
        <div class="m3-axis axis-x"><span>PC1 / X</span></div>
        <div class="m3-axis axis-y"><span>PC2 / Y</span></div>
        <div class="m3-axis axis-z"><span>PC3 / DEPTH</span></div>
        <div class="odour-plane plane-pc12"><span>PC1 / PC2</span></div>
        <div class="odour-plane plane-pc13"><span>PC1 / PC3</span></div>
        <div class="odour-plane plane-pc23"><span>PC2 / PC3</span></div>
        ${sampleDots.map(dot => `<span class="odour-dot sample-dot${dot.id === selectedId ? " is-selected" : ""}" title="${esc(dot.id)}: pc1 ${dot.point.x.toFixed(2)} / pc2 ${dot.point.y.toFixed(2)} / pc3 ${dot.point.z.toFixed(2)}" style="${dotStyle(dot.point, dot.color)}"><i></i></span>`).join("")}
        ${planetDots.map(dot => `<button class="odour-dot planet-dot" type="button" title="${esc(agentName(dot.id))}: pc1 ${dot.point.x.toFixed(2)} / pc2 ${dot.point.y.toFixed(2)} / pc3 ${dot.point.z.toFixed(2)}" style="${dotStyle(dot.point, dot.skin.color)}">
          <em></em>
          <i></i><span>${esc(agentShortName(dot.id))}</span>
        </button>`).join("")}
        <button class="odour-dot visitor-dot" type="button" title="${esc(participantId(p))}: pc1 ${rawParticipant.x.toFixed(2)} / pc2 ${rawParticipant.y.toFixed(2)} / pc3 ${rawParticipant.z.toFixed(2)}" style="${dotStyle(rawParticipant, "var(--planet)")}">
          <em></em>
          <i></i><span>${esc(participantId(p))}</span>
        </button>
      </div>
      <div class="axis-caption">pc1:${rawParticipant.x.toFixed(2)} pc2:${rawParticipant.y.toFixed(2)} pc3:${rawParticipant.z.toFixed(2)}</div>
    </div>
  </section>`; */
}

function renderAgentScores() {
  const p = selectedParticipant();
  if (!p) { $("#winnerSignal").textContent="--"; $("#agentScores").innerHTML=""; return; }
  $("#winnerSignal").textContent = `${Math.round(scoreOf(p, p.winner) * 100)}% MATCH`;
  const winnerId = PLANET_IDS.reduce((best, id) => scoreOf(p, id) > scoreOf(p, best) ? id : best, PLANET_IDS[0]);
  $("#agentScores").innerHTML = `${renderRightOdourTrace(p)}${renderSignalPie(p, winnerId)}${renderOdourAxis(p)}`;
  document.querySelectorAll(".dominant-signal, .pie-slice-click").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedAgent = button.dataset.agent;
      state.audioIndex = 0;
      renderAgentScores();
      renderOracleGreeting();
      renderAudio();
      document.documentElement.style.setProperty("--planet", skinFor(state.selectedAgent).color);
      openWorld(state.selectedAgent);
    });
    button.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
    });
  });
}

function residentGreeting(planet) {
  const greetings = {
    gj887b: "Hello from the heat shelters of GJ 887 b. We speak in short signals here; the sulphur wind is already at the door.",
    hd20794d: "Hello from the mineral stations of HD 20794 d. We listen for pressure first, then answer like stone remembering rain.",
    kepler22b: "Hello from the blue-grey tide decks of Kepler-22 b. Bring your question quietly; the water keeps a longer clock than we do.",
    kepler442b: "Hello from the clay-lit fields of Kepler-442 b. We answer slowly, with frost on the instruments and warmth under the ground.",
    taucetf: "Hello from the ice-mist outposts of tau Cet f. Step softly; every signal crosses the cold before it reaches us.",
    toi715b: "Hello from the crimson dayline of TOI-715 b. We read memory in red light, through sealed glass and solar dust.",
  };
  return greetings[planet.planet_id] ||
    `Hello from ${planet.display_name}. We are listening from inside the training field.`;
}

function renderOracleGreeting() {
  const planet = selectedPlanet();
  if (!planet.planet_id) return;
  $("#oracleAgent").textContent = agentName(planet.planet_id);
  $("#chatLog").innerHTML = `<div class="chat-message">${esc(residentGreeting(planet))}</div>`;
}

function requestAudioAutoplay() {
  const player = $("#audioPlayer");
  if (!player?.src) return;
  player.volume = 0.62;
  player.play().catch(() => {
    const retry = () => {
      player.play().catch(() => {});
      window.removeEventListener("pointerdown", retry);
      window.removeEventListener("keydown", retry);
    };
    window.addEventListener("pointerdown", retry, { once: true });
    window.addEventListener("keydown", retry, { once: true });
  });
}

function renderAudio() {
  const planet = selectedPlanet();
  const player = $("#audioPlayer");
  if (!player) return;
  const tracks = planet.audio_urls || [];
  if ($("#audioPlanet")) $("#audioPlanet").textContent = `${agentName(planet.planet_id)} / ${planet.display_name || "ARCHIVE AUDIO"}`;
  if (!tracks.length) {
    if ($("#audioTitle")) $("#audioTitle").textContent = "NO AUDIO SIGNAL";
    if ($("#audioIndex")) $("#audioIndex").textContent = "00";
    player.removeAttribute("src");
    return;
  }
  state.audioIndex = (state.audioIndex + tracks.length) % tracks.length;
  const track = tracks[state.audioIndex];
  if ($("#audioTitle")) $("#audioTitle").textContent = "BACKGROUND SIGNAL";
  if ($("#audioIndex")) $("#audioIndex").textContent = String(state.audioIndex + 1).padStart(2, "0");
  player.src = track.url;
  requestAudioAutoplay();
}

function selectParticipant(id) {
  const participant = participantById(id);
  if (!participant) return;
  state.selectedId = id;
  state.selectedAgent = participant.winner;
  state.audioIndex = 0;
  state.tuiPart = "part1";
  renderAll();
}

function bindEvents() {
  function commitParticipantInput(event) {
    const id = normalizeParticipant(event.target.value);
    const participant = participantById(id);
    if (participant) selectParticipant(id);
    else {
      $("#systemStatus").textContent = `${id || "UNKNOWN"} NOT IN THIS VIEW`;
      window.setTimeout(() => {
        renderPipelineStatus();
      }, 1600);
    }
  }
  $("#participantInput").addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitParticipantInput(event);
      event.target.blur();
    }
  });
  $("#participantInput").addEventListener("blur", commitParticipantInput);
  $("#recordsButton").addEventListener("click", openRecords);
  $("#planetsButton").addEventListener("click", openPlanetLibrary);
  $("#dataSource").addEventListener("change", async event => {
    if (refreshInProgress) { event.target.value=state.source; return; }
    refreshInProgress=true;
    const previousSource=state.source;
    try {
      const incoming=await fetchPayload(event.target.value);
      closeOverlay(); hideTrainingComplete();
      state.payload=incoming;
      const selected=incoming.participants.at(-1);
      state.selectedId=participantId(selected);
      state.selectedAgent=selected?.winner || PLANET_IDS[0];
      state.completionShown=false;
      state.tuiPart="part1";
      $("#participantInput").value="";
      renderDataSource(); seedParticles(); renderAll(); renderPipelineStatus();
    } catch (error) { event.target.value=previousSource; $("#systemStatus").textContent="DATA SOURCE UNAVAILABLE"; }
    finally { refreshInProgress=false; }
  });
  $("#chatForm").addEventListener("submit", sendChat);
  $("#trainingComplete").addEventListener("click", hideTrainingComplete);
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && state.overlay) closeOverlay();
    if (event.key === "Escape") hideTrainingComplete();
  });
}

async function sendChat(event) {
  event.preventDefault();
  const input = $("#chatInput");
  const message = input.value.trim();
  if (!message) return;
  const formButton = $("#chatForm button");
  $("#chatLog").insertAdjacentHTML("beforeend", `<div class="chat-message user">${esc(message)}</div><div class="chat-message loading">OLLAMA / READING TRAINING FIELD...</div>`);
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  input.value = "";
  formButton.disabled = true;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participant_id: state.selectedId, planet_id: state.selectedAgent, message }),
    });
    const result = await response.json();
    $("#chatLog .loading")?.remove();
    $("#chatLog").insertAdjacentHTML("beforeend", `<div class="chat-message">${esc(result.reply || "NO SIGNAL")}</div>`);
  } catch (error) {
    $("#chatLog .loading")?.remove();
    $("#chatLog").insertAdjacentHTML("beforeend", '<div class="chat-message">LOCAL ORACLE OFFLINE. THE ARCHIVE REMAINS AVAILABLE.</div>');
  } finally {
    formButton.disabled = false;
    $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  }
}

function overlayToolbar(code, title) {
  return `<header class="overlay-toolbar"><div><span>${esc(code)}</span><h2>${esc(title)}</h2></div><button class="icon-button overlay-close" type="button" aria-label="Close" title="Close">X</button></header>`;
}

function mountOverlay(html) {
  state.overlay = "open";
  $("#overlayRoot").innerHTML = `<section class="overlay">${html}</section>`;
  $(".overlay-close")?.addEventListener("click", closeOverlay);
  document.body.style.overflow = "hidden";
}

function closeOverlay() {
  state.overlay = "";
  state.world = null;
  $("#overlayRoot").innerHTML = "";
  document.body.style.overflow = "";
}

function openJourney(p) {
  const planet = planetById(p.winner);
  const skin = skinFor(p.winner);
  const hard = planet.hard_data || {};
  const axes = ['volatility', 'chemistry', 'intensity', 'valence', 'persistence'];
  const field = (label, value) => `<div class="journey-field"><span>${esc(label)}</span><b>${esc(value ?? 'NOT AVAILABLE')}</b></div>`;
  const display = (v, unit = '') => v == null ? 'NOT AVAILABLE' : `${valueOf(v)}${unit}`;
  const sections = Object.entries(p.tui || {}).map(([part, station]) => `<section class="journey-panel"><div class="journey-kicker">TUI / ${esc(part.toUpperCase())}</div><h3>${esc(station.label || part)}</h3><div class="journey-metrics">${(station.metrics || []).map(m => field(m.label, formatMetricValue(m))).join('') || '<p>NO DATA AVAILABLE</p>'}</div></section>`).join('');
  const axisRows = axes.map(key => `<div class="journey-axis"><span>${esc(key.toUpperCase())}</span><b>${p.odour?.[key] == null ? '—' : Number(p.odour[key]).toFixed(3)}</b><b>${planet.odour_axes?.[key] == null ? '—' : Number(planet.odour_axes[key]).toFixed(3)}</b></div>`).join('');
  const pomSource=p.pipeline_stage ? p.personal_pom_url : '';
  const pomPanel = `<section class="journey-panel journey-pom"><div class="journey-kicker">PERSONAL ODOUR MAP / ${esc(participantId(p))}</div><h3>Participant coordinate field</h3><p class="journey-pom-source">Calibrated M2 volatility / chemistry / intensity coordinates</p><img class="journey-pom-image" src="${esc(pomSource || 'about:blank')}" alt="Personal odour coordinate map for ${esc(participantId(p))}"><div class="journey-pom-fallback" hidden><p>Showing the calibrated M2 coordinate field.</p>${renderOdourAxis(p)}</div></section>`;
  mountOverlay(`${overlayToolbar('M6 / PARTICIPANT JOURNEY', lslNumber(p))}<div class="journey" style="--planet:${skin.color}">
    <section class="journey-hero"><div class="journey-image"><img src="${esc(posterImage(p))}" alt="${esc(lslNumber(p))} poster"></div><div class="journey-intro"><span class="journey-kicker">VISITOR TRAINING RECORD / ${esc(participantId(p))}</span><h2>${esc(lslNumber(p))}</h2><p class="journey-match">${esc(planet.display_name || p.winner)} <strong>${(scoreOf(p,p.winner)*100).toFixed(1)}% MATCH</strong></p><p>${esc(skin.material)} · ${esc(p.timestamp || 'LOCAL DATASET')}</p><p>${esc(p.dialogue || '')}</p><button class="journey-world" type="button">EXPLORE PLANET ARCHIVE →</button></div></section>
    <div class="journey-heading"><span>01 / INPUT</span><h2>TUI training record</h2></div><div class="journey-tui">${sections || '<div class="journey-panel">NO TUI DATA AVAILABLE</div>'}</div>
    <div class="journey-heading"><span>02 / INTERPRETATION</span><h2>Odour correspondence</h2></div><div class="journey-interpretation"><section class="journey-panel"><div class="journey-kicker">FIVE-AXIS PROFILE / 0–1</div><div class="journey-axis journey-axis-head"><span>AXIS</span><b>VISITOR</b><b>PLANET*</b></div>${axisRows}<p class="journey-note">* Planet odour values are inferred from project rules, not measured planetary smells. Values are shown side by side, not as a causal explanation of the match.</p></section>${pomPanel}<section class="journey-panel"><div class="journey-kicker">RECOMMENDED SCENT / DESIGN INTERPRETATION</div><h3 class="journey-scent">${esc(SCENT_RECOMMENDATIONS[p.winner] || 'SCENT NOT AVAILABLE')}</h3><p>Suggested from ${esc(planet.display_name || p.winner)}'s speculative scent profile; not a measured odour or a personalised formula.</p><div class="journey-kicker">PLANETARY SCENT / SPECULATIVE</div><p>${esc(planet.earth_memory?.one_line || 'No scent correspondence available.')}</p><div class="journey-tags">${(planet.descriptors || []).map(d=>`<span>${esc(d)}</span>`).join('')}</div><div class="journey-kicker">EARTH MEMORY</div><ul>${(planet.earth_memory?.sensory_anchors || []).map(d=>`<li>${esc(d)}</li>`).join('')}</ul></section></div>
    <div class="journey-heading"><span>03 / ASSIGNMENT</span><h2>Planetary match</h2></div><div class="journey-assignment"><section class="journey-panel"><div class="journey-kicker">MATCH DISTRIBUTION</div>${PLANET_IDS.map(id=>`<div class="journey-score"><span style="background:${skinFor(id).color}"></span><b>${esc(planetById(id).display_name || id)}</b><strong>${(scoreOf(p,id)*100).toFixed(1)}%</strong></div>`).join('')}</section><section class="journey-panel"><div class="journey-kicker">PLANET DATA / SOURCE AS RECORDED</div><div class="journey-metrics">${field('MASS / EARTH',display(hard.mass_earth))}${field('EQUILIBRIUM TEMPERATURE',display(hard.teq_k,' K'))}${field('STELLAR TEMPERATURE',display(hard.teff_k,' K'))}${field('STAR CLASS',display(hard.star_class))}${field('ECCENTRICITY',display(hard.eccentricity))}${field('REFERENCE',hard.reference || 'NOT AVAILABLE')}</div></section></div>
  </div>`);
  $('.journey-world')?.addEventListener('click', () => openWorld(p.winner));
  const pomImage = $('.journey-pom-image');
  const showPomFallback = () => { pomImage.hidden = true; $('.journey-pom-fallback').hidden = false; };
  pomImage?.addEventListener('error', showPomFallback);
  if (!pomSource || (pomImage?.complete && !pomImage.naturalWidth)) showPomFallback();
}

function openRecords() {
  const participants = [...state.payload.participants].sort((a, b) => participantNumber(b) - participantNumber(a));
  mountOverlay(`${overlayToolbar(`M6 / ${state.source === "live" ? "LIVE TUI" : "PREVIOUS RECORDS"}`, `All ${participants.length} Participant Records`)}
    <div class="archive-grid">${participants.map(p => {
      const skin = skinFor(p.winner);
      return `<button type="button" class="archive-card" data-id="${esc(participantId(p))}" style="--color:${skin.color}">
        <img src="${esc(posterImage(p))}" alt="">
        <div><strong>${esc(participantId(p))}</strong><span>${Math.round(scoreOf(p, p.winner) * 100)}%</span>
        <p>${esc(agentName(p.winner))} / ${esc(p.winner_display || p.winner)}<br>${esc(p.image_status)}</p></div>
      </button>`;
    }).join("")}</div>`);
  document.querySelectorAll(".archive-card").forEach(button => {
    button.addEventListener("click", () => { const id = button.dataset.id; closeOverlay(); selectParticipant(id); });
  });
}

function openPlanetLibrary() {
  mountOverlay(`${overlayToolbar('M6 / PLANETARY ARCHIVE', 'Explore all six planets')}
    <div class="planet-library-intro">Six planet profiles from the published M6 dataset. Physical values retain their source labels; landscapes and scent descriptions are artistic interpretations.</div>
    <div class="planet-library">${PLANET_IDS.map(id => {
      const planet = planetById(id);
      const hard = planet.hard_data || {};
      const motion = planet.motion_profile || {};
      const image = planet.surface_url || planet.material_url || '';
      const summary = planet.persona?.temperament || planet.earth_memory?.one_line || '';
      return `<button class="planet-library-card" type="button" data-planet="${esc(id)}" style="--planet:${skinFor(id).color}">
        <div class="planet-library-image">${image ? `<img src="${esc(image)}" alt="${esc(planet.display_name)} landscape">` : ''}</div>
        <div class="planet-library-copy"><span>${esc(agentName(id))} / ${esc(skinFor(id).label)}</span><h3>${esc(planet.display_name || id)}</h3>
          <p>${esc(String(summary).slice(0, 210))}</p>
          <div class="planet-library-metrics"><span>ORBIT <b>${num(motion.orbital_period_days, 0).toFixed(2)} d</b></span><span>TEQ <b>${esc(valueOf(hard.teq_k))} K</b></span><span>MASS <b>${esc(valueOf(hard.mass_earth))} M⊕</b></span></div>
          <strong>OPEN PLANET PROFILE →</strong></div>
      </button>`;
    }).join('')}</div>`);
  document.querySelectorAll('.planet-library-card').forEach(button => {
    button.addEventListener('click', () => openWorld(button.dataset.planet));
  });
}

async function openWorld(planetId) {
  mountOverlay(`${overlayToolbar(`${agentName(planetId)} / LOADING`, planetId.toUpperCase())}<div class="error-state">READING PERSONA, SAM AND EARTH MEMORY ARCHIVES...</div>`);
  try {
    let world = state.worldCache.get(planetId);
    if (!world) {
      world = {planet:planetById(planetId),memories:[],outlines:[],diagram_url:""};
      state.worldCache.set(planetId, world);
    }
    state.world = world;
    state.pairIndex = 0;
    renderWorld();
  } catch (error) {
    $(".overlay").innerHTML = `${overlayToolbar(`${agentName(planetId)} / ERROR`, planetId.toUpperCase())}<div class="error-state">WORLD ARCHIVE COULD NOT BE LOADED.</div>`;
    $(".overlay-close")?.addEventListener("click", closeOverlay);
  }
}

async function openPosterWorld(planetId) {
  mountOverlay(`${overlayToolbar("POSTER WORLD / LOADING", planetId.toUpperCase())}<div class="error-state">READING DIAGRAM AND EARTH MEMORY...</div>`);
  try {
    let world = state.worldCache.get(planetId);
    if (!world) {
      world = {planet:planetById(planetId),memories:[],outlines:[],diagram_url:""};
      state.worldCache.set(planetId, world);
    }
    state.world = world;
    state.pairIndex = 0;
    renderPosterWorld();
  } catch (error) {
    $(".overlay").innerHTML = `${overlayToolbar("POSTER WORLD / ERROR", planetId.toUpperCase())}<div class="error-state">POSTER WORLD COULD NOT BE LOADED.</div>`;
    $(".overlay-close")?.addEventListener("click", closeOverlay);
  }
}

function renderWorld() {
  const world = state.world;
  if (!world) return;
  const planet = world.planet;
  const skin = skinFor(planet.planet_id);
  const hard = planet.hard_data || {};
  const motion = planet.motion_profile || {};
  const persona = planet.persona || {};
  const hero = selectedParticipant()?.winner === planet.planet_id ? posterImage(selectedParticipant()) :
    planet.latest_poster_url || planet.surface_url || planet.material_url || world.memories?.[0]?.url || "";
  const worldCopy = [persona.voice, persona.temperament, persona.imagery, persona.narrative_seed].filter(Boolean).join("\n\n");
  document.documentElement.style.setProperty("--planet", skin.color);
  $(".overlay").innerHTML = `
    ${overlayToolbar(`${agentName(planet.planet_id)} / WORLD MODEL`, planet.display_name)}
    <section class="world-lab" style="--planet:${skin.color}">
      <nav class="world-planet-nav" aria-label="Other planet profiles"><button class="world-back" type="button">← ALL PLANETS</button>${PLANET_IDS.map(id => `<button class="world-planet-link" type="button" data-planet="${esc(id)}" ${id === planet.planet_id ? 'aria-current="page"' : ''}>${esc(planetById(id).display_name || id)}</button>`).join('')}</nav>
      <section class="world-hero compact-hero">
        <div class="world-image">
          ${hero ? `<img src="${esc(hero)}" alt="">` : ""}
          <div class="world-code"><span>${esc(skin.label)} / ${esc(skin.material)}</span><strong>${esc(planet.display_name)}</strong></div>
        </div>
        <div class="world-copy">
          <span class="learned">SCI-FI RESIDENT BRIEF / ${esc(agentName(planet.planet_id))}</span>
          <h3>${esc(planet.display_name)}</h3>
          <p>${esc((worldCopy || planet.astro_profile || "").slice(0, 760))}</p>
          <div class="world-data">
            <div><span>TEFF</span><b>${esc(valueOf(hard.teff_k))} K</b></div>
            <div><span>MASS</span><b>${esc(valueOf(hard.mass_earth))} ME</b></div>
            <div><span>TEQ</span><b>${esc(valueOf(hard.teq_k))} K</b></div>
            <div><span>ORBIT</span><b>${num(motion.orbital_period_days, 0).toFixed(2)} D</b></div>
            <button class="world-learn-more" type="button" data-planet="${esc(planet.planet_id)}">Learn more</button>
          </div>
        </div>
      </section>
      <section class="world-memory-board">
        <section class="earth-suite-panel">
          <div class="world-section-head compact"><div><p>PLANET ON EARTH / LAYERED LANDSCAPE</p><h3>${esc(planet.display_name)}</h3></div><span>PUBLISHED IMAGE</span></div>
          <img src="${esc(planet.surface_url || planet.material_url || "")}" alt="${esc(planet.display_name)} landscape">
        </section>
      </section>
      <section class="world-extra"><div><span>PLANET DATA / SOURCE AS RECORDED</span><div class="world-facts"><p>STELLAR CLASS <b>${esc(valueOf(hard.star_class))}</b></p><p>ECCENTRICITY <b>${esc(valueOf(hard.eccentricity))}</b></p><p>HOST TEMPERATURE <b>${esc(valueOf(hard.teff_k))} K</b><small>${esc(hard.teff_k?.source || '')}</small></p><p>MASS / EARTH <b>${esc(valueOf(hard.mass_earth))}</b><small>${esc(hard.mass_earth?.source || '')}</small></p><p>EQUILIBRIUM TEMPERATURE <b>${esc(valueOf(hard.teq_k))} K</b><small>${esc(hard.teq_k?.source || '')}</small></p></div><small>${esc(hard.reference || '')}</small></div><div><span>FIVE-AXIS ODOUR MODEL / ARTISTIC INTERPRETATION</span><div class="world-axes">${['volatility','chemistry','intensity','valence','persistence'].map(axis => `<div><label>${esc(axis.toUpperCase())}</label><i><b style="width:${Math.max(0,Math.min(100,Number(planet.odour_axes?.[axis] || 0)*100))}%"></b></i><strong>${Number(planet.odour_axes?.[axis] || 0).toFixed(2)}</strong></div>`).join('')}</div><p>${esc(planet.earth_memory?.one_line || '')}</p></div></section>
    </section>`;
  $(".overlay-close")?.addEventListener("click", closeOverlay);
  $(".world-learn-more")?.addEventListener("click", event => openPosterWorld(event.currentTarget.dataset.planet));
  $(".world-back")?.addEventListener("click", openPlanetLibrary);
  document.querySelectorAll('.world-planet-link').forEach(button => button.addEventListener('click', () => openWorld(button.dataset.planet)));
}

function renderPosterWorld() {
  const world = state.world;
  if (!world) return;
  const planet = world.planet;
  const skin = skinFor(planet.planet_id);
  const participant = selectedParticipant();
  const fallbackHero = posterImage(participant) || planet.latest_poster_url || planet.surface_url || planet.material_url || world.memories?.[0]?.url || "";
  document.documentElement.style.setProperty("--planet", skin.color);
  $(".overlay").innerHTML = `
    ${overlayToolbar(`${agentName(planet.planet_id)} / DIAGRAM FIELD`, planet.display_name)}
    <section class="poster-world diagram-only" style="--planet:${skin.color}">
      <section class="poster-diagram-panel">
        <div class="world-section-head compact"><div><p>PLANETARY DIAGRAM</p><h3>${esc(planet.display_name)}</h3></div><span>${world.diagram_url ? "LIVE HTML" : "POSTER IMAGE"}</span></div>
        <div class="poster-diagram-frame">
          ${world.diagram_url ? `<iframe src="${esc(world.diagram_url)}" title="${esc(planet.display_name)} diagram"></iframe>` : `<img src="${esc(fallbackHero)}" alt="">`}
        </div>
      </section>
    </section>`;
  $(".overlay-close")?.addEventListener("click", closeOverlay);
}

function renderPair() {
  const world = state.world;
  if (!world) return;
  const outlines = world.outlines || [];
  const memories = world.memories || [];
  const count = Math.max(outlines.length, memories.length, 1);
  state.pairIndex = (state.pairIndex + count) % count;
  const outline = outlines[state.pairIndex % Math.max(outlines.length, 1)];
  const memory = memories[state.pairIndex % Math.max(memories.length, 1)];
  $("#pairCounter").textContent = `${String(state.pairIndex + 1).padStart(2, "0")} / ${String(count).padStart(2, "0")}`;
  $("#pairViewer").innerHTML = `<div class="pair-viewer">
    <button id="pairPrev" type="button" aria-label="Previous pair" title="Previous pair">&lt;</button>
    <div class="pair-stack">
      <figure class="pair-frame">${outline ? `<img src="${esc(outline.url)}" alt="">` : ""}<figcaption>SAM OUTLINE / ${esc(outline?.label || "NO OUTLINE")}</figcaption></figure>
      <figure class="pair-frame">${memory ? `<img src="${esc(memory.url)}" alt="">` : ""}<figcaption>EARTH MEMORY / ${esc(memory?.label || "NO MEMORY")}</figcaption></figure>
    </div>
    <button id="pairNext" type="button" aria-label="Next pair" title="Next pair">&gt;</button>
  </div>`;
  $("#pairPrev").addEventListener("click", () => { state.pairIndex -= 1; renderPair(); });
  $("#pairNext").addEventListener("click", () => { state.pairIndex += 1; renderPair(); });
}

function showTrainingComplete(participant) {
  if (!participant || state.completionShown) return;
  state.completionShown = true;
  const planet = planetById(participant.winner);
  const skin = skinFor(participant.winner);
  const root = $("#trainingComplete");
  root.innerHTML = `
    <button type="button" class="completion-card" style="--planet:${skin.color}">
      <img src="${esc(posterImage(participant))}" alt="">
      <div class="completion-xray" aria-hidden="true">
        <i></i><i></i><i></i><i></i><i></i>
      </div>
      <div class="completion-vertical">${esc(planet.display_name || participant.winner)}</div>
      <div class="completion-data" aria-hidden="true">
        <span>ORBIT ${num(planet.motion_profile?.orbital_period_days, 0).toFixed(2)} D</span>
        <span>SIGNAL ${(scoreOf(participant, participant.winner) * 100).toFixed(1)}%</span>
        <span>${esc(agentName(participant.winner))}</span>
      </div>
      <div class="completion-copy">
        <span>TRAINING COMPLETE</span>
        <strong>${esc(lslNumber(participant))}</strong>
        <small>${esc(planet.display_name || participant.winner)} / ${esc(agentName(participant.winner))} / ${esc(skin.material)}</small>
      </div>
    </button>`;
  root.classList.add("show");
  root.querySelector(".completion-card")?.addEventListener("click", event => {
    event.stopPropagation();
    hideTrainingComplete();
    state.selectedAgent = participant.winner;
    renderAgentScores();
    renderOracleGreeting();
    renderAudio();
    openWorld(participant.winner);
  });
  window.setTimeout(hideTrainingComplete, 6200);
}

function hideTrainingComplete() {
  $("#trainingComplete").classList.remove("show");
}

function startCosmos() {
  const canvas = $("#cosmos");
  const stage = canvas.parentElement;
  const context = canvas.getContext("2d");
  let lastTime = performance.now();
  let width = 1;
  let height = 1;
  let ratio = 1;

  function resize() {
    const rect = stage.getBoundingClientRect();
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    canvas.height = Math.max(1, Math.floor(rect.height * ratio));
    width = canvas.width;
    height = canvas.height;
  }
  resize();
  window.addEventListener("resize", resize);

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    const localRatio = canvas.width / rect.width;
    return { x: (event.clientX - rect.left) * localRatio, y: (event.clientY - rect.top) * localRatio };
  }

  canvas.addEventListener("pointerdown", event => {
    const point = pointerPosition(event);
    state.dragging = true;
    state.pointer = { ...state.pointer, ...point, downX: point.x, downY: point.y };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    const point = pointerPosition(event);
    if (state.dragging) {
      state.rotationY += (point.x - state.pointer.x) * 0.006 / ratio;
      state.rotationX = Math.max(-1.15, Math.min(1.15, state.rotationX + (point.y - state.pointer.y) * 0.004 / ratio));
    }
    state.pointer.x = point.x;
    state.pointer.y = point.y;
  });
  canvas.addEventListener("pointerup", event => {
    const point = pointerPosition(event);
    const movement = Math.hypot(point.x - state.pointer.downX, point.y - state.pointer.downY);
    state.dragging = false;
    if (movement < 12 * ratio) {
      const nearestPlanet = state.planetBodies.reduce((best, body) => {
        const distance = Math.hypot(point.x - body.screenX, point.y - body.screenY);
        const hitRadius = Math.max(22 * ratio, 18 * ratio * num(body.projectedScale, 1) * 1.4);
        return Number.isFinite(distance) && distance <= hitRadius && (!best || distance < best.distance)
          ? { body, distance } : best;
      }, null);
      if (nearestPlanet) { openWorld(nearestPlanet.body.id); return; }
      const nearest = state.particles.reduce((best, particle) => {
        const distance = Math.hypot(point.x - particle.screenX, point.y - particle.screenY);
        return distance < best.distance ? { particle, distance } : best;
      }, { particle: null, distance: 24 * ratio });
      if (nearest.particle) selectParticipant(nearest.particle.id);
    }
  });
  canvas.addEventListener("pointerleave", () => { if (!state.dragging) { state.pointer.x = -1000; state.pointer.y = -1000; } });

  function rotatePoint(p) {
    const sx = Math.sin(state.rotationX);
    const cx = Math.cos(state.rotationX);
    const sy = Math.sin(state.rotationY);
    const cy = Math.cos(state.rotationY);
    const sz = Math.sin(state.rotationZ);
    const cz = Math.cos(state.rotationZ);

    let x = p.x;
    let y = p.y * cx - p.z * sx;
    let z = p.y * sx + p.z * cx;
    const x2 = x * cy + z * sy;
    z = -x * sy + z * cy;
    x = x2;
    const x3 = x * cz - y * sz;
    y = x * sz + y * cz;
    return { x: x3, y, z };
  }

  function planetPathPoint(body, angle) {
    const x = Math.cos(angle) * body.semiMajor;
    const y = Math.sin(angle) * body.semiMinor;
    const z = Math.sin(angle + body.phase) * body.zRadius;
    const tiltSin = Math.sin(body.tilt);
    const tiltCos = Math.cos(body.tilt);
    return {
      x,
      y: y * tiltCos - z * tiltSin,
      z: y * tiltSin + z * tiltCos,
    };
  }

  function localSatellitePoint(particle, planetBody, angle) {
    const localX = Math.cos(angle) * particle.localRadius;
    const localY = Math.sin(angle) * particle.localRadius * 0.62;
    const localZ = Math.sin(angle * 1.37 + particle.phase) * particle.localZ;
    const tiltSin = Math.sin(particle.localTilt);
    const tiltCos = Math.cos(particle.localTilt);
    const offset = {
      x: localX,
      y: localY * tiltCos - localZ * tiltSin,
      z: localY * tiltSin + localZ * tiltCos,
    };
    const magnet = Math.sin(angle * 2.2 + particle.phase) * (0.012 + particle.localRadius * 0.035);
    return {
      x: planetBody.x + offset.x + magnet,
      y: planetBody.y + offset.y - magnet * 0.35,
      z: planetBody.z + offset.z + magnet * 0.55,
    };
  }

  function cameraSceneTarget(now) {
    const scene = Math.floor(now / 4300) % (PLANET_IDS.length + 1);
    if (scene === 0 || !state.planetBodies.length) {
      return { x: 0, y: 0, z: 0, zoom: 1.06 };
    }
    const body = state.planetBodies[scene - 1];
    return {
      x: body.x * 0.52,
      y: body.y * 0.52,
      z: body.z * 0.52,
      zoom: 1.44,
    };
  }

  function weightedParticleAnchor(particle) {
    const odour = particle.participant?.odour || {};
    const anchor = { x: 0, y: 0, z: 0 };
    let total = 0;
    (particle.weights || []).forEach(weight => {
      const body = state.planetBodies.find(item => item.id === weight.id);
      if (!body) return;
      const pull = Math.pow(Math.max(0, weight.value), 1.18);
      anchor.x += body.x * pull;
      anchor.y += body.y * pull;
      anchor.z += body.z * pull;
      total += pull;
    });
    const scale = total || 1;
    anchor.x /= scale;
    anchor.y /= scale;
    anchor.z /= scale;
    anchor.x += (num(odour.intensity, 0.5) - 0.5) * 0.055;
    anchor.y += (num(odour.chemistry, 0.5) - 0.5) * 0.055;
    anchor.z += (num(odour.valence, 0.5) - 0.5) * 0.07;
    return anchor;
  }

  function project(p) {
    const cameraPoint = {
      x: p.x - state.cameraOffset.x,
      y: p.y - state.cameraOffset.y,
      z: p.z - state.cameraOffset.z,
    };
    const rotated = rotatePoint(cameraPoint);
    const selectedMotion = planetMotion(selectedParticipant()?.winner);
    const fov = Math.min(width, height) * 1.12 * num(selectedMotion.camera_pull, 1) * num(state.cameraZoom, 1);
    const depth = Math.max(0.62, 1.86 + rotated.z);
    return {
      x: width / 2 + rotated.x * fov / depth,
      y: height / 2 + rotated.y * fov / depth,
      z: rotated.z,
      depth,
      scale: Math.max(0.42, Math.min(2.35, 1.25 / depth)),
    };
  }

  function drawSphereGuides(now) {
    context.save();
    context.strokeStyle = "rgba(238,244,238,.16)";
    context.lineWidth = Math.max(0.75, ratio * 0.8);
    context.setLineDash([Math.max(2, 3 * ratio), Math.max(3, 4 * ratio)]);
    const rings = [
      { rx: 1.01, ry: 1.01, rz: 0 },
      { rx: 1.01, ry: 0, rz: 1.01 },
      { rx: 0, ry: 1.01, rz: 1.01 },
    ];
    rings.forEach((ring, ringIndex) => {
      context.beginPath();
      for (let i = 0; i <= 220; i++) {
        const a = i / 220 * Math.PI * 2 + now * 0.00004 * (ringIndex + 1);
        const p = {
          x: Math.cos(a) * ring.rx,
          y: Math.sin(a) * (ring.ry || ring.rz),
          z: Math.sin(a) * ring.rz,
        };
        const q = project(p);
        if (i === 0) context.moveTo(q.x, q.y);
        else context.lineTo(q.x, q.y);
      }
      context.globalAlpha = 0.5;
      context.stroke();
      context.globalAlpha = 1;
      context.strokeStyle = ringIndex % 2 ? "rgba(255,255,255,.14)" : "rgba(255,255,255,.16)";
    });

    context.setLineDash([Math.max(3, 4 * ratio), Math.max(4, 5 * ratio)]);
    state.planetBodies.forEach(body => {
      context.beginPath();
      for (let i = 0; i <= 280; i++) {
        const a = i / 280 * Math.PI * 2;
        const p = planetPathPoint(body, a);
        const q = project(p);
        if (i === 0) context.moveTo(q.x, q.y);
        else context.lineTo(q.x, q.y);
      }
      context.globalAlpha = body.id === selectedParticipant()?.winner ? 0.58 : 0.38;
      context.strokeStyle = body.id === selectedParticipant()?.winner ? "rgba(255,255,255,.84)" : "rgba(255,255,255,.68)";
      context.lineWidth = body.id === selectedParticipant()?.winner ? Math.max(1.55, ratio * 1.55) : Math.max(1.05, ratio * 1.1);
      context.stroke();
    });
    context.restore();
  }

  function updateParticles(dt, now) {
    state.rotationZ += dt * 0.000015;
    if (!state.dragging) {
      state.rotationY += dt * 0.000012;
      state.rotationX += Math.sin(now * 0.00018) * dt * 0.000002;
    }
    const cameraTarget = cameraSceneTarget(now);
    const cameraFollow = Math.min(1, dt * 0.014);
    state.cameraOffset.x += (cameraTarget.x - state.cameraOffset.x) * cameraFollow;
    state.cameraOffset.y += (cameraTarget.y - state.cameraOffset.y) * cameraFollow;
    state.cameraOffset.z += (cameraTarget.z - state.cameraOffset.z) * cameraFollow;
    state.cameraZoom += (cameraTarget.zoom - state.cameraZoom) * cameraFollow;

    state.planetBodies.forEach(body => {
      body.angle += dt * body.speed;
      const point = planetPathPoint(body, body.angle);
      body.x = point.x;
      body.y = point.y;
      body.z = point.z;
      const q = project(body);
      body.screenX = q.x;
      body.screenY = q.y;
      body.depth = q.z;
      body.projectedScale = q.scale;
    });

    state.particles.forEach((particle, index) => {
      const motion = planetMotion(particle.planetId);
      const selected = particle.id === state.selectedId;
      const planetBody = weightedParticleAnchor(particle);
      const angle = now * particle.localSpeed + particle.phase + particle.orbitSlot * 0.11;
      const target = localSatellitePoint(particle, planetBody, angle);
      const lock = selected ? Math.min(1, dt * 0.06) : Math.min(1, dt * 0.042);
      particle.x += (target.x - particle.x) * lock;
      particle.y += (target.y - particle.y) * lock;
      particle.z += (target.z - particle.z) * lock;

      const q = project(particle);
      particle.screenX = q.x;
      particle.screenY = q.y;
      particle.depth = q.z;
      particle.projectedScale = q.scale;
      if (index % 2 === 0 || selected) {
        particle.trail.push({ x: q.x, y: q.y, z: q.z });
        const maxTrail = selected ? 34 : Math.round(10 + num(motion.trail_length, 0.5) * 18);
        while (particle.trail.length > maxTrail) particle.trail.shift();
      }
    });

    state.hoverParticle = state.particles.reduce((best, particle) => {
      const distance = Math.hypot(state.pointer.x - particle.screenX, state.pointer.y - particle.screenY);
      return distance < best.distance ? { particle, distance } : best;
    }, { particle: null, distance: 22 * ratio }).particle;
  }

  function ensureVisibleField(now) {
    if (!state.planetBodies.length || !state.particles.length) return;
    const anyVisible = state.particles.some(particle =>
      Number.isFinite(particle.screenX) &&
      Number.isFinite(particle.screenY) &&
      particle.screenX > -80 * ratio &&
      particle.screenX < width + 80 * ratio &&
      particle.screenY > -80 * ratio &&
      particle.screenY < height + 80 * ratio
    );
    if (anyVisible) return;
    state.planetBodies.forEach((body, index) => {
      body.angle = now * body.speed + index * 0.88;
      const point = planetPathPoint(body, body.angle);
      Object.assign(body, point);
      const q = project(body);
      body.screenX = q.x;
      body.screenY = q.y;
      body.depth = q.z;
      body.projectedScale = q.scale;
    });
    state.particles.forEach((particle, index) => {
      const body = weightedParticleAnchor(particle) || state.planetBodies[index % state.planetBodies.length];
      const angle = now * particle.localSpeed + particle.phase;
      const target = localSatellitePoint(particle, body, angle);
      particle.x = target.x;
      particle.y = target.y;
      particle.z = target.z;
      const q = project(particle);
      particle.screenX = q.x;
      particle.screenY = q.y;
      particle.depth = q.z;
      particle.projectedScale = q.scale;
    });
  }

  function drawMagneticFields(now) {
    context.save();
    context.lineWidth = Math.max(0.55, ratio * 0.55);
    context.setLineDash([Math.max(1, ratio * 1.2), Math.max(3, ratio * 3.2)]);
    state.planetBodies.forEach((body, index) => {
      const skin = skinFor(body.id);
      const localGroup = state.particles.filter(particle => particle.planetId === body.id && Number.isFinite(particle.screenX));
      const pulse = (Math.sin(now * 0.0012 + index) + 1) * 0.5;
      if (localGroup.length) {
        const center = localGroup.reduce((sum, particle) => {
          sum.x += particle.screenX;
          sum.y += particle.screenY;
          return sum;
        }, { x: 0, y: 0 });
        center.x /= localGroup.length;
        center.y /= localGroup.length;
        const spread = localGroup.reduce((max, particle) => Math.max(max, Math.hypot(particle.screenX - center.x, particle.screenY - center.y)), 0);
        for (let ring = 0; ring < 3; ring++) {
          context.globalAlpha = 0.13 - ring * 0.032;
          context.strokeStyle = ring ? "rgba(255,255,255,.5)" : rgba(skin.color, 0.42, 1);
          context.beginPath();
          context.ellipse(
            center.x,
            center.y,
            spread * (0.62 + ring * 0.24) + (22 + pulse * 6) * ratio,
            spread * (0.34 + ring * 0.16) + (16 + pulse * 4) * ratio,
            body.phase + now * 0.00018,
            0,
            Math.PI * 2
          );
          context.stroke();
        }
      }

      localGroup.forEach((particle, particleIndex) => {
        if (particleIndex % 3 !== 0 && particle.id !== state.selectedId) return;
        const radius = Math.max(9 * ratio, particle.size * particle.projectedScale * ratio * (1.55 + pulse * 0.18));
        context.globalAlpha = particle.id === state.selectedId ? 0.22 : 0.08;
        context.strokeStyle = particle.id === state.selectedId ? rgba(skin.color, 0.78, 1) : "rgba(255,255,255,.48)";
        for (let ring = 0; ring < 3; ring++) {
          context.beginPath();
          context.arc(particle.screenX, particle.screenY, radius * (1 + ring * 0.62), 0, Math.PI * 2);
          context.stroke();
        }
      });
    });
    context.restore();
  }

  function drawPlanetMarkers(now) {
    context.save();
    state.planetBodies.forEach(body => {
      const skin = skinFor(body.id);
      const planet = planetById(body.id);
      const q = {
        x: body.screenX,
        y: body.screenY,
        z: body.depth,
        scale: body.projectedScale || 1,
      };
      const radius = Math.max(11 * ratio, 18 * ratio * q.scale);
      context.globalAlpha = .84;
      context.fillStyle = skin.color;
      context.beginPath();
      context.arc(q.x, q.y, radius, 0, Math.PI * 2);
      context.fill();

      context.globalAlpha = 0.24;
      context.fillStyle = "rgba(0,0,0,.86)";
      context.beginPath();
      context.arc(q.x + radius * 0.22, q.y + radius * 0.18, radius * 0.78, 0, Math.PI * 2);
      context.fill();

      context.save();
      context.beginPath();
      context.arc(q.x, q.y, radius, 0, Math.PI * 2);
      context.clip();
      for (let i = 0; i < 18; i++) {
        const seed = body.phase * 77 + i * 13.9 + Math.floor(now / 140);
        const a = Math.sin(seed) * Math.PI * 2;
        const rr = radius * Math.sqrt(Math.abs(Math.cos(seed * 1.41)));
        context.globalAlpha = i % 4 === 0 ? 0.24 : 0.16;
        context.fillStyle = i % 4 === 0 ? "rgba(255,255,255,.82)" : "rgba(0,0,0,.88)";
        context.fillRect(q.x + Math.cos(a) * rr, q.y + Math.sin(a * 1.2) * rr, Math.max(1, ratio), Math.max(1, ratio));
      }
      context.restore();

      context.globalAlpha = .9;
      context.strokeStyle = "rgba(255,255,255,.68)";
      context.lineWidth = Math.max(0.55, ratio * 0.6);
      context.beginPath();
      context.arc(q.x, q.y, radius, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = .32;
      context.beginPath();
      context.arc(q.x, q.y, radius * 1.48, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = 1;
      context.font = `${Math.round(8 * ratio)}px IBM Plex Mono, Consolas, monospace`;
      context.fillStyle = "rgba(222,232,225,.82)";
      context.fillText(`${agentShortName(body.id)} / ${body.id.toUpperCase()}`, q.x + radius * 1.55, q.y - radius * .58);
    });
    context.globalAlpha = 1;
    context.restore();
  }

  function drawTrail(particle) {
    if (particle.trail.length < 2) return;
    const skin = skinFor(particle.planetId);
    context.save();
    particle.trail.forEach((point, index) => {
      const alpha = index / Math.max(1, particle.trail.length - 1);
      const unit = Math.max(1, ratio * (particle.id === state.selectedId ? 1.6 : 1));
      context.globalAlpha = (particle.id === state.selectedId ? 0.42 : 0.16) * alpha;
      context.fillStyle = index % 2 ? skin.color : "rgba(255,255,255,.74)";
      context.beginPath();
      context.arc(point.x, point.y, unit * 0.55, 0, Math.PI * 2);
      context.fill();
    });
    context.restore();
  }

  function drawBody(particle, now) {
    const skin = skinFor(particle.planetId);
    const selected = particle.id === state.selectedId;
    const hover = Math.hypot(state.pointer.x - particle.screenX, state.pointer.y - particle.screenY) < 16 * ratio;
    const radius = particle.size * particle.projectedScale * ratio * 0.92 * (selected ? 1.58 : hover ? 1.22 : 1);

    context.save();
    context.globalAlpha = Math.max(0.62, 0.88 + particle.depth * 0.08);
    context.fillStyle = skin.color;
    context.beginPath();
    context.arc(particle.screenX, particle.screenY, radius, 0, Math.PI * 2);
    context.fill();

    context.globalAlpha *= 0.22;
    context.fillStyle = "rgba(0,0,0,.92)";
    context.beginPath();
    context.arc(particle.screenX + radius * 0.26, particle.screenY + radius * 0.22, radius * 0.74, 0, Math.PI * 2);
    context.fill();

    context.save();
    context.beginPath();
    context.arc(particle.screenX, particle.screenY, radius, 0, Math.PI * 2);
    context.clip();
    const noiseCount = selected ? 22 : 12;
    for (let i = 0; i < noiseCount; i++) {
      const seed = particle.phase * 91.7 + i * 17.23 + Math.floor(now / 90);
      const a = Math.sin(seed) * Math.PI * 2;
      const rr = radius * Math.sqrt(Math.abs(Math.sin(seed * 1.37)));
      const px = particle.screenX + Math.cos(a) * rr;
      const py = particle.screenY + Math.sin(a * 1.31) * rr;
      const dot = Math.max(0.75, ratio * (i % 4 === 0 ? 1.25 : 0.75));
      context.globalAlpha = i % 3 === 0 ? 0.38 : 0.24;
      context.fillStyle = i % 3 === 0 ? "rgba(255,255,255,.9)" : "rgba(0,0,0,.95)";
      context.fillRect(px, py, dot, dot);
    }
    context.restore();

    context.globalAlpha = selected ? 0.95 : 0.78;
    context.strokeStyle = selected ? "rgba(255,255,255,.92)" : "rgba(255,255,255,.62)";
    context.lineWidth = Math.max(0.35, ratio * 0.4);
    context.beginPath();
    context.arc(particle.screenX, particle.screenY, radius, 0, Math.PI * 2);
    context.stroke();

    if (selected) {
      context.globalAlpha = 0.95;
      context.strokeStyle = skin.color;
      context.lineWidth = Math.max(1, ratio);
      context.setLineDash([Math.max(3, ratio * 3), Math.max(3, ratio * 4)]);
      for (let ring = 0; ring < 3; ring++) {
        context.beginPath();
        context.ellipse(
          particle.screenX,
          particle.screenY,
          radius * (1.85 + ring * 0.38),
          radius * (0.58 + ring * 0.16),
          now * 0.0012 + ring * 0.72,
          0,
          Math.PI * 2
        );
        context.stroke();
      }
      context.setLineDash([]);
      context.font = `${Math.round(9 * ratio)}px IBM Plex Mono, Consolas, monospace`;
      context.fillStyle = "#dce4df";
      context.fillText(particle.id, particle.screenX + radius * 1.8, particle.screenY - radius * 1.2);
    }
    context.restore();
  }

  function drawHoverLabel() {
    const particle = state.hoverParticle;
    if (!particle) return;
    const skin = skinFor(particle.planetId);
    const lines = [
      particle.id,
      `x ${particle.x.toFixed(3)} / y ${particle.y.toFixed(3)} / z ${particle.z.toFixed(3)}`,
    ];
    context.save();
    context.font = `${Math.round(9 * ratio)}px IBM Plex Mono, Consolas, monospace`;
    const textWidth = Math.max(...lines.map(line => context.measureText(line).width));
    const pad = 8 * ratio;
    const boxWidth = textWidth + pad * 2;
    const boxHeight = 38 * ratio;
    const x = Math.min(width - boxWidth - 10 * ratio, particle.screenX + 16 * ratio);
    const y = Math.max(10 * ratio, particle.screenY - boxHeight - 14 * ratio);
    context.fillStyle = "rgba(2,4,3,.86)";
    context.strokeStyle = skin.color;
    context.lineWidth = Math.max(1, ratio);
    context.fillRect(x, y, boxWidth, boxHeight);
    context.strokeRect(x, y, boxWidth, boxHeight);
    context.fillStyle = "#e8ffd1";
    context.fillText(lines[0], x + pad, y + 15 * ratio);
    context.fillStyle = "rgba(218,231,221,.78)";
    context.fillText(lines[1], x + pad, y + 30 * ratio);
    context.beginPath();
    context.moveTo(particle.screenX, particle.screenY);
    context.lineTo(x, y + boxHeight);
    context.stroke();
    context.restore();
  }

  function drawReadouts(now) {
    context.save();
    context.font = `${Math.round(8 * ratio)}px IBM Plex Mono, Consolas, monospace`;
    context.fillStyle = "rgba(201,228,112,.72)";
    const p = selectedParticipant();
    const planetBody = state.planetBodies.find(body => body.id === p?.winner);
    const lines = [
      `x:${Math.round((state.pointer.x / ratio) || 0)} y:${Math.round((state.pointer.y / ratio) || 0)}`,
      `planet:${p?.winner || "--"} period:${num(planetBody?.period, 0).toFixed(2)}d`,
      `xyz:${num(planetBody?.x, 0).toFixed(2)} ${num(planetBody?.y, 0).toFixed(2)} ${num(planetBody?.z, 0).toFixed(2)}`,
    ];
    lines.forEach((line, index) => context.fillText(line, 18 * ratio, (height - 58 * ratio) + index * 14 * ratio));
    if (Math.floor(now / 170) % 7 === 0) {
      context.fillStyle = "rgba(255,255,255,.75)";
      context.fillRect(width * 0.22, height * 0.18, width * 0.09, ratio);
      context.fillRect(width * 0.69, height * 0.72, width * 0.06, ratio);
    }
    context.restore();
  }

  function drawGlitchCuts(now) {
    context.save();
    const active = Math.floor(now / 115) % 8 < 2;
    if (active) {
      for (let i = 0; i < 5; i++) {
        const y = ((Math.sin(now * 0.0017 + i * 4.2) + 1) * 0.5 * height) | 0;
        const h = Math.max(2 * ratio, (4 + i * 2) * ratio);
        const dx = (i % 2 ? -18 : 22) * ratio;
        context.globalAlpha = 0.18;
        context.drawImage(canvas, 0, y, width, h, dx, y + (i - 2) * ratio, width, h);
      }
    }
    context.globalAlpha = 0.38;
    context.fillStyle = "rgba(200,243,107,.16)";
    for (let i = 0; i < 9; i++) {
      const y = (height * ((i * 0.137 + now * 0.00007) % 1)) | 0;
      context.fillRect(0, y, width, Math.max(1, ratio * 0.7));
    }
    context.globalAlpha = 1;
    context.restore();
  }

  function frame(now) {
    const dt = Math.min(34, now - lastTime);
    lastTime = now;
    context.clearRect(0, 0, width, height);
    try {
      updateParticles(dt, now);
      ensureVisibleField(now);
      drawSphereGuides(now);
      state.particles.forEach(drawTrail);
      drawMagneticFields(now);
      drawPlanetMarkers(now);
      [...state.particles].sort((a, b) => a.depth - b.depth).forEach(particle => drawBody(particle, now));
      drawHoverLabel();
      drawGlitchCuts(now);
      drawReadouts(now);
    } catch (error) {
      context.save();
      context.fillStyle = "rgba(200,243,107,.85)";
      context.font = `${Math.round(11 * ratio)}px IBM Plex Mono, Consolas, monospace`;
      context.fillText(`FIELD ERROR / ${String(error.message || error).slice(0, 90)}`, 20 * ratio, 30 * ratio);
      context.restore();
    }
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

loadPayload().catch(error => {
  $("#systemStatus").textContent = "ARCHIVE OFFLINE";
  $("#systemStatus").style.color = "#ee785c";
  $("#participantRail").innerHTML = `<div class="error-state">M6 PAYLOAD ERROR<br>${esc(error.message)}</div>`;
});
