const ADC = {
  bits: 16,
  vref: 5,
  samplesPerPeriod: 96
};

const PROFILES = {
  "400": {
    model: "400",
    subtitle: "Single 2mm UV/Visible/IR detector with external high-impedance readout.",
    detector: "Single element, no integral electronics",
    family: "Lithium tantalate, TO-5",
    defaultFrequencyHz: 10,
    sourceBand: "0.1 to 1,000 um",
    thermalBreakpointHz: 0.25,
    responsivityKind: "current",
    currentResponsivityAperW: 0.75e-6,
    transimpedanceOhm: 5e10,
    offsetMinV: 2.25,
    offsetMaxV: 2.75,
    offsetNominalV: 2.5,
    amplitudeLowFactor: 0.55,
    amplitudeHighFactor: 1.45,
    noiseRelativeFloor: 0.03,
    noisyFaultMultiplier: 10,
    noiseMaxV: 0.002,
    phaseToleranceDeg: 55,
    minPeriods: 3,
    maxPeriods: 50,
    settlePeriods: 19,
    notes: "Datasheet gives 0.75 uA/W current responsivity without filter from 1 Hz to 1 kHz; voltage threshold depends on fixture gain."
  },
  "405": {
    model: "405",
    subtitle: "High gain thermally compensated POD pyroelectric IR detector.",
    detector: "POD dual element with JFET high gain electronics",
    family: "8 to 14 um profile, Rs = 100 kOhm",
    defaultFrequencyHz: 1,
    sourceBand: "8 to 14 um",
    thermalBreakpointHz: 0.2,
    responsivityKind: "voltage",
    voltageResponsivityVperW: 9690,
    typicalNoiseV: 13.9e-6,
    noiseBandwidthHz: 1,
    offsetMinV: 0.8,
    offsetMaxV: 3,
    offsetNominalV: 1.85,
    currentMinUa: 8,
    currentMaxUa: 30,
    amplitudeLowFactor: 0.6,
    amplitudeHighFactor: 1.4,
    noiseRelativeFloor: 0,
    noisyFaultMultiplier: 18,
    noiseMaxV: 0.00012,
    phaseToleranceDeg: 45,
    minPeriods: 3,
    maxPeriods: 50,
    settlePeriods: 2,
    notes: "Datasheet values are specified at 1 Hz, 1 Hz bandwidth, V+ = 5 VDC, Rs = 100 kOhm, with -3 filter unless otherwise stated."
  }
};

const state = {
  sensors: [],
  selectedId: null,
  trayRows: 5,
  trayCols: 5,
  profileHidden: false,
  engineeringHidden: false,
  running: false,
  runComplete: false
};

const els = {
  runState: document.getElementById("runState"),
  controls: document.getElementById("controls"),
  rows: document.getElementById("rowsInput"),
  cols: document.getElementById("colsInput"),
  freq: document.getElementById("freqInput"),
  power: document.getElementById("powerInput"),
  minPeriods: document.getElementById("minPeriodsInput"),
  maxPeriods: document.getElementById("maxPeriodsInput"),
  settlePeriods: document.getElementById("settlePeriodsInput"),
  buildTray: document.getElementById("buildTrayButton"),
  start: document.getElementById("startButton"),
  reset: document.getElementById("resetButton"),
  export: document.getElementById("exportButton"),
  toggleProfile: document.getElementById("toggleProfileButton"),
  toggleEngineering: document.getElementById("toggleEngineeringButton"),
  profileSection: document.querySelector(".profile-band"),
  engineeringSection: document.querySelector(".engineering-band"),
  profileSubtitle: document.getElementById("profileSubtitle"),
  profileGrid: document.getElementById("profileGrid"),
  traySummary: document.getElementById("traySummary"),
  totalCount: document.getElementById("totalCount"),
  passCount: document.getElementById("passCount"),
  failCount: document.getElementById("failCount"),
  retestCount: document.getElementById("retestCount"),
  sensorGrid: document.getElementById("sensorGrid"),
  selectedLabel: document.getElementById("selectedLabel"),
  removalList: document.getElementById("removalList"),
  canvas: document.getElementById("waveformCanvas"),
  detailTitle: document.getElementById("detailTitle"),
  metricList: document.getElementById("metricList"),
  reasonText: document.getElementById("reasonText")
};

