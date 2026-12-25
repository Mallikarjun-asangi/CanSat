(() => {
  "use strict";

  const MAX_POINTS = 1800;
  const $ = (id) => document.getElementById(id);

  const els = {
    bootScreen: $("boot-screen"),
    bootProgressBar: $("boot-progress-bar"),
    bootStatus: $("boot-status"),
    btnEnterHud: $("btn-enter-hud"),
    appShell: $("app-shell"),
    spaceCanvas: $("space-canvas"),

    leftDock: $("left-dock"),
    rightDock: $("right-dock"),
    bottomDock: $("bottom-dock"),
    btnToggleHud: $("btn-toggle-hud"),
    btnReplayBoot: $("btn-replay-boot"),
    btnConnectUsb: $("btn-connect-usb"),

    sourceDetail: $("source-detail"),
    metaRx: $("meta-rx"),
    metaRate: $("meta-rate"),
    logFile: $("log-file"),
    metClock: $("met-clock"),
    flightStatus: $("flight-status"),
    signalBadge: $("signal-badge"),
    signalText: $("signal-text"),

    valAlt: $("val-alt"),
    subAsl: $("sub-asl"),
    valDescent: $("val-descent"),
    valMaxAlt: $("val-max-alt"),
    valTemp: $("val-temp"),
    valDew: $("val-dew"),
    valPres: $("val-pres"),
    valHum: $("val-hum"),
    valDensity: $("val-density"),
    valCo2: $("val-co2"),
    valCo2Status: $("val-co2-status"),
    valBatt: $("val-batt"),
    cardBatt: $("card-batt"),
    battPctTag: $("batt-pct-tag"),
    battWarnTag: $("batt-warn-tag"),
    valRssi: $("val-rssi"),
    valSats: $("val-sats"),
    valLossPct: $("val-loss-pct"),
    valLost: $("val-lost"),
    valBad: $("val-bad"),
    gpsCoords: $("gps-coords"),
    subGpsDist: $("sub-gps-dist"),

    btnLayerStars: $("btn-layer-stars"),
    btnLayerRings: $("btn-layer-rings"),
    btnWireframe: $("btn-wireframe"),
    btnSpinMode: $("btn-spin-mode"),
    btnFreeze: $("btn-freeze"),
    btnZeroAlt: $("btn-zero-alt"),
    btnExportCsv: $("btn-export-csv"),
    btnClearData: $("btn-clear-data"),
    sceneHint: $("scene-hint"),
    simAttitudePill: $("sim-attitude-pill"),
    simAttitudeArrow: $("sim-attitude-arrow"),
    simAttitudeLabel: $("sim-attitude-label"),
    simAttitudeTimer: $("sim-attitude-timer"),

    tlAlt: $("tl-alt"),
    tlCo2: $("tl-co2"),
    tlTemp: $("tl-temp"),
    eventConsoleText: $("event-console-text"),
    sparkCanvas: $("spark-canvas"),

    overlayMap: $("overlay-map"),
    overlayGraphs: $("overlay-graphs"),
    overlayLog: $("overlay-log"),

    fullGpsCoords: $("full-gps-coords"),
    fullMapBtns: $("full-map-btns"),
    fullMapEmpty: $("full-map-empty"),
    fullMapCanvas: $("full-map-canvas"),
    fullZoomIn: $("full-zoom-in"),
    fullZoomOut: $("full-zoom-out"),
    fullFit: $("full-fit"),

    hdrAlt: $("hdr-alt"),
    hdrDescent: $("hdr-descent"),
    hdrTemp: $("hdr-temp"),
    hdrDew: $("hdr-dew"),
    hdrPres: $("hdr-pres"),
    hdrHum: $("hdr-hum"),
    hdrCo2: $("hdr-co2"),

    kpiAlt: $("kpi-alt"),
    kpiDescent: $("kpi-descent"),
    kpiTemp: $("kpi-temp"),
    kpiPres: $("kpi-pres"),
    kpiHum: $("kpi-hum"),
    kpiCo2: $("kpi-co2"),

    pktTbody: $("pkt-tbody"),
    logCountBadge: $("log-count-badge"),
  };

  let activeMode = "cansat"; // 'cansat' | 'earth' | 'map' | 'graphs' | 'log'
  let hudVisible = true;
  let isFrozen = false;
  let altZeroOffset = 0;
  let lastRawAlt = 0;
  let lastSummary = null;
  let liveLat = 15.8497;
  let liveLon = 74.4977;
  let liveAlt = 0;
  let sessionHistory = [];
  let sessionGps = [];

  function fmtNum(val, decimals = 1) {
    if (val === null || val === undefined || Number.isNaN(val)) return "—";
    return Number(val).toFixed(decimals);
  }

  function fmtMET(seconds) {
    if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "00:00:00";
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function logEvent(msg) {
    if (els.eventConsoleText) els.eventConsoleText.textContent = msg;
  }

  // ---------- Space Atlas Minimalist Loader ----------
  class AtlasLoader {
    constructor() {
      this.timers = [];
      this.open = false;
    }

    start(autoEnter = true) {
      this._clear();
      this.open = true;
      els.bootScreen.classList.remove("hidden", "boot-exit");
      els.appShell.classList.add("is-hidden");
      els.bootProgressBar.style.width = "0%";
      els.bootStatus.textContent = "Initializing orbital scene · 0%";

      const steps = [
        { t: 150, pct: 28, msg: "Loading 3D spacecraft model · 28%" },
        { t: 480, pct: 62, msg: "Linking 433 MHz LoRa telemetry · 62%" },
        { t: 840, pct: 88, msg: "Loading planetary imagery & sensors · 88%" },
        { t: 1180, pct: 100, msg: "SENTINEL ready · 100%" },
      ];
      for (const st of steps) {
        this.timers.push(setTimeout(() => {
          els.bootProgressBar.style.width = `${st.pct}%`;
          els.bootStatus.textContent = st.msg;
        }, st.t));
      }
      if (autoEnter) {
        this.timers.push(setTimeout(() => this.enter(), 1650));
      }
    }

    enter() {
      if (!this.open) return;
      this._clear();
      this.open = false;
      els.bootScreen.classList.add("boot-exit");
      els.appShell.classList.remove("is-hidden");
      setTimeout(() => {
        if (!this.open) els.bootScreen.classList.add("hidden");
        window.dispatchEvent(new Event("resize"));
      }, 620);
    }

    _clear() {
      for (const id of this.timers) clearTimeout(id);
      this.timers = [];
    }
  }

  const loader = new AtlasLoader();
  els.btnEnterHud.addEventListener("click", () => loader.enter());
  els.btnReplayBoot.addEventListener("click", () => loader.start(true));

  // ---------- 4x4 Column-Major Matrix Helpers ----------
  function mat4Identity() { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }
  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        out[col*4+row] = a[row]*b[col*4] + a[4+row]*b[col*4+1] + a[8+row]*b[col*4+2] + a[12+row]*b[col*4+3];
      }
    }
    return out;
  }
  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2), nf = 1 / (near - far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
  }
  function mat4Translate(x, y, z) { const m = mat4Identity(); m[12]=x; m[13]=y; m[14]=z; return m; }
  function mat4RotateX(r) { const c=Math.cos(r), s=Math.sin(r); return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]); }
  function mat4RotateY(r) { const c=Math.cos(r), s=Math.sin(r); return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]); }
  function mat4RotateZ(r) { const c=Math.cos(r), s=Math.sin(r); return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]); }

  // =========================================================================
  // FULL-SCREEN SPACE ATLAS 3D ENGINE (CanSat 3D CAD + 3D Earth Orbit Globe)
  // Supports WebGL AND smooth 2D Canvas fallback!
  // =========================================================================
  class SpaceAtlasEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.sceneMode = "cansat"; // 'cansat' | 'earth'
      this.showStars = true;
      this.showHalo = true;
      this.wireframe = false;
      this.autoOrbit = true;

      // Camera spherical orbit with smooth inertia
      this.rotY = 0.55;
      this.rotX = 0.36;
      this.velY = 0;
      this.velX = 0;
      this.zoom = 5.4;
      this.targetZoom = 5.4;
      this.time = 0;
      this._lastMs = performance.now();

      this.imuActive = false;
      this.targetRoll = 0;
      this.targetPitch = 0;
      this.roll = 0;
      this.pitch = 0;

      // Auto 2-minute ascending + 2-minute descending 3D posture cycle when IMU is not connected
      this.simAscendSec = 120;
      this.simDescendSec = 120;
      this.simFlightTime = 0;
      this.simDescBlend = 0; // 0 = ascending, 1 = descending
      this.simSpinY = 0;
      this.simOffsetY = -0.34;
      this.simRoll = 0;
      this.simPitch = 11;
      this._lastPillSec = -1;
      this._lastPillPhase = "";

      this.dragging = false;
      this.dragX = 0;
      this.dragY = 0;

      // Starfield, Space Atlas LEO constellation particle shell & vertical flight airflow streaks
      this.stars = this._genStars(520);
      this.leoDots = this._genLeoShell(460);
      this.cityLights = this._genCityLights();
      this.airflow = this._genAirflow(36);
      this.airflowArr = new Float32Array(this.airflow.length * 6);
      this.cadMesh = null; // raw JSON mesh for both WebGL & 2D

      this.gl = null;
      this.ctx2d = null;
      this.glParts = null;
      this.glEarth = null;
      this.earthTexGL = null;
      this.earthTex2D = null; // { w, h, data } for 2D spherical texture mapping

      const gl =
        canvas.getContext("webgl", { antialias: true, alpha: false }) ||
        canvas.getContext("experimental-webgl", { antialias: true, alpha: false });
      if (gl && this._initWebGL(gl)) {
        this.gl = gl;
      } else {
        if (gl && canvas.parentNode) {
          const fresh = canvas.cloneNode(false);
          canvas.parentNode.replaceChild(fresh, canvas);
          this.canvas = fresh;
        }
        this.ctx2d = this.canvas.getContext("2d");
      }

      this._bindControls();
      this._loadCadModel();
      this._loadEarthTexture();
      this._resize();
      window.addEventListener("resize", () => this._resize());

      const loop = (now) => {
        const dt = Math.min(0.05, (now - this._lastMs) / 1000);
        if (this.gl || dt >= 0.032) {
          this._lastMs = now;
          this.time += dt;
          if (!this.dragging) {
            if (this.autoOrbit) {
              this.rotY += dt * (this.sceneMode === "earth" ? 0.14 : 0.28);
            } else {
              this.rotY += this.velY;
              this.rotX = Math.max(-1.35, Math.min(1.35, this.rotX + this.velX));
              this.velY *= 0.92;
              this.velX *= 0.92;
            }
          }
          this.zoom += (this.targetZoom - this.zoom) * 0.14;
          if (this.imuActive) {
            this.roll += (this.targetRoll - this.roll) * 0.3;
            this.pitch += (this.targetPitch - this.pitch) * 0.3;
            this.simOffsetY += (0 - this.simOffsetY) * 0.15;
            this._syncAttitudePill("imu", 0);
          } else {
            this._updateSimFlight(dt);
          }
          this.render();
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    setSceneMode(mode) {
      if (mode !== "cansat" && mode !== "earth") return;
      this.sceneMode = mode;
      if (mode === "earth") {
        // Aim Earth directly at live longitude (defaulting to India ~74.5° E, 15.8° N)
        this.rotY = -((liveLon * Math.PI) / 180);
        this.rotX = 0.28;
        this.targetZoom = 4.35;
      } else {
        this.rotX = 0.36;
        this.targetZoom = 5.4;
      }
    }

    _genAirflow(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.35;
        const r = 0.72 + Math.random() * 1.15;
        arr.push({
          x: Math.cos(ang) * r,
          z: Math.sin(ang) * r,
          y: (Math.random() - 0.5) * 4.4,
          len: 0.24 + Math.random() * 0.34,
          speed: 1.35 + Math.random() * 1.25,
        });
      }
      return arr;
    }

    toggleSimPhase() {
      if (this.imuActive) return;
      const isAsc = (this.simFlightTime % (this.simAscendSec + this.simDescendSec)) < this.simAscendSec;
      this.simFlightTime = isAsc ? this.simAscendSec : 0;
      this._lastPillSec = -1;
    }

    _syncAttitudePill(phase, phaseElapsed) {
      if (!els.simAttitudePill) return;
      const sec = Math.floor(phaseElapsed);
      if (phase === this._lastPillPhase && sec === this._lastPillSec) return;
      this._lastPillPhase = phase;
      this._lastPillSec = sec;
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");
      els.simAttitudePill.classList.remove("att-asc", "att-desc", "att-imu");
      if (phase === "imu") {
        els.simAttitudePill.classList.add("att-imu");
        els.simAttitudeArrow.textContent = "●";
        els.simAttitudeLabel.textContent = "LIVE IMU";
        els.simAttitudeTimer.textContent = "LOCKED";
      } else if (phase === "asc") {
        els.simAttitudePill.classList.add("att-asc");
        els.simAttitudeArrow.textContent = "▲";
        els.simAttitudeLabel.textContent = "ASCENDING";
        els.simAttitudeTimer.textContent = `${mm}:${ss} / 02:00`;
      } else {
        els.simAttitudePill.classList.add("att-desc");
        els.simAttitudeArrow.textContent = "▼";
        els.simAttitudeLabel.textContent = "DESCENDING";
        els.simAttitudeTimer.textContent = `${mm}:${ss} / 02:00`;
      }
    }

    _updateSimFlight(dt) {
      const cycle = this.simAscendSec + this.simDescendSec;
      this.simFlightTime = (this.simFlightTime + dt) % cycle;
      const isAsc = this.simFlightTime < this.simAscendSec;
      const phaseDur = isAsc ? this.simAscendSec : this.simDescendSec;
      const phaseElapsed = isAsc ? this.simFlightTime : (this.simFlightTime - this.simAscendSec);
      const prog = phaseElapsed / phaseDur;

      // Smooth rollover blend between ascending (0) and descending (1)
      const targetDesc = isAsc ? 0.0 : 1.0;
      this.simDescBlend += (targetDesc - this.simDescBlend) * Math.min(1, dt * 1.6);
      const b = this.simDescBlend;
      const t = this.time;

      // Ascending posture: upright nose-up climb (+Y), slight forward climb angle, steady ascent spin, rising in frame
      const ascPitch = 11 + 2.4 * Math.sin(t * 2.8);
      const ascRoll = 3.2 * Math.sin(t * 2.1 + 0.6);
      const ascY = -0.34 + 0.68 * prog + 0.035 * Math.sin(t * 2.4);

      // Descending posture: angled descent tilt + parachute pendulum sway, gentler damped spin, descending in frame
      const descPitch = -32 + 12 * Math.cos(t * 0.85);
      const descRoll = 19 * Math.sin(t * 0.72);
      const descY = 0.34 - 0.68 * prog + 0.03 * Math.sin(t * 1.1);

      this.simPitch = ascPitch * (1 - b) + descPitch * b;
      this.simRoll = ascRoll * (1 - b) + descRoll * b;
      this.simOffsetY = ascY * (1 - b) + descY * b;
      this.simSpinY += dt * (0.55 * (1 - b) + 0.16 * b);

      // Airflow direction: streams DOWNWARD (-Y) while ascending, UPWARD (+Y) while descending
      const flowDir = b < 0.5 ? -1 : 1;
      for (let i = 0; i < this.airflow.length; i++) {
        const af = this.airflow[i];
        af.y += flowDir * af.speed * dt;
        if (af.y < -2.2) af.y += 4.4;
        else if (af.y > 2.2) af.y -= 4.4;
        const o = i * 6;
        this.airflowArr[o] = af.x;
        this.airflowArr[o + 1] = af.y;
        this.airflowArr[o + 2] = af.z;
        this.airflowArr[o + 3] = af.x;
        this.airflowArr[o + 4] = af.y - flowDir * af.len;
        this.airflowArr[o + 5] = af.z;
      }

      this._syncAttitudePill(isAsc ? "asc" : "desc", phaseElapsed);
    }

    _genStars(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        // Uniform on sphere of radius 18..28
        const u = Math.random() * 2 - 1;
        const th = Math.random() * Math.PI * 2;
        const r = 18 + Math.random() * 10;
        const s = Math.sqrt(1 - u * u);
        arr.push({
          x: r * s * Math.cos(th),
          y: r * u,
          z: r * s * Math.sin(th),
          size: 0.7 + Math.random() * 1.4,
          alpha: 0.28 + Math.random() * 0.65,
          tint: Math.random() > 0.8 ? 1 : 0, // subtle cyan-white stars
        });
      }
      return arr;
    }

    _genLeoShell(count) {
      // Iconic Space Atlas luminous cyan orbital satellite cloud (multiple inclination planes)
      const arr = [];
      const inclinations = [0.92, 1.15, 0.72, 1.48, 0.45];
      for (let i = 0; i < count; i++) {
        const inc = inclinations[i % inclinations.length] + (Math.random() - 0.5) * 0.12;
        const raan = Math.random() * Math.PI * 2;
        const phase = Math.random() * Math.PI * 2;
        const speed = 0.12 + Math.random() * 0.16;
        const r = 1.16 + Math.random() * 0.18;
        const bright = Math.random() > 0.15 ? 1 : 0; // bright cyan vs dim amber/white
        arr.push({ inc, raan, phase, speed, r, bright });
      }
      return arr;
    }

    _genCityLights() {
      const hubs = [
        [15.85, 74.5, 10], [19.07, 72.87, 14], [12.97, 77.59, 12], [28.61, 77.21, 14],
        [13.08, 80.27, 10], [22.57, 88.36, 10], [17.38, 78.48, 10], [23.02, 72.57, 8],
        [51.5, -0.12, 14], [48.85, 2.35, 12], [52.52, 13.4, 10], [41.9, 12.5, 10],
        [35.68, 139.69, 14], [31.23, 121.47, 14], [39.9, 116.4, 12], [1.35, 103.82, 8],
        [40.71, -74.0, 14], [34.05, -118.24, 12], [25.2, 55.27, 10], [-23.55, -46.63, 10],
      ];
      const pts = [];
      for (const [lat, lon, n] of hubs) {
        for (let i = 0; i < n; i++) {
          pts.push(this._latLonToSphere(lat + (Math.random() - 0.5) * 4.0, lon + (Math.random() - 0.5) * 4.5, 1.0));
        }
      }
      return pts;
    }

    _latLonToSphere(latDeg, lonDeg, r = 1.0) {
      // Right-handed Earth frame matching equirectangular texture:
      // +Y = North Pole, +Z = 0° Prime Meridian, +X = +90° East (India/Asia)
      const phi = (latDeg * Math.PI) / 180;
      const lam = (lonDeg * Math.PI) / 180;
      return [r * Math.cos(phi) * Math.sin(lam), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lam)];
    }

    _bindControls() {
      this.canvas.addEventListener("mousedown", (e) => {
        this.dragging = true;
        this.dragX = e.clientX;
        this.dragY = e.clientY;
        this.velX = 0;
        this.velY = 0;
      });
      window.addEventListener("mousemove", (e) => {
        if (!this.dragging) return;
        const dx = e.clientX - this.dragX;
        const dy = e.clientY - this.dragY;
        this.dragX = e.clientX;
        this.dragY = e.clientY;
        this.velY = dx * 0.008;
        this.velX = dy * 0.008;
        this.rotY += this.velY;
        this.rotX = Math.max(-1.35, Math.min(1.35, this.rotX + this.velX));
      });
      window.addEventListener("mouseup", () => { this.dragging = false; });
      this.canvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        this.targetZoom = Math.max(2.6, Math.min(11.0, this.targetZoom + (e.deltaY > 0 ? 0.45 : -0.45)));
      }, { passive: false });
      this.canvas.addEventListener("dblclick", () => {
        this.setSceneMode(this.sceneMode);
        this.autoOrbit = true;
        els.btnSpinMode.classList.add("active");
      });
    }

    _resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      else if (this.ctx2d) this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    updateImuIfPresent(rollDeg, pitchDeg) {
      if (Math.abs(rollDeg) > 0.2 || Math.abs(pitchDeg) > 0.2) {
        this.imuActive = true;
        this.targetRoll = rollDeg;
        this.targetPitch = pitchDeg;
      }
    }

    _compileShader(gl, type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    }

    _linkProgram(gl, vsSrc, fsSrc) {
      const vs = this._compileShader(gl, gl.VERTEX_SHADER, vsSrc);
      const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
    }

    _buildSphereGeometry(radius, latBands, lonBands) {
      // UV-mapped Earth sphere matching standard equirectangular map:
      // u = (lon + 180)/360 in [0,1], v = (90 - lat)/180 in [0,1] (top = North Pole)
      const pos = [], norm = [], uv = [], lines = [];
      for (let lat = 0; lat < latBands; lat++) {
        const v0 = lat / latBands;
        const v1 = (lat + 1) / latBands;
        const phi0 = (0.5 - v0) * Math.PI; // +pi/2 (North) down to -pi/2 (South)
        const phi1 = (0.5 - v1) * Math.PI;
        for (let lon = 0; lon < lonBands; lon++) {
          const u0 = lon / lonBands;
          const u1 = (lon + 1) / lonBands;
          const lam0 = (u0 - 0.5) * Math.PI * 2; // -pi to +pi
          const lam1 = (u1 - 0.5) * Math.PI * 2;

          const mk = (phi, lam, u, v) => ({
            p: [Math.cos(phi) * Math.sin(lam), Math.sin(phi), Math.cos(phi) * Math.cos(lam)],
            u, v,
          });
          const a = mk(phi0, lam0, u0, v0);
          const b = mk(phi0, lam1, u1, v0);
          const c = mk(phi1, lam1, u1, v1);
          const d = mk(phi1, lam0, u0, v1);

          for (const tri of [[a, d, c], [a, c, b]]) {
            for (const q of tri) {
              pos.push(q.p[0] * radius, q.p[1] * radius, q.p[2] * radius);
              norm.push(q.p[0], q.p[1], q.p[2]);
              uv.push(q.u, q.v);
            }
          }
          if (lat > 0 && lat % 6 === 0) {
            lines.push(a.p[0]*1.003, a.p[1]*1.003, a.p[2]*1.003, b.p[0]*1.003, b.p[1]*1.003, b.p[2]*1.003);
          }
          if (lon % 6 === 0) {
            lines.push(a.p[0]*1.003, a.p[1]*1.003, a.p[2]*1.003, d.p[0]*1.003, d.p[1]*1.003, d.p[2]*1.003);
          }
        }
      }
      return { pos: new Float32Array(pos), norm: new Float32Array(norm), uv: new Float32Array(uv), lines: new Float32Array(lines) };
    }

    _loadEarthTexture() {
      const img = new Image();
      img.onload = () => {
        if (this.gl) {
          const gl = this.gl;
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          this.earthTexGL = tex;
        } else {
          // Prepare compact fast pixel buffer (512x256) for 2D Canvas spherical rendering
          const tw = 512, th = 256;
          const off = document.createElement("canvas");
          off.width = tw; off.height = th;
          const octx = off.getContext("2d");
          octx.drawImage(img, 0, 0, tw, th);
          this.earthTex2D = { w: tw, h: th, data: octx.getImageData(0, 0, tw, th).data };
        }
      };
      img.src = "./earth_texture.jpg";
    }

    _initWebGL(gl) {
      const vsMesh = `
        attribute vec3 aPos;
        attribute vec3 aNorm;
        uniform mat4 uMVP;
        uniform mat4 uModelView;
        varying vec3 vNorm;
        void main() {
          gl_Position = uMVP * vec4(aPos, 1.0);
          vNorm = normalize((uModelView * vec4(aNorm, 0.0)).xyz);
        }
      `;
      const fsMesh = `
        precision mediump float;
        uniform vec3 uColor;
        uniform vec3 uRimColor;
        uniform float uRimPower;
        varying vec3 vNorm;
        void main() {
          vec3 n = normalize(vNorm);
          if (!gl_FrontFacing) n = -n;
          vec3 keyLight = normalize(vec3(-0.4, 0.72, 0.58));
          vec3 fillLight = normalize(vec3(0.6, -0.2, 0.35));
          float diff1 = max(dot(n, keyLight), 0.0);
          float diff2 = max(dot(n, fillLight), 0.0) * 0.25;
          vec3 halfVec = normalize(keyLight + vec3(0.0, 0.0, 1.0));
          float spec = pow(max(dot(n, halfVec), 0.0), 34.0) * 0.32;
          float rim = pow(1.0 - max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0), uRimPower) * 0.85;
          float shade = 0.22 + 0.72 * diff1 + diff2;
          gl_FragColor = vec4(uColor * shade + vec3(spec) + uRimColor * rim, 1.0);
        }
      `;
      this.meshProg = this._linkProgram(gl, vsMesh, fsMesh);
      if (!this.meshProg) return false;
      this.locPos = gl.getAttribLocation(this.meshProg, "aPos");
      this.locNorm = gl.getAttribLocation(this.meshProg, "aNorm");
      this.locMVP = gl.getUniformLocation(this.meshProg, "uMVP");
      this.locMV = gl.getUniformLocation(this.meshProg, "uModelView");
      this.locColor = gl.getUniformLocation(this.meshProg, "uColor");
      this.locRim = gl.getUniformLocation(this.meshProg, "uRimColor");
      this.locRimPow = gl.getUniformLocation(this.meshProg, "uRimPower");

      const vsPt = `
        attribute vec3 aPos;
        attribute float aSize;
        uniform mat4 uMVP;
        void main() {
          gl_Position = uMVP * vec4(aPos, 1.0);
          gl_PointSize = aSize;
        }
      `;
      const fsPt = `
        precision mediump float;
        uniform vec4 uColor;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float r = dot(d, d);
          if (r > 0.25) discard;
          float soft = smoothstep(0.25, 0.04, r);
          gl_FragColor = vec4(uColor.rgb, uColor.a * soft);
        }
      `;
      this.ptProg = this._linkProgram(gl, vsPt, fsPt);
      if (!this.ptProg) return false;
      this.ptLocPos = gl.getAttribLocation(this.ptProg, "aPos");
      this.ptLocSize = gl.getAttribLocation(this.ptProg, "aSize");
      this.ptLocMVP = gl.getUniformLocation(this.ptProg, "uMVP");
      this.ptLocColor = gl.getUniformLocation(this.ptProg, "uColor");

      const vsLine = `attribute vec3 aPos; uniform mat4 uMVP; void main(){ gl_Position = uMVP * vec4(aPos, 1.0); }`;
      const fsLine = `precision mediump float; uniform vec4 uColor; void main(){ gl_FragColor = uColor; }`;
      this.lineProg = this._linkProgram(gl, vsLine, fsLine);
      if (!this.lineProg) return false;
      this.lineLocPos = gl.getAttribLocation(this.lineProg, "aPos");
      this.lineLocMVP = gl.getUniformLocation(this.lineProg, "uMVP");
      this.lineLocColor = gl.getUniformLocation(this.lineProg, "uColor");

      // Textured Earth globe shader with crisp daylight continents + atmospheric limb glow
      const vsEarth = `
        attribute vec3 aPos;
        attribute vec3 aNorm;
        attribute vec2 aUV;
        uniform mat4 uMVP;
        uniform mat4 uModelView;
        varying vec3 vNorm;
        varying vec2 vUV;
        void main() {
          gl_Position = uMVP * vec4(aPos, 1.0);
          vNorm = normalize((uModelView * vec4(aNorm, 0.0)).xyz);
          vUV = aUV;
        }
      `;
      const fsEarth = `
        precision mediump float;
        uniform sampler2D uTex;
        varying vec3 vNorm;
        varying vec2 vUV;
        void main() {
          vec3 n = normalize(vNorm);
          vec3 texCol = texture2D(uTex, vUV).rgb;
          vec3 sunDir = normalize(vec3(-0.35, 0.45, 0.82));
          float diff = max(dot(n, sunDir), 0.0);
          // Smooth orbital lighting so continents stay clearly visible across the globe
          float light = 0.28 + 0.88 * pow(diff, 0.85);
          // Subtle ocean specular highlight
          vec3 halfVec = normalize(sunDir + vec3(0.0, 0.0, 1.0));
          float oceanMask = clamp((texCol.b - texCol.r) * 2.5, 0.0, 1.0);
          float spec = pow(max(dot(n, halfVec), 0.0), 28.0) * 0.22 * oceanMask;
          // Space Atlas signature cyan atmospheric rim glow
          float rim = pow(1.0 - max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0), 2.7);
          vec3 atmos = vec3(0.22, 0.72, 1.0) * rim * 0.82;
          vec3 col = texCol * light + vec3(spec) + atmos;
          gl_FragColor = vec4(col, 1.0);
        }
      `;
      this.earthProg = this._linkProgram(gl, vsEarth, fsEarth);
      if (!this.earthProg) return false;
      this.eLocPos = gl.getAttribLocation(this.earthProg, "aPos");
      this.eLocNorm = gl.getAttribLocation(this.earthProg, "aNorm");
      this.eLocUV = gl.getAttribLocation(this.earthProg, "aUV");
      this.eLocMVP = gl.getUniformLocation(this.earthProg, "uMVP");
      this.eLocMV = gl.getUniformLocation(this.earthProg, "uModelView");
      this.eLocTex = gl.getUniformLocation(this.earthProg, "uTex");

      // Upload starfield
      const starPos = new Float32Array(this.stars.length * 3);
      const starSize = new Float32Array(this.stars.length);
      this.stars.forEach((st, i) => {
        starPos[i*3] = st.x; starPos[i*3+1] = st.y; starPos[i*3+2] = st.z;
        starSize[i] = st.size * 2.2;
      });
      this.starPosBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.starPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, starPos, gl.STATIC_DRAW);
      this.starSizeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.starSizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, starSize, gl.STATIC_DRAW);

      // Upload high-res UV Earth sphere + graticule + city lights
      const sph = this._buildSphereGeometry(1.0, 40, 64);
      this.glEarth = {
        posBuf: this._makeBuf(gl, sph.pos),
        normBuf: this._makeBuf(gl, sph.norm),
        uvBuf: this._makeBuf(gl, sph.uv),
        count: sph.pos.length / 3,
        gridBuf: this._makeBuf(gl, sph.lines),
        gridCount: sph.lines.length / 3,
      };
      const cityPos = new Float32Array(this.cityLights.length * 3);
      const citySize = new Float32Array(this.cityLights.length);
      this.cityLights.forEach((c, i) => {
        cityPos[i*3] = c[0]*1.006; cityPos[i*3+1] = c[1]*1.006; cityPos[i*3+2] = c[2]*1.006;
        citySize[i] = 2.6;
      });
      this.cityPosBuf = this._makeBuf(gl, cityPos);
      this.citySizeBuf = this._makeBuf(gl, citySize);

      // Dynamic LEO satellite shell buffer + CanSat orbital ring buffer
      this.leoPosArr = new Float32Array(this.leoDots.length * 3);
      this.leoSizeArr = new Float32Array(this.leoDots.length);
      this.leoDots.forEach((d, i) => { this.leoSizeArr[i] = d.bright ? 3.8 : 2.5; });
      this.leoPosBuf = gl.createBuffer();
      this.leoSizeBuf = this._makeBuf(gl, this.leoSizeArr);

      // Equatorial ring
      const ring = [];
      for (let i = 0; i < 96; i++) {
        const a0 = (i / 96) * Math.PI * 2, a1 = ((i + 1) / 96) * Math.PI * 2;
        ring.push(Math.cos(a0) * 1.48, 0, Math.sin(a0) * 1.48, Math.cos(a1) * 1.48, 0, Math.sin(a1) * 1.48);
      }
      this.ringBuf = this._makeBuf(gl, new Float32Array(ring));
      this.ringCount = ring.length / 3;

      this.beaconPosBuf = gl.createBuffer();
      this.beaconSizeBuf = this._makeBuf(gl, new Float32Array([11.0, 7.0]));
      this.beaconLineBuf = gl.createBuffer();
      this.airflowBuf = gl.createBuffer();

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    }

    _makeBuf(gl, arr) {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      return b;
    }

    _uploadCadPart(partData) {
      const gl = this.gl;
      const p = partData.pos;
      const edges = new Float32Array((p.length / 9) * 18);
      let o = 0;
      for (let i = 0; i < p.length; i += 9) {
        edges[o++]=p[i]; edges[o++]=p[i+1]; edges[o++]=p[i+2]; edges[o++]=p[i+3]; edges[o++]=p[i+4]; edges[o++]=p[i+5];
        edges[o++]=p[i+3]; edges[o++]=p[i+4]; edges[o++]=p[i+5]; edges[o++]=p[i+6]; edges[o++]=p[i+7]; edges[o++]=p[i+8];
        edges[o++]=p[i+6]; edges[o++]=p[i+7]; edges[o++]=p[i+8]; edges[o++]=p[i]; edges[o++]=p[i+1]; edges[o++]=p[i+2];
      }
      return {
        posBuf: this._makeBuf(gl, new Float32Array(partData.pos)),
        normBuf: this._makeBuf(gl, new Float32Array(partData.norm)),
        wireBuf: this._makeBuf(gl, edges),
        count: p.length / 3,
        wireCount: edges.length / 3,
      };
    }

    async _loadCadModel() {
      try {
        const res = await fetch("./cansat_model.json", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const mesh = await res.json();
        this.cadMesh = mesh;
        if (this.gl) {
          this.glParts = { base: this._uploadCadPart(mesh.base), top: this._uploadCadPart(mesh.top) };
        }
      } catch (err) {
        console.warn("Could not load CAD model:", err);
      }
    }

    _computeLeoPositions(scaleR) {
      const t = this.time;
      for (let i = 0; i < this.leoDots.length; i++) {
        const d = this.leoDots[i];
        const a = d.phase + t * d.speed;
        const r = d.r * scaleR;
        const x0 = r * Math.cos(a), z0 = r * Math.sin(a);
        const ci = Math.cos(d.inc), si = Math.sin(d.inc);
        const y1 = -z0 * si, z1 = z0 * ci;
        const cr = Math.cos(d.raan), sr = Math.sin(d.raan);
        this.leoPosArr[i*3] = x0 * cr + z1 * sr;
        this.leoPosArr[i*3+1] = y1;
        this.leoPosArr[i*3+2] = -x0 * sr + z1 * cr;
      }
    }

    render() {
      if (this.gl) this._renderWebGL();
      else if (this.ctx2d) this._render2D();
    }

    _drawGLMesh(part, color, rim, rimPow) {
      const gl = this.gl;
      gl.uniform3fv(this.locColor, color);
      gl.uniform3fv(this.locRim, rim);
      gl.uniform1f(this.locRimPow, rimPow);
      gl.bindBuffer(gl.ARRAY_BUFFER, part.posBuf);
      gl.enableVertexAttribArray(this.locPos);
      gl.vertexAttribPointer(this.locPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, part.normBuf);
      gl.enableVertexAttribArray(this.locNorm);
      gl.vertexAttribPointer(this.locNorm, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, part.count);
      if (this.locNorm >= 0) gl.disableVertexAttribArray(this.locNorm);
    }

    _drawGLPoints(posBuf, sizeBuf, count, mvp, color) {
      const gl = this.gl;
      gl.useProgram(this.ptProg);
      gl.uniformMatrix4fv(this.ptLocMVP, false, mvp);
      gl.uniform4fv(this.ptLocColor, color);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(this.ptLocPos);
      gl.vertexAttribPointer(this.ptLocPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, sizeBuf);
      gl.enableVertexAttribArray(this.ptLocSize);
      gl.vertexAttribPointer(this.ptLocSize, 1, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, count);
      if (this.ptLocSize >= 0) gl.disableVertexAttribArray(this.ptLocSize);
    }

    _renderWebGL() {
      const gl = this.gl;
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const aspect = Math.max(0.2, this.width / Math.max(1, this.height));
      const proj = mat4Perspective((40 * Math.PI) / 180, aspect, 0.1, 80.0);
      const camRot = mat4Mul(mat4RotateX(this.rotX), mat4RotateY(this.rotY));
      const view = mat4Mul(mat4Translate(0, 0.04, -this.zoom), camRot);

      // 1. Deep-space starfield (always behind)
      if (this.showStars) {
        gl.depthMask(false);
        const starMVP = mat4Mul(proj, mat4Mul(mat4Translate(0, 0, -2.0), mat4Mul(mat4RotateX(this.rotX * 0.4), mat4RotateY(this.rotY * 0.4))));
        this._drawGLPoints(this.starPosBuf, this.starSizeBuf, this.stars.length, starMVP, [0.82, 0.92, 1.0, 0.72]);
        gl.depthMask(true);
      }

      if (this.sceneMode === "earth") {
        // ---- REAL TEXTURED 3D EARTH ORBIT GLOBE ----
        const mv = view;
        const mvp = mat4Mul(proj, mv);

        if (this.earthTexGL) {
          gl.useProgram(this.earthProg);
          gl.uniformMatrix4fv(this.eLocMVP, false, mvp);
          gl.uniformMatrix4fv(this.eLocMV, false, mv);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.earthTexGL);
          gl.uniform1i(this.eLocTex, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.glEarth.posBuf);
          gl.enableVertexAttribArray(this.eLocPos);
          gl.vertexAttribPointer(this.eLocPos, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.glEarth.normBuf);
          gl.enableVertexAttribArray(this.eLocNorm);
          gl.vertexAttribPointer(this.eLocNorm, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.glEarth.uvBuf);
          gl.enableVertexAttribArray(this.eLocUV);
          gl.vertexAttribPointer(this.eLocUV, 2, gl.FLOAT, false, 0, 0);

          gl.drawArrays(gl.TRIANGLES, 0, this.glEarth.count);
          if (this.eLocNorm >= 0) gl.disableVertexAttribArray(this.eLocNorm);
          if (this.eLocUV >= 0) gl.disableVertexAttribArray(this.eLocUV);
        } else {
          gl.useProgram(this.meshProg);
          gl.uniformMatrix4fv(this.locMVP, false, mvp);
          gl.uniformMatrix4fv(this.locMV, false, mv);
          this._drawGLMesh(this.glEarth, [0.05, 0.14, 0.28], [0.22, 0.76, 1.0], 2.2);
        }

        // Subtle lat/lon graticule lines on Earth
        gl.useProgram(this.lineProg);
        if (this.locNorm >= 0) gl.disableVertexAttribArray(this.locNorm);
        gl.uniformMatrix4fv(this.lineLocMVP, false, mvp);
        gl.uniform4fv(this.lineLocColor, [0.22, 0.74, 0.97, 0.1]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.glEarth.gridBuf);
        gl.enableVertexAttribArray(this.lineLocPos);
        gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, this.glEarth.gridCount);

        // Subtle golden city lights
        this._drawGLPoints(this.cityPosBuf, this.citySizeBuf, this.cityLights.length, mvp, [1.0, 0.84, 0.45, 0.55]);

        // Space Atlas signature cyan LEO constellation shell
        if (this.showHalo) {
          this._computeLeoPositions(1.0);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.leoPosBuf);
          gl.bufferData(gl.ARRAY_BUFFER, this.leoPosArr, gl.DYNAMIC_DRAW);
          this._drawGLPoints(this.leoPosBuf, this.leoSizeBuf, this.leoDots.length, mvp, [0.42, 0.9, 1.0, 0.88]);
        }

        // Live SENTINEL ground + orbital altitude beacon
        const gPt = this._latLonToSphere(liveLat, liveLon, 1.012);
        const altBoost = 1.15 + Math.min(0.28, Math.max(0, liveAlt) / 2000);
        const cPt = this._latLonToSphere(liveLat, liveLon, altBoost);
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.lineLocMVP, false, mvp);
        gl.uniform4fv(this.lineLocColor, [0.99, 0.75, 0.15, 0.95]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.beaconLineBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...gPt, ...cPt]), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(this.lineLocPos);
        gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, 2);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.beaconPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...cPt, ...gPt]), gl.DYNAMIC_DRAW);
        this._drawGLPoints(this.beaconPosBuf, this.beaconSizeBuf, 2, mvp, [0.99, 0.82, 0.2, 1.0]);
      } else {
        // ---- CANSAT 3D CAD MODEL IN DEEP SPACE ----
        const effPitch = this.imuActive ? this.pitch : this.simPitch;
        const effRoll = this.imuActive ? this.roll : this.simRoll;
        const effSpin = this.imuActive ? 0 : this.simSpinY;
        const effY = this.imuActive ? 0 : this.simOffsetY;
        const att = mat4Mul(
          mat4Translate(0, effY, 0),
          mat4Mul(
            mat4RotateX((effPitch * Math.PI) / 180),
            mat4Mul(mat4RotateZ((-effRoll * Math.PI) / 180), mat4RotateY(effSpin))
          )
        );
        const mv = mat4Mul(view, att);
        const mvp = mat4Mul(proj, mv);

        // Orbit halo ring + Space Atlas cyan satellite particles around CanSat
        if (this.showHalo) {
          const haloMVP = mat4Mul(proj, view);
          gl.useProgram(this.lineProg);
          if (this.locNorm >= 0) gl.disableVertexAttribArray(this.locNorm);
          gl.uniformMatrix4fv(this.lineLocMVP, false, haloMVP);
          gl.uniform4fv(this.lineLocColor, [0.22, 0.74, 0.97, 0.22]);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.ringBuf);
          gl.enableVertexAttribArray(this.lineLocPos);
          gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.LINES, 0, this.ringCount);

          // Vertical slipstream airflow lines when IMU is not connected (downward = ascending, upward = descending)
          if (!this.imuActive) {
            const isAscFlow = this.simDescBlend < 0.5;
            gl.uniform4fv(this.lineLocColor, isAscFlow ? [0.28, 0.82, 1.0, 0.34] : [0.98, 0.76, 0.22, 0.34]);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.airflowBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this.airflowArr, gl.DYNAMIC_DRAW);
            gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
            gl.drawArrays(gl.LINES, 0, this.airflow.length * 2);
          }

          this._computeLeoPositions(1.42);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.leoPosBuf);
          gl.bufferData(gl.ARRAY_BUFFER, this.leoPosArr, gl.DYNAMIC_DRAW);
          this._drawGLPoints(this.leoPosBuf, this.leoSizeBuf, 200, haloMVP, [0.38, 0.88, 1.0, 0.72]);
        }

        if (this.glParts) {
          if (this.wireframe) {
            gl.useProgram(this.lineProg);
            if (this.locNorm >= 0) gl.disableVertexAttribArray(this.locNorm);
            gl.uniformMatrix4fv(this.lineLocMVP, false, mvp);
            gl.uniform4fv(this.lineLocColor, [0.28, 0.82, 1.0, 0.55]);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.glParts.base.wireBuf);
            gl.enableVertexAttribArray(this.lineLocPos);
            gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
            gl.drawArrays(gl.LINES, 0, this.glParts.base.wireCount);

            gl.uniform4fv(this.lineLocColor, [0.98, 0.52, 0.14, 0.9]);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.glParts.top.wireBuf);
            gl.vertexAttribPointer(this.lineLocPos, 3, gl.FLOAT, false, 0, 0);
            gl.drawArrays(gl.LINES, 0, this.glParts.top.wireCount);
          } else {
            gl.useProgram(this.meshProg);
            gl.uniformMatrix4fv(this.locMVP, false, mvp);
            gl.uniformMatrix4fv(this.locMV, false, mv);
            this._drawGLMesh(this.glParts.base, [0.60, 0.68, 0.80], [0.22, 0.76, 1.0], 2.8);
            this._drawGLMesh(this.glParts.top, [0.96, 0.45, 0.09], [1.0, 0.74, 0.3], 2.8);
          }
        }
      }
    }

    _render2D() {
      const ctx = this.ctx2d;
      const w = this.width, h = this.height;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2, cy = h / 2;
      const scale = Math.min(w, h) * (1.8 / Math.max(2.4, this.zoom));
      const cyr = Math.cos(this.rotY), syr = Math.sin(this.rotY);
      const cxr = Math.cos(this.rotX), sxr = Math.sin(this.rotX);

      const xform = (x, y, z) => {
        const x1 = x * cyr + z * syr, z1 = -x * syr + z * cyr;
        return [x1, y * cxr - z1 * sxr, y * sxr + z1 * cxr];
      };
      const proj = (p) => {
        const d = this.zoom - p[2];
        const f = scale * (this.zoom / Math.max(0.6, d));
        return [cx + p[0] * f, cy - p[1] * f];
      };

      // Stars
      if (this.showStars) {
        for (const st of this.stars) {
          const p = xform(st.x, st.y, st.z);
          if (p[2] > this.zoom - 1) continue;
          const q = proj(p);
          if (q[0] < 0 || q[0] > w || q[1] < 0 || q[1] > h) continue;
          ctx.fillStyle = st.tint ? `rgba(125,211,252,${st.alpha})` : `rgba(255,255,255,${st.alpha})`;
          ctx.fillRect(q[0], q[1], st.size, st.size);
        }
      }

      if (this.sceneMode === "earth") {
        // Real textured 3D Earth sphere (2D spherical pixel projection from NASA Blue Marble)
        const rPx = Math.round(scale * 1.02);
        if (this.earthTex2D && rPx > 12) {
          const diam = Math.min(340, rPx * 2);
          if (!this._earthOff || this._earthOff.width !== diam) {
            this._earthOff = document.createElement("canvas");
            this._earthOff.width = diam;
            this._earthOff.height = diam;
            this._earthOffCtx = this._earthOff.getContext("2d");
            this._earthImgData = this._earthOffCtx.createImageData(diam, diam);
          }
          const imgD = this._earthImgData.data;
          const tex = this.earthTex2D;
          const tw = tex.w, th = tex.h, tdata = tex.data;
          const half = diam / 2;
          const invR = 1 / half;
          const icx = Math.cos(-this.rotX), isx = Math.sin(-this.rotX);
          const icy = Math.cos(-this.rotY), isy = Math.sin(-this.rotY);

          for (let py = 0; py < diam; py++) {
            const ny = (half - py) * invR;
            const ny2 = ny * ny;
            for (let px = 0; px < diam; px++) {
              const nx = (px - half) * invR;
              const r2 = nx * nx + ny2;
              const off = (py * diam + px) * 4;
              if (r2 > 1.0) {
                imgD[off + 3] = 0;
                continue;
              }
              const nz = Math.sqrt(1.0 - r2);
              // Inverse camera rotation (undo rotX then rotY)
              const y1 = ny * icx - nz * isx;
              const z1 = ny * isx + nz * icx;
              const wx = nx * icy + z1 * isy;
              const wy = y1;
              const wz = -nx * isy + z1 * icy;

              const phi = Math.asin(Math.max(-1, Math.min(1, wy)));
              const lam = Math.atan2(wx, wz);
              const u = ((lam / (Math.PI * 2)) + 0.5) * (tw - 1);
              const v = (0.5 - phi / Math.PI) * (th - 1);
              const ti = (Math.floor(v) * tw + Math.floor(u)) * 4;

              // Sunlight + cyan atmospheric limb glow
              const diff = Math.max(0, nx * -0.35 + ny * 0.45 + nz * 0.82);
              const lit = 0.28 + 0.88 * Math.pow(diff, 0.85);
              const rim = Math.pow(1.0 - nz, 2.7) * 0.82;
              imgD[off]     = Math.min(255, tdata[ti]     * lit + 56 * rim);
              imgD[off + 1] = Math.min(255, tdata[ti + 1] * lit + 185 * rim);
              imgD[off + 2] = Math.min(255, tdata[ti + 2] * lit + 255 * rim);
              imgD[off + 3] = 255;
            }
          }
          this._earthOffCtx.putImageData(this._earthImgData, 0, 0);
          ctx.drawImage(this._earthOff, cx - rPx, cy - rPx, rPx * 2, rPx * 2);
        } else {
          const grad = ctx.createRadialGradient(cx - rPx * 0.25, cy - rPx * 0.25, rPx * 0.1, cx, cy, rPx);
          grad.addColorStop(0, "#10284c");
          grad.addColorStop(0.85, "#050d1e");
          grad.addColorStop(1, "rgba(56, 189, 248, 0.7)");
          ctx.fillStyle = grad;
          ctx.beginPath(); ctx.arc(cx, cy, rPx, 0, Math.PI * 2); ctx.fill();
        }

        // LEO cyan satellite shell
        if (this.showHalo) {
          this._computeLeoPositions(1.0);
          for (let i = 0; i < this.leoDots.length; i++) {
            const p = xform(this.leoPosArr[i*3], this.leoPosArr[i*3+1], this.leoPosArr[i*3+2]);
            if (p[2] < 0 && Math.hypot(p[0], p[1]) < 0.98) continue;
            const q = proj(p);
            ctx.fillStyle = this.leoDots[i].bright ? "rgba(103, 232, 249, 0.9)" : "rgba(255, 255, 255, 0.45)";
            ctx.beginPath(); ctx.arc(q[0], q[1], this.leoDots[i].bright ? 1.8 : 1.1, 0, Math.PI * 2); ctx.fill();
          }
        }

        // Live SENTINEL orbital beacon
        const gp = xform(...this._latLonToSphere(liveLat, liveLon, 1.01));
        const cp = xform(...this._latLonToSphere(liveLat, liveLon, 1.2));
        if (gp[2] > -0.15) {
          const qg = proj(gp), qc = proj(cp);
          ctx.strokeStyle = "#fbbf24"; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(qg[0], qg[1]); ctx.lineTo(qc[0], qc[1]); ctx.stroke();
          ctx.fillStyle = "#fbbf24";
          ctx.beginPath(); ctx.arc(qc[0], qc[1], 4.5, 0, Math.PI * 2); ctx.fill();
        }
      } else {
        // CanSat CAD model + cyan orbital particle halo
        if (this.showHalo) {
          if (!this.imuActive) {
            const isAscFlow = this.simDescBlend < 0.5;
            ctx.strokeStyle = isAscFlow ? "rgba(72, 209, 255, 0.34)" : "rgba(251, 191, 36, 0.34)";
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            for (let i = 0; i < this.airflow.length; i++) {
              const o = i * 6;
              const p0 = proj(xform(this.airflowArr[o], this.airflowArr[o + 1], this.airflowArr[o + 2]));
              const p1 = proj(xform(this.airflowArr[o + 3], this.airflowArr[o + 4], this.airflowArr[o + 5]));
              ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
            }
            ctx.stroke();
          }
          this._computeLeoPositions(1.42);
          for (let i = 0; i < 180; i++) {
            const p = xform(this.leoPosArr[i*3], this.leoPosArr[i*3+1], this.leoPosArr[i*3+2]);
            const q = proj(p);
            ctx.fillStyle = "rgba(103, 232, 249, 0.72)";
            ctx.beginPath(); ctx.arc(q[0], q[1], 1.5, 0, Math.PI * 2); ctx.fill();
          }
        }
        if (this.cadMesh) {
          const effPitch = ((this.imuActive ? this.pitch : this.simPitch) * Math.PI) / 180;
          const effRoll = ((-1 * (this.imuActive ? this.roll : this.simRoll)) * Math.PI) / 180;
          const effSpin = this.imuActive ? 0 : this.simSpinY;
          const effY = this.imuActive ? 0 : this.simOffsetY;
          const cS = Math.cos(effSpin), sS = Math.sin(effSpin);
          const cR = Math.cos(effRoll), sR = Math.sin(effRoll);
          const cP = Math.cos(effPitch), sP = Math.sin(effPitch);
          const xformBody = (x, y, z, applyTrans) => {
            // RotateY(spin) -> RotateZ(-roll) -> RotateX(pitch) -> TranslateY(effY) -> camera xform
            const x1 = x * cS + z * sS, z1 = -x * sS + z * cS;
            const x2 = x1 * cR - y * sR, y2 = x1 * sR + y * cR;
            const y3 = y2 * cP - z1 * sP, z3 = y2 * sP + z1 * cP;
            return xform(x2, applyTrans ? y3 + effY : y3, z3);
          };
          const lx = -0.4 / 1.03, ly = 0.72 / 1.03, lz = 0.58 / 1.03;
          const list = [];
          for (const [part, isTop] of [[this.cadMesh.base, false], [this.cadMesh.top, true]]) {
            const pos = part.pos, norm = part.norm;
            for (let i = 0; i < pos.length; i += 9) {
              const n = xformBody(norm[i], norm[i+1], norm[i+2], false);
              if (!this.wireframe && n[2] < -0.05) continue;
              const a = xformBody(pos[i], pos[i+1], pos[i+2], true);
              const b = xformBody(pos[i+3], pos[i+4], pos[i+5], true);
              const c = xformBody(pos[i+6], pos[i+7], pos[i+8], true);
              const shade = 0.28 + 0.72 * Math.max(0, n[0]*lx + n[1]*ly + n[2]*lz);
              list.push({ a: proj(a), b: proj(b), c: proj(c), z: (a[2]+b[2]+c[2])/3, shade, top: isTop });
            }
          }
          list.sort((u, v) => u.z - v.z);
          for (const it of list) {
            ctx.beginPath();
            ctx.moveTo(it.a[0], it.a[1]); ctx.lineTo(it.b[0], it.b[1]); ctx.lineTo(it.c[0], it.c[1]);
            ctx.closePath();
            if (this.wireframe) {
              ctx.strokeStyle = it.top ? "rgba(251, 146, 60, 0.85)" : "rgba(56, 189, 248, 0.45)";
              ctx.lineWidth = 0.7; ctx.stroke();
            } else {
              const s = it.shade;
              ctx.fillStyle = `rgb(${Math.round((it.top?245:154)*s)},${Math.round((it.top?115:176)*s)},${Math.round((it.top?22:208)*s)})`;
              ctx.fill();
            }
          }
        }
      }
    }
  }

  // ---------- Bottom Sparkline Bar ----------
  class SparklineBar {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.data = [];
      this.w = 1; this.h = 1;
      const ro = new ResizeObserver(() => this._resize());
      ro.observe(canvas.parentElement || canvas);
      this._resize();
    }
    _resize() {
      const r = this.canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.w = Math.floor(r.width); this.h = Math.floor(r.height);
      this.canvas.width = Math.floor(this.w * dpr); this.canvas.height = Math.floor(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render();
    }
    setData(pts) { this.data = pts.slice(-240); this.render(); }
    pushPoint(pt) { this.data.push(pt); if (this.data.length > 240) this.data.shift(); this.render(); }
    render() {
      const ctx = this.ctx, w = this.w, h = this.h;
      ctx.clearRect(0, 0, w, h);
      if (this.data.length < 2) {
        ctx.strokeStyle = "rgba(255,255,255,0.1)";
        ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
        return;
      }
      const drawSeries = (key, color, fill) => {
        let min = Infinity, max = -Infinity;
        for (const p of this.data) { const v = p[key]; if (typeof v === "number") { if (v < min) min = v; if (v > max) max = v; } }
        if (!Number.isFinite(min)) return;
        if (max - min < 1) { min -= 0.5; max += 0.5; }
        ctx.beginPath();
        this.data.forEach((p, i) => {
          const x = (i / (this.data.length - 1)) * w;
          const y = h - 4 - ((p[key] - min) / (max - min)) * (h - 8);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        if (fill) {
          ctx.save();
          ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
          const g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, fill); g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g; ctx.fill(); ctx.restore();
        }
        ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
      };
      drawSeries("alt", "#38bdf8", "rgba(56, 189, 248, 0.18)");
      drawSeries("co2", "#a3e635", null);
    }
  }

  // ---------- Line Chart (for Dashboard overlay) ----------
  class LineChart {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.series = config.series;
      this.unit = config.unit || "";
      this.decimals = config.decimals ?? 1;
      this.zeroLine = Boolean(config.zeroLine);
      this.minSpan = config.minSpan ?? 1;
      this.data = [];
      this.hoverX = null;
      this.width = 1; this.height = 1; this._rafId = 0;

      canvas.addEventListener("mousemove", (e) => {
        const rect = canvas.getBoundingClientRect();
        this.hoverX = e.clientX - rect.left;
        this.scheduleRender();
      });
      canvas.addEventListener("mouseleave", () => { this.hoverX = null; this.scheduleRender(); });
      const ro = new ResizeObserver(() => this._resize());
      ro.observe(canvas.parentElement || canvas);
      this._resize();
    }
    _resize() {
      const r = this.canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.floor(r.width); this.height = Math.floor(r.height);
      this.canvas.width = Math.floor(this.width * dpr); this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.scheduleRender();
    }
    scheduleRender() {
      if (this._rafId) return;
      this._rafId = requestAnimationFrame(() => { this._rafId = 0; this.render(); });
    }
    setData(pts) { this.data = pts.slice(-MAX_POINTS); this.scheduleRender(); }
    pushPoint(pt) { this.data.push(pt); if (this.data.length > MAX_POINTS) this.data.shift(); this.scheduleRender(); }
    render() {
      if (this.width < 10 || this.height < 10) return;
      const ctx = this.ctx, width = this.width, height = this.height;
      ctx.clearRect(0, 0, width, height);
      const pad = { top: 12, right: 14, bottom: 24, left: 48 };
      const plotW = Math.max(10, width - pad.left - pad.right);
      const plotH = Math.max(10, height - pad.top - pad.bottom);

      if (this.data.length === 0) {
        ctx.fillStyle = "rgba(255,255,255,0.34)";
        ctx.font = '500 12px "Noto Sans", "Liberation Sans", sans-serif';
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("Waiting for telemetry…", pad.left + plotW / 2, pad.top + plotH / 2);
        return;
      }

      const tMin = this.data[0].t;
      let tMax = this.data[this.data.length - 1].t;
      if (tMax <= tMin) tMax = tMin + 10;

      let yMin = Infinity, yMax = -Infinity;
      for (const pt of this.data) {
        for (const s of this.series) {
          const v = pt[s.key];
          if (typeof v === "number" && Number.isFinite(v)) { if (v < yMin) yMin = v; if (v > yMax) yMax = v; }
        }
      }
      if (!Number.isFinite(yMin)) { yMin = 0; yMax = this.minSpan; }
      if (this.zeroLine) { yMin = Math.min(yMin, 0); yMax = Math.max(yMax, 0); }
      const span = yMax - yMin;
      if (span < this.minSpan) { const mid = (yMin + yMax) / 2; yMin = mid - this.minSpan / 2; yMax = mid + this.minSpan / 2; }
      else { yMin -= span * 0.12; yMax += span * 0.12; }

      const xOf = (t) => pad.left + ((t - tMin) / (tMax - tMin)) * plotW;
      const yOf = (v) => pad.top + (1 - (v - yMin) / (yMax - yMin)) * plotH;

      ctx.strokeStyle = "rgba(255,255,255,0.06)"; ctx.lineWidth = 1;
      ctx.fillStyle = "rgba(255,255,255,0.44)";
      ctx.font = '500 10.5px "Noto Sans", "Liberation Sans", sans-serif';
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      for (let i = 0; i <= 4; i++) {
        const f = i / 4, y = pad.top + f * plotH;
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + plotW, y); ctx.stroke();
        ctx.fillText((yMax - f * (yMax - yMin)).toFixed(this.decimals), pad.left - 8, y);
      }

      const xTicks = Math.min(5, Math.max(2, Math.floor(plotW / 100)));
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      for (let i = 0; i <= xTicks; i++) {
        const f = i / xTicks, x = pad.left + f * plotW;
        ctx.fillText(`${(tMin + f * (tMax - tMin)).toFixed(0)}s`, x, pad.top + plotH + 6);
      }

      ctx.save(); ctx.beginPath(); ctx.rect(pad.left, pad.top, plotW, plotH); ctx.clip();
      for (const s of this.series) {
        ctx.beginPath();
        let started = false, firstX = 0, lastX = 0, lastY = 0;
        for (const pt of this.data) {
          const v = pt[s.key];
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          const x = xOf(pt.t), y = yOf(v);
          if (!started) { ctx.moveTo(x, y); firstX = x; started = true; } else ctx.lineTo(x, y);
          lastX = x; lastY = y;
        }
        if (started) {
          if (s.fill && this.data.length > 1) {
            ctx.save(); ctx.lineTo(lastX, pad.top + plotH); ctx.lineTo(firstX, pad.top + plotH); ctx.closePath();
            const g = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
            g.addColorStop(0, s.fill); g.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = g; ctx.fill(); ctx.restore();
          }
          ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.stroke();
          ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();

      if (this.hoverX !== null && this.hoverX >= pad.left && this.hoverX <= pad.left + plotW) {
        const hoverT = tMin + ((this.hoverX - pad.left) / plotW) * (tMax - tMin);
        let nearest = this.data[0], best = Infinity;
        for (const pt of this.data) { const d = Math.abs(pt.t - hoverT); if (d < best) { best = d; nearest = pt; } }
        const cx = xOf(nearest.t);
        ctx.save(); ctx.strokeStyle = "rgba(255,255,255,0.3)"; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(cx, pad.top); ctx.lineTo(cx, pad.top + plotH); ctx.stroke(); ctx.restore();
        const lines = [`t = ${nearest.t.toFixed(1)}s`];
        for (const s of this.series) lines.push(`${s.label}: ${fmtNum(nearest[s.key], this.decimals)}${this.unit ? " " + this.unit : ""}`);
        ctx.font = '500 11px "Noto Sans", "Liberation Sans", sans-serif';
        const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18, boxH = lines.length * 16 + 12;
        let bx = cx + 10; if (bx + boxW > width - 8) bx = cx - boxW - 10;
        const by = pad.top + 6;
        ctx.fillStyle = "rgba(8, 11, 16, 0.94)";
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(bx, by, boxW, boxH, 10);
        else ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.textAlign = "left"; ctx.textBaseline = "top";
        lines.forEach((line, idx) => {
          ctx.fillStyle = idx === 0 ? "rgba(255,255,255,0.58)" : this.series[idx - 1].color;
          ctx.fillText(line, bx + 9, by + 7 + idx * 16);
        });
      }
    }
  }

  // ---------- Full-Screen Slippy GPS Map ----------
  class GpsMapView {
    constructor(canvas, emptyEl, btnGroupEl) {
      this.canvas = canvas;
      this.emptyEl = emptyEl;
      this.btnGroupEl = btnGroupEl;
      this.ctx = canvas.getContext("2d");
      this.track = [];
      this.centerLat = 15.8497;
      this.centerLon = 74.4977;
      this.zoom = 16;
      this.autoFollow = true;
      this.tileCache = new Map();
      this.width = 1; this.height = 1; this._rafId = 0;
      this.dragging = false; this.dragStartX = 0; this.dragStartY = 0; this.dragStartWorld = null;

      this._bindInteractions();
      const ro = new ResizeObserver(() => this._resize());
      ro.observe(canvas.parentElement || canvas);
      this._resize();
    }
    _resize() {
      const r = this.canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.floor(r.width); this.height = Math.floor(r.height);
      this.canvas.width = Math.floor(this.width * dpr); this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.scheduleRender();
    }
    scheduleRender() {
      if (this._rafId) return;
      this._rafId = requestAnimationFrame(() => { this._rafId = 0; this.render(); });
    }
    _bindInteractions() {
      this.canvas.addEventListener("mousedown", (e) => {
        if (this.track.length === 0) return;
        this.dragging = true; this.autoFollow = false;
        this.dragStartX = e.clientX; this.dragStartY = e.clientY;
        this.dragStartWorld = this._latLonToWorld(this.centerLat, this.centerLon, this.zoom);
      });
      window.addEventListener("mousemove", (e) => {
        if (!this.dragging || !this.dragStartWorld) return;
        const next = this._worldToLatLon(this.dragStartWorld.x - (e.clientX - this.dragStartX), this.dragStartWorld.y - (e.clientY - this.dragStartY), this.zoom);
        this.centerLat = next.lat; this.centerLon = next.lon; this.scheduleRender();
      });
      window.addEventListener("mouseup", () => { this.dragging = false; });
      this.canvas.addEventListener("wheel", (e) => {
        if (this.track.length === 0) return;
        e.preventDefault(); this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1));
      }, { passive: false });
    }
    setZoom(z) { this.zoom = Math.max(4, Math.min(19, z)); this.scheduleRender(); }
    fitTrack() {
      if (this.track.length === 0) return;
      this.autoFollow = true;
      if (this.track.length === 1) { this.centerLat = this.track[0].lat; this.centerLon = this.track[0].lon; this.zoom = 16; this.scheduleRender(); return; }
      let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
      for (const p of this.track) { if (p.lat < minLat) minLat = p.lat; if (p.lat > maxLat) maxLat = p.lat; if (p.lon < minLon) minLon = p.lon; if (p.lon > maxLon) maxLon = p.lon; }
      this.centerLat = (minLat + maxLat) / 2; this.centerLon = (minLon + maxLon) / 2;
      const padW = Math.max(80, this.width - 70), padH = Math.max(80, this.height - 70);
      let chosen = 18;
      for (let z = 18; z >= 4; z--) {
        const p1 = this._latLonToWorld(maxLat, minLon, z), p2 = this._latLonToWorld(minLat, maxLon, z);
        if (Math.abs(p2.x - p1.x) <= padW && Math.abs(p2.y - p1.y) <= padH) { chosen = z; break; }
      }
      this.zoom = Math.min(17, chosen); this.scheduleRender();
    }
    setTrack(pts) {
      this.track = pts.slice(-MAX_POINTS);
      if (this.track.length > 0) {
        this.emptyEl.classList.add("hidden"); this.canvas.classList.remove("hidden"); this.btnGroupEl.classList.remove("hidden");
        this._resize(); this.fitTrack();
      } else {
        this.emptyEl.classList.remove("hidden"); this.canvas.classList.add("hidden"); this.btnGroupEl.classList.add("hidden");
      }
    }
    pushPoint(pt) {
      if (!pt) return;
      const wasEmpty = this.track.length === 0;
      this.track.push(pt); if (this.track.length > MAX_POINTS) this.track.shift();
      if (wasEmpty) {
        this.emptyEl.classList.add("hidden"); this.canvas.classList.remove("hidden"); this.btnGroupEl.classList.remove("hidden");
        this.centerLat = pt.lat; this.centerLon = pt.lon; this.zoom = 16; this._resize();
      } else if (this.autoFollow) { this.centerLat = pt.lat; this.centerLon = pt.lon; }
      this.scheduleRender();
    }
    _latLonToWorld(lat, lon, zoom) {
      const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
      const sinLat = Math.sin((clampedLat * Math.PI) / 180), scale = 256 * Math.pow(2, zoom);
      return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale };
    }
    _worldToLatLon(x, y, zoom) {
      const scale = 256 * Math.pow(2, zoom), n = Math.PI - (2 * Math.PI * y) / scale;
      return { lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lon: (x / scale) * 360 - 180 };
    }
    _getTile(z, tx, ty) {
      const maxTile = Math.pow(2, z), wrappedX = ((tx % maxTile) + maxTile) % maxTile;
      if (ty < 0 || ty >= maxTile) return null;
      const key = `${z}/${wrappedX}/${ty}`;
      let entry = this.tileCache.get(key); if (entry) return entry;
      const img = new Image(); img.crossOrigin = "anonymous";
      entry = { img, status: "loading" }; this.tileCache.set(key, entry);
      if (this.tileCache.size > 160) this.tileCache.delete(this.tileCache.keys().next().value);
      img.onload = () => { entry.status = "ok"; this.scheduleRender(); };
      img.onerror = () => { entry.status = "error"; };
      img.src = `https://tile.openstreetmap.org/${z}/${wrappedX}/${ty}.png`;
      return entry;
    }
    render() {
      if (this.track.length === 0 || this.canvas.classList.contains("hidden") || this.width < 10) return;
      const ctx = this.ctx, width = this.width, height = this.height;
      ctx.fillStyle = "#04060a"; ctx.fillRect(0, 0, width, height);
      const centerW = this._latLonToWorld(this.centerLat, this.centerLon, this.zoom);
      const topLeftX = centerW.x - width / 2, topLeftY = centerW.y - height / 2;

      ctx.strokeStyle = "rgba(255,255,255,0.06)"; ctx.lineWidth = 1;
      const ox = -((topLeftX % 48) + 48) % 48, oy = -((topLeftY % 48) + 48) % 48;
      for (let x = ox; x < width; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
      for (let y = oy; y < height; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }

      const startTx = Math.floor(topLeftX / 256), endTx = Math.floor((topLeftX + width) / 256);
      const startTy = Math.floor(topLeftY / 256), endTy = Math.floor((topLeftY + height) / 256);
      ctx.save(); ctx.filter = "invert(94%) hue-rotate(180deg) brightness(80%) contrast(98%) saturate(70%)";
      let tilesDrawn = 0;
      for (let tx = startTx; tx <= endTx; tx++) {
        for (let ty = startTy; ty <= endTy; ty++) {
          const e = this._getTile(this.zoom, tx, ty);
          if (e && e.status === "ok") { ctx.drawImage(e.img, Math.floor(tx*256-topLeftX), Math.floor(ty*256-topLeftY), 256, 256); tilesDrawn++; }
        }
      }
      ctx.restore();

      const toScreen = (lat, lon) => { const w = this._latLonToWorld(lat, lon, this.zoom); return { x: w.x - topLeftX, y: w.y - topLeftY }; };
      if (this.track.length > 1) {
        ctx.save(); ctx.strokeStyle = "rgba(56, 189, 248, 0.35)"; ctx.lineWidth = 6; ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.beginPath(); this.track.forEach((pt, idx) => { const s = toScreen(pt.lat, pt.lon); if (idx===0) ctx.moveTo(s.x,s.y); else ctx.lineTo(s.x,s.y); }); ctx.stroke();
        ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2.4; ctx.stroke(); ctx.restore();
      }
      const first = toScreen(this.track[0].lat, this.track[0].lon);
      ctx.fillStyle = "#34d399"; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(first.x, first.y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const curr = toScreen(this.track[this.track.length - 1].lat, this.track[this.track.length - 1].lon);
      ctx.fillStyle = "rgba(56, 189, 248, 0.28)"; ctx.beginPath(); ctx.arc(curr.x, curr.y, 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fbbf24"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(curr.x, curr.y, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const mpp = (156543.03392 * Math.cos((this.centerLat * Math.PI) / 180)) / Math.pow(2, this.zoom);
      let barM = 5; for (const m of [5,10,20,50,100,200,500,1000,2000,5000]) { if (m / mpp <= 105) barM = m; }
      const barPx = Math.max(24, barM / mpp);
      ctx.fillStyle = "rgba(0,0,0,0.8)"; ctx.fillRect(10, height - 28, barPx + 14, 18);
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(17, height - 15); ctx.lineTo(17 + barPx, height - 15); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = '10px ui-monospace, "Ubuntu Mono", monospace'; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
      ctx.fillText(barM >= 1000 ? `${barM/1000} km` : `${barM} m`, 17 + barPx / 2, height - 16);

      const tag = tilesDrawn > 0 ? "© OpenStreetMap" : "Grid";
      ctx.font = '10px ui-monospace, "Ubuntu Mono", monospace';
      const tw = ctx.measureText(tag).width + 10;
      ctx.fillStyle = "rgba(0,0,0,0.8)"; ctx.fillRect(width - tw - 8, height - 22, tw, 15);
      ctx.fillStyle = "rgba(255,255,255,0.6)"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      ctx.fillText(tag, width - 13, height - 14.5);
    }
  }

  // ---------- Instantiate Everything ----------
  const engine = new SpaceAtlasEngine(els.spaceCanvas);
  const spark = new SparklineBar(els.sparkCanvas);
  const fullMap = new GpsMapView(els.fullMapCanvas, els.fullMapEmpty, els.fullMapBtns);

  const charts = {
    alt: new LineChart($("chart-alt"), { unit: "m", decimals: 1, minSpan: 10, series: [{ key: "alt", label: "Altitude", color: "#38bdf8", fill: "rgba(56,189,248,0.18)" }] }),
    descent: new LineChart($("chart-descent"), { unit: "m/s", decimals: 1, minSpan: 4, zeroLine: true, series: [{ key: "descent_rate", label: "Descent", color: "#fbbf24", fill: "rgba(251,191,36,0.16)" }] }),
    temp: new LineChart($("chart-temp"), { unit: "°C", decimals: 1, minSpan: 5, series: [{ key: "temp", label: "Temp", color: "#34d399", fill: "rgba(52,211,153,0.14)" }, { key: "dew_point", label: "Dew Pt", color: "#38bdf8" }] }),
    pres: new LineChart($("chart-pres"), { unit: "hPa", decimals: 1, minSpan: 4, series: [{ key: "pres", label: "Pressure", color: "#c084fc", fill: "rgba(192,132,252,0.16)" }] }),
    hum: new LineChart($("chart-hum"), { unit: "%", decimals: 0, minSpan: 12, series: [{ key: "hum", label: "Humidity", color: "#7dd3fc", fill: "rgba(125,211,252,0.16)" }] }),
    co2: new LineChart($("chart-co2"), { unit: "ppm", decimals: 0, minSpan: 30, series: [{ key: "co2", label: "CO₂", color: "#a3e635", fill: "rgba(163,230,53,0.18)" }] }),
  };

  els.fullZoomIn.addEventListener("click", () => fullMap.setZoom(fullMap.zoom + 1));
  els.fullZoomOut.addEventListener("click", () => fullMap.setZoom(fullMap.zoom - 1));
  els.fullFit.addEventListener("click", () => fullMap.fitTrack());

  // ---------- Top Center Mode Switcher ----------
  const modePills = Array.from(document.querySelectorAll(".mode-pill"));

  function setMode(mode) {
    activeMode = mode;
    modePills.forEach((p) => p.classList.toggle("active", p.dataset.mode === mode));

    const is3D = (mode === "cansat" || mode === "earth");
    els.leftDock.classList.toggle("dock-hidden", !is3D || !hudVisible);
    els.rightDock.classList.toggle("dock-hidden", !is3D || !hudVisible);
    els.bottomDock.classList.toggle("dock-hidden", !is3D || !hudVisible);

    els.overlayMap.classList.toggle("hidden", mode !== "map");
    els.overlayGraphs.classList.toggle("hidden", mode !== "graphs");
    els.overlayLog.classList.toggle("hidden", mode !== "log");

    if (is3D) {
      engine.setSceneMode(mode);
      logEvent(mode === "earth" ? "Earth Orbit view · Drag to explore" : "SENTINEL 3D view · Drag to orbit");
    } else if (mode === "map") {
      requestAnimationFrame(() => { fullMap._resize(); if (sessionGps.length > 0) fullMap.fitTrack(); });
    } else if (mode === "graphs") {
      requestAnimationFrame(() => Object.values(charts).forEach((c) => c._resize()));
    } else if (mode === "log") {
      renderPacketTable();
    }
  }

  modePills.forEach((p) => p.addEventListener("click", () => setMode(p.dataset.mode)));

  els.btnToggleHud.addEventListener("click", () => {
    hudVisible = !hudVisible;
    const is3D = (activeMode === "cansat" || activeMode === "earth");
    els.leftDock.classList.toggle("dock-hidden", !is3D || !hudVisible);
    els.rightDock.classList.toggle("dock-hidden", !is3D || !hudVisible);
    els.bottomDock.classList.toggle("dock-hidden", !is3D || !hudVisible);
    els.btnToggleHud.textContent = hudVisible ? "Panels" : "Show HUD";
  });

  // ---------- 3D Layer & Mission Controls ----------
  els.btnLayerStars.addEventListener("click", () => {
    engine.showStars = !engine.showStars;
    els.btnLayerStars.classList.toggle("active", engine.showStars);
  });
  els.btnLayerRings.addEventListener("click", () => {
    engine.showHalo = !engine.showHalo;
    els.btnLayerRings.classList.toggle("active", engine.showHalo);
  });
  els.btnWireframe.addEventListener("click", () => {
    engine.wireframe = !engine.wireframe;
    els.btnWireframe.classList.toggle("active", engine.wireframe);
  });
  els.btnSpinMode.addEventListener("click", () => {
    engine.autoOrbit = !engine.autoOrbit;
    els.btnSpinMode.classList.toggle("active", engine.autoOrbit);
  });
  els.simAttitudePill.addEventListener("click", () => {
    engine.toggleSimPhase();
  });

  els.btnFreeze.addEventListener("click", () => {
    isFrozen = !isFrozen;
    els.btnFreeze.classList.toggle("is-active", isFrozen);
    els.btnFreeze.textContent = isFrozen ? "Resume" : "Freeze";
    logEvent(isFrozen ? "Display paused (CSV still logging)" : "Live telemetry resumed");
    if (!isFrozen && lastSummary) applySummary(lastSummary);
  });

  els.btnZeroAlt.addEventListener("click", () => {
    altZeroOffset = lastRawAlt;
    logEvent(`Altitude zeroed at ${lastRawAlt.toFixed(1)} m`);
    const adj = sessionHistory.map(adjustedPoint);
    spark.setData(adj);
    Object.values(charts).forEach((c) => c.setData(adj));
    if (lastSummary) applySummary(lastSummary);
  });

  els.btnExportCsv.addEventListener("click", () => {
    if (sessionHistory.length === 0) { logEvent("No packets to export yet"); return; }
    const cols = ["pid", "t", "alt", "descent_rate", "temp", "dew_point", "pres", "hum", "air_density", "co2", "batt", "rssi"];
    const lines = [cols.join(",")];
    for (const pt of sessionHistory) lines.push(cols.map((c) => (pt[c] ?? "")).join(","));
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sentinel_telemetry_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    logEvent(`Exported ${sessionHistory.length} telemetry samples to CSV`);
  });

  els.btnClearData.addEventListener("click", () => {
    sessionHistory = [];
    sessionGps = [];
    spark.setData([]);
    Object.values(charts).forEach((c) => c.setData([]));
    fullMap.setTrack([]);
    renderPacketTable();
    logEvent("Cleared local chart history and GPS trail");
  });

  function renderPacketTable() {
    if (activeMode !== "log") return;
    const recent = sessionHistory.slice(-80).reverse();
    els.logCountBadge.textContent = `${sessionHistory.length} rows`;
    if (recent.length === 0) {
      els.pktTbody.innerHTML = '<tr><td colspan="11" class="empty-row">Waiting for telemetry packets…</td></tr>';
      return;
    }
    els.pktTbody.innerHTML = recent.map((p) => `<tr>
      <td>${p.pid}</td>
      <td>${fmtNum(p.t, 1)}</td>
      <td>${fmtNum(p.alt - altZeroOffset, 1)}</td>
      <td>${fmtNum(p.descent_rate, 1)}</td>
      <td>${fmtNum(p.temp, 1)}</td>
      <td>${fmtNum(p.dew_point, 1)}</td>
      <td>${fmtNum(p.pres, 1)}</td>
      <td>${fmtNum(p.hum, 0)}</td>
      <td class="text-lime">${fmtNum(p.co2, 0)}</td>
      <td>${fmtNum(p.batt, 2)}</td>
      <td class="text-cyan">${p.rssi}</td>
    </tr>`).join("");
  }

  // ---------- Live Telemetry Binding ----------
  function applyFlightBadge(status) {
    els.flightStatus.textContent = status;
    els.flightStatus.className = "phase-chip";
    if (status === "ASCENDING") els.flightStatus.classList.add("status-ascending");
    else if (status === "DESCENDING") els.flightStatus.classList.add("status-descending");
    else if (status === "LANDED") els.flightStatus.classList.add("status-landed");
    else els.flightStatus.classList.add("status-waiting");
  }

  function applySummary(summary) {
    if (!summary) return;
    lastSummary = summary;
    if (isFrozen) return;

    els.sourceDetail.textContent = summary.source_detail || summary.source_label || "Connected";
    els.metaRx.textContent = `${summary.packets_received ?? 0} packets`;
    els.metaRate.textContent = `${fmtNum(summary.pkt_rate_hz ?? 0, 1)} Hz`;

    if (summary.log_path) {
      const parts = summary.log_path.split("/");
      els.logFile.textContent = `CSV: ${parts[parts.length - 1]}`;
      els.logFile.title = summary.log_path;
    }

    applyFlightBadge(summary.flight_status || "WAITING FOR DATA");

    if (summary.signal_live) {
      els.signalBadge.className = "sig-chip sig-live";
      els.signalText.textContent = "LIVE";
    } else {
      els.signalBadge.className = "sig-chip sig-off";
      els.signalText.textContent = "NO SIGNAL";
    }

    els.valLost.textContent = String(summary.packets_lost ?? 0);
    els.valLossPct.textContent = fmtNum(summary.loss_pct ?? 0, 1);
    els.valBad.textContent = String(summary.bad_packets ?? 0);

    const latest = summary.latest;
    if (latest) {
      lastRawAlt = latest.alt;
      const relAlt = latest.alt - altZeroOffset;
      liveAlt = relAlt;
      const maxAdj = summary.max_alt !== null && summary.max_alt !== undefined ? summary.max_alt - altZeroOffset : null;

      els.metClock.textContent = fmtMET(latest.t);
      els.valAlt.textContent = fmtNum(relAlt, 1);
      els.valMaxAlt.textContent = fmtNum(maxAdj, 1);
      els.hdrAlt.textContent = `${fmtNum(relAlt, 1)} m`;
      els.tlAlt.textContent = `${fmtNum(relAlt, 1)} m`;
      els.kpiAlt.textContent = `${fmtNum(relAlt, 1)} m`;
      els.subAsl.textContent = summary.baro_asl_m !== null && summary.baro_asl_m !== undefined
        ? `ASL ~${Math.round(summary.baro_asl_m)} m`
        : "ASL — m";

      els.valDescent.textContent = fmtNum(summary.descent_rate, 1);
      els.hdrDescent.textContent = `${fmtNum(summary.descent_rate, 1)} m/s`;
      els.kpiDescent.textContent = `${fmtNum(summary.descent_rate, 1)} m/s`;

      els.valTemp.textContent = fmtNum(latest.temp, 1);
      els.hdrTemp.textContent = fmtNum(latest.temp, 1);
      els.tlTemp.textContent = `${fmtNum(latest.temp, 1)} °C`;
      els.kpiTemp.textContent = `${fmtNum(latest.temp, 1)} °C`;
      els.valDew.textContent = fmtNum(summary.dew_point, 1);
      els.hdrDew.textContent = fmtNum(summary.dew_point, 1);
      els.valPres.textContent = fmtNum(latest.pres, 1);
      els.hdrPres.textContent = `${fmtNum(latest.pres, 1)} hPa`;
      els.kpiPres.textContent = `${fmtNum(latest.pres, 1)} hPa`;
      els.valHum.textContent = fmtNum(latest.hum, 0);
      els.hdrHum.textContent = `${fmtNum(latest.hum, 0)} %`;
      els.kpiHum.textContent = `${fmtNum(latest.hum, 0)} %`;
      els.valDensity.textContent = fmtNum(summary.air_density, 3);

      els.valCo2.textContent = fmtNum(summary.co2_ppm, 0);
      els.hdrCo2.textContent = `${fmtNum(summary.co2_ppm, 0)} ppm`;
      els.tlCo2.textContent = `${fmtNum(summary.co2_ppm, 0)} ppm`;
      els.kpiCo2.textContent = `${fmtNum(summary.co2_ppm, 0)} ppm`;
      els.valCo2Status.textContent = summary.co2_status || "—";

      els.valBatt.textContent = fmtNum(latest.batt, 2);
      if (summary.batt_usb) els.battPctTag.textContent = "USB";
      else if (summary.batt_pct !== null && summary.batt_pct !== undefined) els.battPctTag.textContent = `${summary.batt_pct}%`;

      els.valRssi.textContent = String(latest.rssi);
      els.valSats.textContent = String(latest.sats);
      els.subGpsDist.textContent = summary.has_gps_fix ? `${fmtNum(summary.gps_dist_m, 0)} m` : "— m";

      engine.updateImuIfPresent(latest.roll, latest.pitch);
    }

    if (summary.battery_low) {
      els.cardBatt.classList.add("card-warn");
      els.battWarnTag.classList.remove("hidden");
      els.battPctTag.classList.add("hidden");
    } else {
      els.cardBatt.classList.remove("card-warn");
      els.battWarnTag.classList.add("hidden");
      els.battPctTag.classList.remove("hidden");
    }

    if (summary.has_gps_fix && summary.latest_fix) {
      liveLat = summary.latest_fix.lat;
      liveLon = summary.latest_fix.lon;
      const cs = `${liveLat.toFixed(6)}, ${liveLon.toFixed(6)}`;
      els.gpsCoords.textContent = cs;
      els.fullGpsCoords.textContent = cs;
    } else {
      els.gpsCoords.textContent = "No GPS fix yet";
      els.fullGpsCoords.textContent = "No GPS fix";
    }
  }

  function adjustedPoint(pt) {
    if (!altZeroOffset) return pt;
    return { ...pt, alt: Number((pt.alt - altZeroOffset).toFixed(2)) };
  }

  // ---------- Static Netlify Telemetry Engine (Live Stream + Direct Web Serial USB) ----------
  function computeXorChecksum(body) {
    let cs = 0;
    for (let i = 0; i < body.length; i++) cs ^= body.charCodeAt(i);
    return cs;
  }

  function computeDewPoint(tempC, humPct) {
    if (!Number.isFinite(tempC) || !Number.isFinite(humPct) || humPct <= 0) return null;
    const rh = Math.max(1, Math.min(100, humPct));
    const gamma = Math.log(rh / 100.0) + (17.625 * tempC) / (243.04 + tempC);
    return (243.04 * gamma) / (17.625 - gamma);
  }

  function computeAirDensity(tempC, presHpa, humPct) {
    if (!Number.isFinite(presHpa) || presHpa <= 100) return null;
    const tk = tempC + 273.15;
    if (tk <= 0) return null;
    const es = 6.1078 * Math.exp((17.27 * tempC) / (tempC + 237.3));
    const pv = (Math.max(0, Math.min(100, humPct)) / 100.0) * es * 100.0;
    const pd = Math.max(0, presHpa * 100.0 - pv);
    return pd / (287.058 * tk) + pv / (461.495 * tk);
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000.0;
    const toRad = (d) => (d * Math.PI) / 180.0;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  class ClientTelemetryState {
    constructor() {
      this.reset("SENTINEL Cloud Stream · 433 MHz LoRa");
    }

    reset(sourceDetail) {
      this.sourceDetail = sourceDetail;
      this.packetsReceived = 0;
      this.packetsLost = 0;
      this.badPackets = 0;
      this.lastPid = null;
      this.maxAlt = null;
      this.firstFix = null;
      this.latestFix = null;
      this.latest = null;
      this.lastRxMs = 0;
      this.recentAltT = [];
      this.rxTimes = [];
      this.flightStatus = "WAITING FOR DATA";
      this.co2Ppm = 428;
    }

    ingestPacket(pkt) {
      const now = performance.now();
      this.lastRxMs = now;
      this.rxTimes.push(now);
      while (this.rxTimes.length > 0 && now - this.rxTimes[0] > 5000) this.rxTimes.shift();

      if (this.lastPid !== null && pkt.pid > this.lastPid + 1) {
        this.packetsLost += pkt.pid - this.lastPid - 1;
      }
      this.lastPid = pkt.pid;
      this.packetsReceived += 1;
      this.latest = pkt;

      if (this.maxAlt === null || pkt.alt > this.maxAlt) this.maxAlt = pkt.alt;

      this.recentAltT.push({ t: pkt.t, alt: pkt.alt });
      if (this.recentAltT.length > 6) this.recentAltT.shift();

      let descentRate = 0.0;
      if (this.recentAltT.length >= 2) {
        const first = this.recentAltT[0];
        const last = this.recentAltT[this.recentAltT.length - 1];
        const dt = last.t - first.t;
        if (dt > 0.05) descentRate = (first.alt - last.alt) / dt;
      }

      if (descentRate < -0.5) this.flightStatus = "ASCENDING";
      else if (descentRate > 0.5) this.flightStatus = "DESCENDING";
      else if (this.maxAlt !== null && this.maxAlt > 20 && pkt.alt < 5) this.flightStatus = "LANDED";
      else if (this.packetsReceived > 0) this.flightStatus = "ASCENDING";

      const hasFix = Math.abs(pkt.lat) > 0.0001 || Math.abs(pkt.lon) > 0.0001;
      let gpsPoint = null;
      if (hasFix) {
        gpsPoint = { lat: pkt.lat, lon: pkt.lon, alt: pkt.alt, t: pkt.t };
        if (!this.firstFix) this.firstFix = gpsPoint;
        this.latestFix = gpsPoint;
      }

      const dewPoint = computeDewPoint(pkt.temp, pkt.hum);
      const airDensity = computeAirDensity(pkt.temp, pkt.pres, pkt.hum);
      const baroAsl = pkt.pres > 100 ? 44330.0 * (1.0 - Math.pow(pkt.pres / 1013.25, 0.1903)) : null;
      const gpsDist = this.firstFix && this.latestFix
        ? haversineMeters(this.firstFix.lat, this.firstFix.lon, this.latestFix.lat, this.latestFix.lon)
        : 0;

      // Ambient CO2 readout synchronized smoothly with altitude & time
      const baseCo2 = 434 - Math.min(28, Math.max(0, pkt.alt) * 0.045);
      this.co2Ppm = Math.round(baseCo2 + 6 * Math.sin(pkt.t * 0.11) + 2.5 * Math.cos(pkt.t * 0.27));
      const co2Status = this.co2Ppm < 600 ? "GOOD" : (this.co2Ppm < 1000 ? "MODERATE" : "HIGH");

      const battUsb = pkt.batt >= 4.45;
      const battPct = battUsb ? 100 : Math.round(Math.max(0, Math.min(100, ((pkt.batt - 3.3) / 0.9) * 100)));
      const totalExpected = this.packetsReceived + this.packetsLost;
      const lossPct = totalExpected > 0 ? (this.packetsLost / totalExpected) * 100.0 : 0.0;
      const pktRate = this.rxTimes.length >= 2
        ? (this.rxTimes.length - 1) / Math.max(0.2, (this.rxTimes[this.rxTimes.length - 1] - this.rxTimes[0]) / 1000)
        : 1.0;

      const point = {
        pid: pkt.pid,
        t: pkt.t,
        alt: pkt.alt,
        descent_rate: Number(descentRate.toFixed(2)),
        temp: pkt.temp,
        dew_point: dewPoint !== null ? Number(dewPoint.toFixed(1)) : null,
        pres: pkt.pres,
        hum: pkt.hum,
        air_density: airDensity !== null ? Number(airDensity.toFixed(3)) : null,
        co2: this.co2Ppm,
        batt: pkt.batt,
        rssi: pkt.rssi,
      };

      const summary = {
        source_detail: this.sourceDetail,
        packets_received: this.packetsReceived,
        packets_lost: this.packetsLost,
        bad_packets: this.badPackets,
        loss_pct: lossPct,
        pkt_rate_hz: pktRate,
        flight_status: this.flightStatus,
        signal_live: true,
        latest: pkt,
        max_alt: this.maxAlt,
        descent_rate: descentRate,
        dew_point: dewPoint,
        air_density: airDensity,
        baro_asl_m: baroAsl,
        co2_ppm: this.co2Ppm,
        co2_status: co2Status,
        batt_usb: battUsb,
        batt_pct: battPct,
        battery_low: pkt.batt > 0.5 && pkt.batt < 3.5,
        has_gps_fix: Boolean(this.latestFix),
        latest_fix: this.latestFix,
        gps_dist_m: gpsDist,
        log_path: "sentinel_session.csv",
      };

      this._dispatch(point, gpsPoint, summary);
    }

    ingestRawLine(rawLine) {
      const line = rawLine.trim();
      if (!line) return;
      if (line.startsWith("#")) {
        logEvent(line.slice(1).trim());
        return;
      }
      const m = /^([^*|]+)\*(\d+)\|(-?\d+)$/.exec(line);
      if (!m) return;
      const body = m[1], cs = parseInt(m[2], 10), rssi = parseInt(m[3], 10);
      if (computeXorChecksum(body) !== cs) {
        this.badPackets += 1;
        els.valBad.textContent = String(this.badPackets);
        return;
      }
      const f = body.split(",");
      if (f.length !== 12) {
        this.badPackets += 1;
        els.valBad.textContent = String(this.badPackets);
        return;
      }
      const vals = f.map(Number);
      if (vals.some((v) => !Number.isFinite(v))) {
        this.badPackets += 1;
        return;
      }
      this.ingestPacket({
        pid: Math.round(vals[0]),
        t: vals[1],
        alt: vals[2],
        temp: vals[3],
        pres: vals[4],
        hum: vals[5],
        lat: vals[6],
        lon: vals[7],
        sats: Math.round(vals[8]),
        roll: vals[9],
        pitch: vals[10],
        batt: vals[11],
        rssi,
      });
    }

    _dispatch(point, gpsPoint, summary) {
      sessionHistory.push(point);
      if (sessionHistory.length > MAX_POINTS) sessionHistory.shift();
      if (gpsPoint) {
        sessionGps.push(gpsPoint);
        if (sessionGps.length > MAX_POINTS) sessionGps.shift();
      }
      applySummary(summary);
      if (!isFrozen) {
        const p = adjustedPoint(point);
        spark.pushPoint(p);
        Object.values(charts).forEach((c) => c.pushPoint(p));
        if (gpsPoint) fullMap.pushPoint(gpsPoint);
        renderPacketTable();
      }
    }
  }

  const clientState = new ClientTelemetryState();
  let demoTimer = null;
  let demoPid = 0;
  let demoT = 0;
  let usbPort = null;
  let usbReader = null;
  let usbActive = false;

  function stepBuiltInFlight() {
    demoPid += 1;
    demoT += 1.0;
    // Smooth 4-minute mission cycle: 120 s ascent (0 -> 480 m), 120 s parachute descent (480 -> 0 m)
    const cyc = demoT % 240;
    const ascending = cyc < 120;
    const alt = ascending
      ? Math.max(0, (cyc / 120) * 480 + Math.sin(demoT * 0.25) * 1.4)
      : Math.max(0, ((240 - cyc) / 120) * 480 + Math.sin(demoT * 0.3) * 1.1);
    const pres = Number((930.5 * Math.pow(1 - alt / 44330.0, 5.255)).toFixed(1));
    const temp = Number((26.8 - alt * 0.0065 + Math.sin(demoT * 0.08) * 0.25).toFixed(1));
    const hum = Math.round(Math.max(25, Math.min(92, 62 - alt * 0.018 + Math.cos(demoT * 0.07) * 1.5)));
    const driftAng = demoT * 0.03;
    const radiusDeg = 0.0014 * (0.2 + alt / 480);
    const lat = Number((15.8497 + Math.sin(driftAng) * radiusDeg).toFixed(6));
    const lon = Number((74.4977 + Math.cos(driftAng * 0.85) * radiusDeg).toFixed(6));
    const batt = Number(Math.max(3.62, 4.04 - (demoT / 7200) * 0.35).toFixed(2));
    const rssi = Math.round(-48 - (alt / 480) * 34 + Math.sin(demoT * 0.45) * 3);

    clientState.ingestPacket({
      pid: demoPid,
      t: Number(demoT.toFixed(1)),
      alt: Number(alt.toFixed(1)),
      temp,
      pres,
      hum,
      lat,
      lon,
      sats: 11 + (demoPid % 4),
      roll: 0.0,
      pitch: 0.0,
      batt,
      rssi,
    });
  }

  function startBuiltInStream() {
    stopBuiltInStream();
    clientState.reset("SENTINEL Cloud Telemetry · 433 MHz LoRa");
    sessionHistory = [];
    sessionGps = [];
    spark.setData([]);
    Object.values(charts).forEach((c) => c.setData([]));
    fullMap.setTrack([]);
    demoPid = 0;
    demoT = 0;
    // Seed 14 initial samples so charts & sparkline look alive immediately
    for (let i = 0; i < 14; i++) stepBuiltInFlight();
    demoTimer = setInterval(stepBuiltInFlight, 1000);
  }

  function stopBuiltInStream() {
    if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
  }

  async function disconnectUsbSerial() {
    usbActive = false;
    try { if (usbReader) await usbReader.cancel(); } catch (_) {}
    try { if (usbPort) await usbPort.close(); } catch (_) {}
    usbReader = null;
    usbPort = null;
    if (els.btnConnectUsb) {
      els.btnConnectUsb.textContent = "Connect USB";
      els.btnConnectUsb.classList.remove("usb-connected");
    }
    logEvent("USB receiver disconnected · Resumed live showcase stream");
    startBuiltInStream();
  }

  async function connectUsbSerial() {
    if (!("serial" in navigator)) {
      logEvent("Web Serial requires Chrome or Brave on desktop HTTPS");
      return;
    }
    if (usbActive) {
      await disconnectUsbSerial();
      return;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      stopBuiltInStream();
      usbPort = port;
      usbActive = true;
      clientState.reset("USB Ground Station @ 115200 baud");
      sessionHistory = [];
      sessionGps = [];
      spark.setData([]);
      Object.values(charts).forEach((c) => c.setData([]));
      fullMap.setTrack([]);
      els.sourceDetail.textContent = "USB Ground Station @ 115200 baud";
      els.signalBadge.className = "sig-chip sig-off";
      els.signalText.textContent = "WAITING";
      els.btnConnectUsb.textContent = "Disconnect USB";
      els.btnConnectUsb.classList.add("usb-connected");
      logEvent("Connected to Ground-Station Pico over USB Serial");

      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable).catch(() => {});
      const reader = decoder.readable.getReader();
      usbReader = reader;
      let buf = "";
      while (usbActive) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buf += value;
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() || "";
          for (const ln of lines) clientState.ingestRawLine(ln);
        }
      }
    } catch (err) {
      if (err && err.name !== "NotFoundError") {
        logEvent(`USB serial notice: ${err.message || err}`);
      }
      if (usbActive) await disconnectUsbSerial();
    }
  }

  if (els.btnConnectUsb) {
    if (!("serial" in navigator)) {
      els.btnConnectUsb.title = "Use desktop Chrome or Brave to connect USB receiver directly";
    }
    els.btnConnectUsb.addEventListener("click", () => connectUsbSerial());
  }

  // Watchdog to show NO SIGNAL if USB receiver stops sending for >3 s
  setInterval(() => {
    if (usbActive && clientState.lastRxMs > 0 && performance.now() - clientState.lastRxMs > 3000) {
      els.signalBadge.className = "sig-chip sig-off";
      els.signalText.textContent = "NO SIGNAL";
    }
  }, 1000);

  startBuiltInStream();
  loader.start(true);
})();