function activeProfile() {
  const data = new FormData(els.controls);
  return PROFILES[data.get("model") || "400"];
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, places = 2) {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function normalSample(mean = 0, sigma = 1) {
  const u1 = Math.max(Number.MIN_VALUE, Math.random());
  const u2 = Math.random();
  return mean + sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function thermalTau(profile) {
  return 1 / (2 * Math.PI * profile.thermalBreakpointHz);
}

function expectedAmplitude(profile, incidentPowerUw) {
  const watts = incidentPowerUw * 1e-6;
  if (profile.responsivityKind === "voltage") {
    return profile.voltageResponsivityVperW * watts;
  }
  return profile.currentResponsivityAperW * watts * profile.transimpedanceOhm;
}

function recommendedSettlePeriods(profile, frequencyHz) {
  return clamp(Math.ceil(3 * thermalTau(profile) * frequencyHz), 1, 25);
}

function setRunState(next) {
  els.runState.dataset.state = next;
  els.runState.querySelector("strong").textContent = next;
}

function updatePanelLayout() {
  document.body.classList.toggle("profile-hidden", state.profileHidden);
  document.body.classList.toggle("engineering-hidden", state.engineeringHidden);

  els.profileSection.hidden = state.profileHidden;
  els.engineeringSection.hidden = state.engineeringHidden;

  els.toggleProfile.textContent = state.profileHidden ? "Show profile" : "Hide profile";
  els.toggleProfile.setAttribute("aria-pressed", String(state.profileHidden));
  els.toggleEngineering.textContent = state.engineeringHidden ? "Show details" : "Hide details";
  els.toggleEngineering.setAttribute("aria-pressed", String(state.engineeringHidden));

  window.requestAnimationFrame(redrawCurrentWaveform);
}

function redrawCurrentWaveform() {
  if (state.engineeringHidden) return;
  const sensor = state.sensors.find(item => item.id === state.selectedId);
  if (sensor?.samples.length) drawWaveform(sensor);
  else drawEmptyWaveform();
}

function makeSensor(id, row, col) {
  const roll = Math.random();
  let fault = "none";
  if (roll < 0.1) fault = "weak";
  else if (roll < 0.18) fault = "noisy";
  else if (roll < 0.24) fault = "offset";
  else if (roll < 0.3) fault = "slow";
  else if (roll < 0.34) fault = "phase";

  return {
    id,
    row,
    col,
    status: "READY",
    fault,
    result: null,
    samples: [],
    fit: []
  };
}

function getTrayDimensions() {
  let requestedRows = clamp(parseInt(els.rows.value, 10) || 1, 1, 10);
  let requestedCols = clamp(parseInt(els.cols.value, 10) || 1, 1, 10);

  if (requestedRows * requestedCols <= 50) {
    return { rows: requestedRows, cols: requestedCols };
  }

  if (requestedCols >= requestedRows) {
    requestedRows = Math.max(1, Math.floor(50 / requestedCols));
  } else {
    requestedCols = Math.max(1, Math.floor(50 / requestedRows));
  }

  return { rows: requestedRows, cols: requestedCols };
}

function buildTray() {
  if (state.running) return;

  const { rows, cols } = getTrayDimensions();

  els.rows.value = rows;
  els.cols.value = cols;
  state.trayRows = rows;
  state.trayCols = cols;

  state.sensors = [];
  let id = 1;
  for (let r = 1; r <= rows; r += 1) {
    for (let c = 1; c <= cols; c += 1) {
      state.sensors.push(makeSensor(id, r, c));
      id += 1;
    }
  }
  state.selectedId = state.sensors[0]?.id || null;
  state.runComplete = false;
  setRunState("READY");
  els.export.disabled = true;
  renderAll();
  drawEmptyWaveform();
}

function renderProfile() {
  const profile = activeProfile();
  const power = Number(els.power.value) || 1;
  const frequency = Number(els.freq.value) || profile.defaultFrequencyHz;
  const amplitude = expectedAmplitude(profile, power);
  const tau = thermalTau(profile);
  const minAmp = amplitude * profile.amplitudeLowFactor;
  const maxAmp = amplitude * profile.amplitudeHighFactor;

  els.profileSubtitle.textContent = profile.subtitle;
  els.profileGrid.innerHTML = "";

  const rows = [
    ["Detector", profile.detector],
    ["Source band", profile.sourceBand],
    ["Thermal breakpoint", `${profile.thermalBreakpointHz} Hz`],
    ["Thermal tau", `${round(tau, 3)} s`],
    ["Expected amplitude", `${round(amplitude * 1000, 3)} mV`],
    ["Pass amplitude", `${round(minAmp * 1000, 2)} to ${round(maxAmp * 1000, 2)} mV`],
    ["Offset range", `${profile.offsetMinV} to ${profile.offsetMaxV} V`],
    ["Noise limit", `${round(profile.noiseMaxV * 1000, 3)} mVrms`],
    ["Phase tolerance", `+/- ${profile.phaseToleranceDeg} deg`],
    ["Suggested settle", `${recommendedSettlePeriods(profile, frequency)} periods`],
    ["ADC", `${ADC.bits}-bit, 0 to ${ADC.vref} V`],
    ["Profile note", profile.notes]
  ];

  for (const [term, value] of rows) {
    const item = document.createElement("div");
    item.innerHTML = `<dt>${term}</dt><dd>${value}</dd>`;
    els.profileGrid.appendChild(item);
  }
}

function renderTray() {
  const cols = state.trayCols || parseInt(els.cols.value, 10) || 1;
  const rows = state.trayRows || parseInt(els.rows.value, 10) || 1;
  els.sensorGrid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  els.sensorGrid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  els.sensorGrid.innerHTML = "";

  for (const sensor of state.sensors) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sensor-cell";
    button.dataset.status = sensor.status;
    button.textContent = sensor.id;
    button.title = `Sensor ${sensor.id}, row ${sensor.row}, column ${sensor.col}`;
    if (sensor.id === state.selectedId) button.classList.add("is-selected");
    button.addEventListener("click", () => selectSensor(sensor.id));
    els.sensorGrid.appendChild(button);
  }
}

function renderSummary() {
  const pass = state.sensors.filter(sensor => sensor.status === "PASS").length;
  const fail = state.sensors.filter(sensor => sensor.status === "FAIL").length;
  const retest = state.sensors.filter(sensor => sensor.status === "RETEST").length;
  const total = state.sensors.length;
  els.totalCount.textContent = total;
  els.passCount.textContent = pass;
  els.failCount.textContent = fail;
  els.retestCount.textContent = retest;
  els.traySummary.textContent = `${total} sensor${total === 1 ? "" : "s"} loaded.`;
  els.export.disabled = fail === 0;

  if (state.runComplete) {
    setRunState(fail === 0 && retest === 0 ? "PASS" : "FAIL");
  }
}

function renderRemovalList() {
  const failures = state.sensors.filter(sensor => sensor.status === "FAIL");
  els.removalList.innerHTML = "";

  if (failures.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No failed sensors.";
    els.removalList.appendChild(empty);
    return;
  }

  for (const sensor of failures) {
    const li = document.createElement("li");
    li.className = "removal-item";
    li.innerHTML = `<span class="removal-index">${sensor.id}</span><span><strong>Remove sensor ${sensor.id}</strong><small>Position R${sensor.row} C${sensor.col}</small><span>${sensor.result.primaryReason}</span></span>`;
    els.removalList.appendChild(li);
  }
}

function renderDetails() {
  const sensor = state.sensors.find(item => item.id === state.selectedId);
  if (!sensor) {
    els.detailTitle.textContent = "No sensor selected";
    els.metricList.innerHTML = "";
    els.reasonText.textContent = "Run a test, then select a tray position.";
    return;
  }

  els.selectedLabel.textContent = `Selected sensor ${sensor.id}`;
  els.detailTitle.textContent = `Sensor ${sensor.id} - ${sensor.status}`;
  els.metricList.innerHTML = "";

  if (!sensor.result) {
    const rows = [
      ["Sensor", sensor.id],
      ["Position", `R${sensor.row} C${sensor.col}`],
      ["Status", sensor.status],
      ["Fault twin", sensor.fault === "none" ? "nominal" : sensor.fault]
    ];
    for (const [term, value] of rows) addMetric(term, value);
    els.reasonText.textContent = "This digital twin has not been measured yet.";
    return;
  }

  const result = sensor.result;
  const rows = [
    ["Sensor", sensor.id],
    ["Position", `R${sensor.row} C${sensor.col}`],
    ["Periods used", result.periods],
    ["Amplitude", `${round(result.amplitudeV * 1000, 3)} mV`],
    ["Expected", `${round(result.expectedAmplitudeV * 1000, 3)} mV`],
    ["Offset", `${round(result.offsetV, 4)} V`],
    ["Noise", `${round(result.noiseRmsV * 1000, 4)} mVrms`],
    ["SNR", `${round(result.snrDb, 1)} dB`],
    ["Phase", `${round(result.phaseDeg, 1)} deg`],
    ["Thermal tau", `${round(result.tauSec, 3)} s`],
    ["Decision", result.status]
  ];
  for (const [term, value] of rows) addMetric(term, value);
  els.reasonText.textContent = result.reason;
  drawWaveform(sensor);
}

function addMetric(term, value) {
  const item = document.createElement("div");
  item.innerHTML = `<dt>${term}</dt><dd>${value}</dd>`;
  els.metricList.appendChild(item);
}

function renderAll() {
  renderProfile();
  renderTray();
  renderSummary();
  renderRemovalList();
  renderDetails();
}

function selectSensor(id) {
  state.selectedId = id;
  renderTray();
  renderDetails();
}

function simulateSensor(sensor, profile, settings, periods) {
  const expected = expectedAmplitude(profile, settings.incidentPowerUw);
  const tau = thermalTau(profile);
  const elapsed = periods / settings.frequencyHz;
  const settle = 1 - Math.exp(-elapsed / tau);
  const omega = 2 * Math.PI * settings.frequencyHz;
  const sampleCount = Math.max(48, Math.round(periods * ADC.samplesPerPeriod));
  const dt = 1 / (settings.frequencyHz * ADC.samplesPerPeriod);
  const phaseBase = sensor.fault === "phase" ? 75 : normalSample(0, 10);

  let amplitudeScale = normalSample(1, 0.1);
  if (sensor.fault === "weak") amplitudeScale = normalSample(0.42, 0.08);
  if (sensor.fault === "slow") amplitudeScale *= 1 - Math.exp(-elapsed / (tau * 3.5));
  else amplitudeScale *= settle;

  let noiseV = profile.typicalNoiseV ?? expected * profile.noiseRelativeFloor;
  if (profile.noiseRelativeFloor > 0) {
    noiseV = Math.max(noiseV, expected * profile.noiseRelativeFloor);
  }
  if (sensor.fault === "noisy") noiseV *= profile.noisyFaultMultiplier;

  let offset = profile.offsetNominalV + normalSample(0, (profile.offsetMaxV - profile.offsetMinV) / 12);
  if (sensor.fault === "offset") {
    offset = Math.random() > 0.5 ? profile.offsetMaxV + 0.28 : profile.offsetMinV - 0.28;
  }

  const samples = [];
  for (let i = 0; i < sampleCount; i += 1) {
    const t = i * dt;
    const drift = sensor.fault === "slow" ? 0.0015 * Math.sin((omega * t) / periods) : 0;
    const analog = offset + expected * amplitudeScale * Math.sin(omega * t + phaseBase * Math.PI / 180) + drift + normalSample(0, noiseV);
    const code = clamp(Math.round((clamp(analog, 0, ADC.vref) / ADC.vref) * (2 ** ADC.bits - 1)), 0, 2 ** ADC.bits - 1);
    const quantized = (code / (2 ** ADC.bits - 1)) * ADC.vref;
    samples.push({ t, y: quantized, code });
  }

  const fit = leastSquaresSine(samples, omega);
  const fitted = samples.map(sample => ({
    t: sample.t,
    y: fit.a * Math.sin(omega * sample.t) + fit.b * Math.cos(omega * sample.t) + fit.c
  }));
  const residuals = samples.map((sample, index) => sample.y - fitted[index].y);
  const noiseRms = Math.sqrt(residuals.reduce((sum, value) => sum + value ** 2, 0) / Math.max(1, residuals.length - 3));
  const amplitude = Math.sqrt(fit.a ** 2 + fit.b ** 2);
  const phaseDeg = Math.atan2(fit.b, fit.a) * 180 / Math.PI;
  const snrDb = 20 * Math.log10(Math.max(amplitude / Math.SQRT2, Number.MIN_VALUE) / Math.max(noiseRms, Number.MIN_VALUE));

  return {
    samples,
    fit: fitted,
    metrics: {
      amplitudeV: amplitude,
      expectedAmplitudeV: expected,
      offsetV: fit.c,
      noiseRmsV: noiseRms,
      phaseDeg,
      snrDb,
      tauSec: tau,
      periods
    }
  };
}

function leastSquaresSine(samples, omega) {
  const normal = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0]
  ];

  for (const sample of samples) {
    const row = [Math.sin(omega * sample.t), Math.cos(omega * sample.t), 1];
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        normal[r][c] += row[r] * row[c];
      }
      normal[r][3] += row[r] * sample.y;
    }
  }

  const solved = solve3x3(normal);
  return { a: solved[0], b: solved[1], c: solved[2] };
}

function solve3x3(matrix) {
  const m = matrix.map(row => row.slice());
  for (let pivot = 0; pivot < 3; pivot += 1) {
    let best = pivot;
    for (let row = pivot + 1; row < 3; row += 1) {
      if (Math.abs(m[row][pivot]) > Math.abs(m[best][pivot])) best = row;
    }
    if (best !== pivot) [m[pivot], m[best]] = [m[best], m[pivot]];

    const divisor = m[pivot][pivot] || Number.MIN_VALUE;
    for (let col = pivot; col < 4; col += 1) m[pivot][col] /= divisor;

    for (let row = 0; row < 3; row += 1) {
      if (row === pivot) continue;
      const factor = m[row][pivot];
      for (let col = pivot; col < 4; col += 1) {
        m[row][col] -= factor * m[pivot][col];
      }
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

function classify(metrics, profile, settings, periods, maxPeriods) {
  const minAmplitude = metrics.expectedAmplitudeV * profile.amplitudeLowFactor;
  const maxAmplitude = metrics.expectedAmplitudeV * profile.amplitudeHighFactor;
  const reasons = [];

  if (metrics.offsetV < profile.offsetMinV || metrics.offsetV > profile.offsetMaxV) {
    reasons.push(`offset ${round(metrics.offsetV, 3)} V outside ${profile.offsetMinV}-${profile.offsetMaxV} V`);
  }
  if (metrics.amplitudeV < minAmplitude) {
    reasons.push(`amplitude ${round(metrics.amplitudeV * 1000, 2)} mV below ${round(minAmplitude * 1000, 2)} mV`);
  }
  if (metrics.amplitudeV > maxAmplitude) {
    reasons.push(`amplitude ${round(metrics.amplitudeV * 1000, 2)} mV above ${round(maxAmplitude * 1000, 2)} mV`);
  }
  if (metrics.noiseRmsV > profile.noiseMaxV) {
    reasons.push(`noise ${round(metrics.noiseRmsV * 1000, 3)} mVrms above ${round(profile.noiseMaxV * 1000, 3)} mVrms`);
  }
  if (Math.abs(metrics.phaseDeg) > profile.phaseToleranceDeg) {
    reasons.push(`phase ${round(metrics.phaseDeg, 1)} deg outside +/- ${profile.phaseToleranceDeg} deg`);
  }

  const closeToLimit = metrics.amplitudeV < minAmplitude * 1.08 || metrics.noiseRmsV > profile.noiseMaxV * 0.82;
  if (reasons.length === 0 && (periods >= settings.minPeriods) && !closeToLimit) {
    return {
      ready: true,
      status: "PASS",
      primaryReason: "passes amplitude, offset, phase, and noise limits",
      reason: `Passed after ${periods} periods. The sine fit stabilized without using the full ${maxPeriods}-period window.`
    };
  }

  if (periods >= maxPeriods) {
    if (reasons.length === 0) {
      return {
        ready: true,
        status: "RETEST",
        primaryReason: "borderline after maximum periods",
        reason: `Borderline after ${periods} periods. Values are inside limits, but close enough to a limit that a second fixture run would be sensible.`
      };
    }
    return {
      ready: true,
      status: "FAIL",
      primaryReason: reasons[0],
      reason: `Failed after ${periods} periods: ${reasons.join("; ")}.`
    };
  }

  return {
    ready: false,
    status: "TESTING",
    primaryReason: "waiting for a stable fit",
    reason: `Needs more periods. Current evidence: ${reasons[0] || "near a decision boundary"}.`
  };
}

async function runTests() {
  if (state.running || state.sensors.length === 0) return;

  const dimensions = getTrayDimensions();
  if (dimensions.rows !== state.trayRows || dimensions.cols !== state.trayCols) {
    buildTray();
  }

  state.running = true;
  state.runComplete = false;
  setRunState("TESTING");
  els.start.disabled = true;
  els.buildTray.disabled = true;
  els.reset.disabled = true;
  els.export.disabled = true;

  const profile = activeProfile();
  const settings = {
    frequencyHz: Number(els.freq.value) || profile.defaultFrequencyHz,
    incidentPowerUw: Number(els.power.value) || 1,
    minPeriods: clamp(parseInt(els.minPeriods.value, 10) || profile.minPeriods, 3, 50),
    maxPeriods: clamp(parseInt(els.maxPeriods.value, 10) || profile.maxPeriods, 3, 50),
    settlePeriods: clamp(parseInt(els.settlePeriods.value, 10) || profile.settlePeriods, 0, 25)
  };
  if (settings.maxPeriods < settings.minPeriods) settings.maxPeriods = settings.minPeriods;
  els.maxPeriods.value = settings.maxPeriods;

  for (const sensor of state.sensors) {
    sensor.status = "TESTING";
    sensor.result = null;
    renderTray();
    renderSummary();
    if (state.selectedId === sensor.id) renderDetails();
    await wait(55);

    let finalMeasurement = null;
    let decision = null;
    for (let periods = Math.max(settings.minPeriods, settings.settlePeriods); periods <= settings.maxPeriods; periods += 1) {
      finalMeasurement = simulateSensor(sensor, profile, settings, periods);
      decision = classify(finalMeasurement.metrics, profile, settings, periods, settings.maxPeriods);
      if (decision.ready) break;
    }

    sensor.samples = finalMeasurement.samples;
    sensor.fit = finalMeasurement.fit;
    sensor.result = {
      ...finalMeasurement.metrics,
      status: decision.status,
      primaryReason: decision.primaryReason,
      reason: decision.reason,
      model: profile.model
    };
    sensor.status = decision.status;
    if (state.selectedId === sensor.id) renderDetails();
    renderTray();
    renderSummary();
    renderRemovalList();
    await wait(35);
  }

  state.running = false;
  state.runComplete = true;
  els.start.disabled = false;
  els.buildTray.disabled = false;
  els.reset.disabled = false;
  renderSummary();
  renderRemovalList();
}

function wait(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function drawEmptyWaveform() {
  const ctx = els.canvas.getContext("2d");
  const rect = els.canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  els.canvas.width = Math.max(600, Math.floor(rect.width * scale));
  els.canvas.height = Math.max(300, Math.floor(rect.height * scale));
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const width = els.canvas.width / scale;
  const height = els.canvas.height / scale;
  ctx.clearRect(0, 0, width, height);
  drawGrid(ctx, width, height);
  ctx.fillStyle = "#5c6979";
  ctx.font = "700 16px system-ui";
  ctx.fillText("Waveform appears after a sensor is tested.", 24, 42);
}

function drawWaveform(sensor) {
  if (!sensor.samples.length) {
    drawEmptyWaveform();
    return;
  }

  const ctx = els.canvas.getContext("2d");
  const rect = els.canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  els.canvas.width = Math.max(600, Math.floor(rect.width * scale));
  els.canvas.height = Math.max(300, Math.floor(rect.height * scale));
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const width = els.canvas.width / scale;
  const height = els.canvas.height / scale;
  const padding = { top: 24, right: 22, bottom: 42, left: 58 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  ctx.clearRect(0, 0, width, height);
  drawGrid(ctx, width, height, padding);

  const allY = sensor.samples.map(point => point.y).concat(sensor.fit.map(point => point.y));
  const minY = Math.min(...allY);
  const maxY = Math.max(...allY);
  const yPad = Math.max((maxY - minY) * 0.25, 0.002);
  const y0 = minY - yPad;
  const y1 = maxY + yPad;
  const t0 = sensor.samples[0].t;
  const t1 = sensor.samples[sensor.samples.length - 1].t;

  const x = t => padding.left + ((t - t0) / (t1 - t0 || 1)) * plotW;
  const y = v => padding.top + (1 - ((v - y0) / (y1 - y0 || 1))) * plotH;

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#244a9f";
  ctx.beginPath();
  sensor.samples.forEach((point, index) => {
    const px = x(point.t);
    const py = y(point.y);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#ec1c3d";
  ctx.beginPath();
  sensor.fit.forEach((point, index) => {
    const px = x(point.t);
    const py = y(point.y);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  ctx.fillStyle = "#172132";
  ctx.font = "700 14px system-ui";
  ctx.fillText("ADC samples", padding.left, 18);
  ctx.fillStyle = "#244a9f";
  ctx.fillRect(padding.left + 98, 9, 20, 3);
  ctx.fillStyle = "#172132";
  ctx.fillText("Least-squares fit", padding.left + 134, 18);
  ctx.fillStyle = "#ec1c3d";
  ctx.fillRect(padding.left + 268, 9, 20, 3);

  ctx.fillStyle = "#5c6979";
  ctx.font = "700 12px system-ui";
  ctx.fillText(`${round(y1, 4)} V`, 10, padding.top + 6);
  ctx.fillText(`${round(y0, 4)} V`, 10, padding.top + plotH);
  ctx.fillText(`${round(t1 - t0, 2)} s`, padding.left + plotW - 36, height - 14);
}

function drawGrid(ctx, width, height, padding = { top: 24, right: 22, bottom: 42, left: 58 }) {
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#d9e1eb";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 6; i += 1) {
    const x = padding.left + (plotW * i) / 6;
    ctx.beginPath();
    ctx.moveTo(x, padding.top);
    ctx.lineTo(x, padding.top + plotH);
    ctx.stroke();
  }
  for (let i = 0; i <= 4; i += 1) {
    const y = padding.top + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(padding.left + plotW, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "#aeb9c8";
  ctx.strokeRect(padding.left, padding.top, plotW, plotH);
}

function exportFailures() {
  const failures = state.sensors.filter(sensor => sensor.status === "FAIL");
  if (failures.length === 0) return;

  const header = [
    "sensor_id",
    "row",
    "column",
    "model",
    "reason",
    "periods",
    "amplitude_mV",
    "expected_mV",
    "offset_V",
    "noise_mVrms",
    "phase_deg"
  ];
  const rows = failures.map(sensor => {
    const result = sensor.result;
    return [
      sensor.id,
      sensor.row,
      sensor.col,
      result.model,
      result.primaryReason,
      result.periods,
      round(result.amplitudeV * 1000, 4),
      round(result.expectedAmplitudeV * 1000, 4),
      round(result.offsetV, 5),
      round(result.noiseRmsV * 1000, 5),
      round(result.phaseDeg, 3)
    ];
  });
  const csv = [header, ...rows]
    .map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(","))
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `eltec-model-${activeProfile().model}-failures.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function applyProfileDefaults() {
  const profile = activeProfile();
  els.freq.value = profile.defaultFrequencyHz;
  els.minPeriods.value = profile.minPeriods;
  els.maxPeriods.value = profile.maxPeriods;
  els.settlePeriods.value = profile.settlePeriods;
  renderProfile();
}

els.buildTray.addEventListener("click", buildTray);
els.start.addEventListener("click", runTests);
els.reset.addEventListener("click", buildTray);
els.export.addEventListener("click", exportFailures);
els.power.addEventListener("input", renderProfile);
els.freq.addEventListener("input", renderProfile);
els.rows.addEventListener("change", () => {
  els.rows.value = clamp(parseInt(els.rows.value, 10) || 1, 1, 10);
});
els.cols.addEventListener("change", () => {
  els.cols.value = clamp(parseInt(els.cols.value, 10) || 1, 1, 10);
});
els.minPeriods.addEventListener("change", () => {
  els.minPeriods.value = clamp(parseInt(els.minPeriods.value, 10) || 3, 3, 50);
  if (parseInt(els.maxPeriods.value, 10) < parseInt(els.minPeriods.value, 10)) {
    els.maxPeriods.value = els.minPeriods.value;
  }
});
els.maxPeriods.addEventListener("change", () => {
  els.maxPeriods.value = clamp(parseInt(els.maxPeriods.value, 10) || 50, 3, 50);
});

for (const input of els.controls.querySelectorAll('input[name="model"]')) {
  input.addEventListener("change", () => {
    applyProfileDefaults();
    buildTray();
  });
}

window.addEventListener("resize", () => {
  redrawCurrentWaveform();
});

els.toggleProfile.addEventListener("click", () => {
  state.profileHidden = !state.profileHidden;
  updatePanelLayout();
});

els.toggleEngineering.addEventListener("click", () => {
  state.engineeringHidden = !state.engineeringHidden;
  updatePanelLayout();
});

updatePanelLayout();
applyProfileDefaults();
buildTray();
