(() => {
  "use strict";

  const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwuT9M10_LdHxmJ_3sxKy719NGw2cWW-7mwIm5ewZWtug-v1e2AyackI_vrUX0zfuJt9A/exec";
  const AUTO_SEND_DELAY_MS = 10 * 60 * 1000;

  const STORAGE_KEYS = {
    MODE: "ABSEN_MODE_V1",
    MASTER: "ABSEN_MASTER_SISWA_V1",
    LOGS: "ABSEN_LOGS_V1",
    QUEUE: "ABSEN_QUEUE_V1",
    FACE_DB: "ABSEN_FACE_DB_V1",
    EXTRA_SHEETS: "ABSEN_EXTRA_SHEETS_V1"
  };

  const FOTO_CONFIG = {
    folder: "foto",
    fallback: "foto/default-gray.svg",
    kelasBinaan: new Set(["XII B2"])
  };

  const KEGIATAN_DEFAULT = [
    "PIKET HARIAN",
    "MATEMATIKA",
    "SHALAT DZUHUR",
    "SHALAT ASHAR",
    "LITERASI"
  ];

  const SHEET_MAP_TOTAL = {
    "PIKET HARIAN": "TOTALPiket",
    "MATEMATIKA": "TOTALMtk",
    "SHALAT DZUHUR": "TOTALShalatDzuhur",
    "SHALAT ASHAR": "TOTALShalatAshar"
  };

  const state = {
    mode: loadMode(),
    master: loadJson(STORAGE_KEYS.MASTER, []),
    logs: loadJson(STORAGE_KEYS.LOGS, []),
    queue: loadJson(STORAGE_KEYS.QUEUE, []),
    faceDb: loadJson(STORAGE_KEYS.FACE_DB, {}),
    extraSheets: loadJson(STORAGE_KEYS.EXTRA_SHEETS, null),
    scanning: false,
    stream: null,
    qrScanner: null,
    faceLoopId: null,
    faceModelsLoaded: false,
    faceModelsLoading: false,
    cooldownMap: new Map(),
    toastTimer: null,
    autoSendTimer: null,
    autoSendTargetTime: null,
    isSendingSheets: false
  };

  const el = {};

  function loadMode() {
    const saved = localStorage.getItem(STORAGE_KEYS.MODE);
    return saved === "face" ? "face" : "qr";
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      console.warn("Gagal simpan storage:", key, err);
    }
  }

  function injectPopupStyles() {
    if (document.getElementById("customPopupStyle")) return;
    const style = document.createElement("style");
    style.id = "customPopupStyle";
    style.textContent = `
      .cp-overlay {
        position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55);
        backdrop-filter: blur(4px); display: flex; align-items: center;
        justify-content: center; z-index: 99999; padding: 16px;
      }
      .cp-box {
        background: #ffffff; border-radius: 20px; width: 100%; max-width: 340px;
        padding: 22px 20px 18px; text-align: center;
        box-shadow: 0 20px 40px rgba(0,0,0,0.22);
      }
      .cp-icon {
        width: 54px; height: 54px; border-radius: 50%; margin: 0 auto 12px;
        display: flex; align-items: center; justify-content: center;
        font-size: 26px; font-weight: 800; color: #fff;
      }
      .cp-icon.info { background: linear-gradient(135deg, #0ea5e9, #2563eb); }
      .cp-icon.success { background: linear-gradient(135deg, #22c55e, #16a34a); }
      .cp-icon.warn { background: linear-gradient(135deg, #f43f5e, #dc2626); }
      .cp-title { font-size: 1.06rem; font-weight: 800; color: #0f172a; margin: 0 0 8px; }
      .cp-msg { font-size: 0.9rem; color: #475569; line-height: 1.48; margin: 0 0 18px; white-space: pre-line; }
      .cp-btns { display: flex; gap: 10px; justify-content: center; }
      .cp-btn { flex: 1; border: none; border-radius: 12px; padding: 11px 14px; font-size: 0.9rem; font-weight: 700; color: #fff; cursor: pointer; }
      .cp-btn-blue { background: linear-gradient(135deg, #2563eb, #1d4ed8); }
      .cp-btn-red { background: linear-gradient(135deg, #ef4444, #dc2626); }
    `;
    document.head.appendChild(style);
  }

  function showPopup({ title = "Informasi", message = "", type = "info", okText = "Oke", cancelText = null }) {
    injectPopupStyles();
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "cp-overlay";
      const iconSymbol = type === "success" ? "✓" : (type === "warn" ? "!" : "i");
      overlay.innerHTML = `
        <div class="cp-box">
          <div class="cp-icon ${type}">${iconSymbol}</div>
          <h3 class="cp-title">${title}</h3>
          <p class="cp-msg">${message}</p>
          <div class="cp-btns">
            ${cancelText ? `<button type="button" class="cp-btn cp-btn-red" data-act="cancel">${cancelText}</button>` : ""}
            <button type="button" class="cp-btn cp-btn-blue" data-act="ok">${okText}</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      const close = (val) => { overlay.remove(); resolve(val); };
      overlay.querySelector('[data-act="ok"]').addEventListener("click", () => close(true));
      const cancelBtn = overlay.querySelector('[data-act="cancel"]');
      if (cancelBtn) cancelBtn.addEventListener("click", () => close(false));
    });
  }

  function cacheDom() {
    const ids = [
      "splash-screen",
      "btnSwitchMode", "switchModeIcon", "switchModeLabel", "modeSubtitle", "aiStatusBadge",
      "selectKegiatan", "selectKelas", "btnInfo", "qrReaderContainer", "faceVideo", "faceOverlay",
      "idlePlaceholder", "qrIdleGraphic", "faceIdleGraphic", "cameraSelect", "btnToggleScan",
      "btnScanImage", "fileScanInput", "scanStatusBox", "btnInputManual", "btnKirimAntrean",
      "btnOpenBelum", "btnOpenData", "btnOpenRekap",
      "modalData", "modalRekap", "modalBelum", "modalManual",
      "csvMasterInput", "faceBulkPanel", "faceBulkInput", "backupSectionTitle",
      "btnDataLihatRekap", "btnDataExportExcel", "btnBackupJson", "btnRestoreJson", "restoreJsonInput",
      "btnClearCache", "addSiswaNisn", "addSiswaNama", "addSiswaKelas", "btnAddSiswa",
      "editDataKelasSelect", "editDataList",
      "btnRekapExportExcel", "btnResetHariIni", "rekapKelasFilter", "rekapSearchInput", "rekapListContainer",
      "belumMetaInfo", "belumListContainer",
      "manualKegiatanSelect", "manualKelasSelect", "manualRowsContainer", "btnSimpanManualSemua",
      "popupNotif", "notifFoto", "notifNama", "notifMeta"
    ];
    ids.forEach((id) => {
      el[id] = document.getElementById(id);
    });
  }

  function hideSplashScreen() {
    const splash = el["splash-screen"];
    if (!splash) return;
    setTimeout(() => splash.classList.add("hide"), 900);
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function nowTime() {
    return new Date().toTimeString().slice(0, 8);
  }

  function bulanIndo(dateObj = new Date()) {
    const list = [
      "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ];
    return list[dateObj.getMonth()];
  }

  function sanitizeSheetName(name, fallback = "SHEET") {
    const cleaned = String(name || fallback).replace(/[\\/?*[\]:]/g, "").trim();
    return (cleaned || fallback).slice(0, 31);
  }

  function toTotalSheetName(kegiatan) {
    const upper = String(kegiatan || "").trim().toUpperCase();
    if (SHEET_MAP_TOTAL[kegiatan]) return SHEET_MAP_TOTAL[kegiatan];
    const compact = upper
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .split("_")
      .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
      .join("");
    return sanitizeSheetName(`TOTAL${compact || "Kegiatan"}`, "TOTALKegiatan");
  }

  function getStudentFotoCandidates(student) {
    const nisn = String(student?.nisn || "").trim();
    const kelas = String(student?.kelas || "").trim().toUpperCase();
    if (!nisn || !FOTO_CONFIG.kelasBinaan.has(kelas)) {
      return [FOTO_CONFIG.fallback];
    }
    return [
      `${FOTO_CONFIG.folder}/${nisn}.jpg`,
      `${FOTO_CONFIG.folder}/${nisn}.png`,
      FOTO_CONFIG.fallback
    ];
  }

  function showToast(student, statusText, metode) {
    const candidates = getStudentFotoCandidates(student);
    let idx = 0;

    el.notifFoto.onerror = () => {
      idx += 1;
      if (idx < candidates.length) {
        el.notifFoto.src = candidates[idx];
      } else {
        el.notifFoto.onerror = null;
        el.notifFoto.src = FOTO_CONFIG.fallback;
      }
    };

    el.notifFoto.src = candidates[0];
    el.notifNama.textContent = student?.nama || student?.nisn || "Siswa";
    el.notifMeta.textContent = `${student?.kelas || "-"} • ${statusText} (${metode})`;
    el.popupNotif.classList.remove("hidden");

    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.popupNotif.classList.add("hidden"), 2800);
  }

  function setStatus(msg) {
    el.scanStatusBox.textContent = msg;
  }

  function stopAutoSendTimer() {
    if (state.autoSendTimer) {
      clearInterval(state.autoSendTimer);
      state.autoSendTimer = null;
    }
    state.autoSendTargetTime = null;
  }

  function startAutoSendTimer() {
    stopAutoSendTimer();
    if (!state.queue.length) return;
    state.autoSendTargetTime = Date.now() + AUTO_SEND_DELAY_MS;
    state.autoSendTimer = setInterval(() => {
      if (Date.now() >= state.autoSendTargetTime) {
        stopAutoSendTimer();
        kirimKeAppsScript(true);
      }
    }, 1000);
  }

  async function syncMasterFromAppsScript() {
    if (!APPS_SCRIPT_URL) return;
    try {
      const res = await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "getDaftarSiswa" })
      });
      const json = await res.json();
      const serverList = Array.isArray(json.data) ? json.data : [];
      if (!serverList.length) return;

      const oldMap = new Map(state.master.map((s) => [String(s.nisn).trim(), s]));
      state.master = serverList
        .filter((s) => s && s.nisn)
        .map((s) => {
          const nisn = String(s.nisn).trim();
          const old = oldMap.get(nisn);
          return {
            nisn,
            nama: String(s.nama || old?.nama || "").trim().toUpperCase(),
            kelas: String(s.kelas || old?.kelas || "").trim().toUpperCase(),
            jk: String(s.jk || old?.jk || "").trim().toUpperCase(),
            agama: String(s.agama || old?.agama || "").trim().toUpperCase()
          };
        });

      saveJson(STORAGE_KEYS.MASTER, state.master);
      populateClassSelects();
      refreshCounters();
    } catch {
      // tetap pakai master lokal jika offline
    }
  }

  async function kirimKeAppsScript(isAuto = false) {
    if (state.isSendingSheets) return;
    if (!state.queue.length) {
      if (!isAuto) {
        await showPopup({ title: "Antrean Kosong", message: "Belum ada data absen baru untuk dikirim.", type: "info" });
      }
      return;
    }

    if (!isAuto) {
      const yakin = await showPopup({
        title: "Kirim ke Google Sheets?",
        message: `Kirim ${state.queue.length} data absen ke Google Sheets (HASIL ABSEN) & lanjutkan ke Fonnte?`,
        type: "info",
        okText: "Kirim",
        cancelText: "Batal"
      });
      if (!yakin) return;
    }

    stopAutoSendTimer();
    state.isSendingSheets = true;
    const prevLabel = el.btnKirimAntrean.textContent;
    el.btnKirimAntrean.disabled = true;
    el.btnKirimAntrean.textContent = "MENGIRIM...";
    setStatus(isAuto ? "Auto-kirim ke Google Sheets..." : "Mengirim ke Google Sheets...");

    const sorted = [...state.queue].sort((a, b) =>
      `${a.tanggal || ""} ${a.jam || ""}`.localeCompare(`${b.tanggal || ""} ${b.jam || ""}`)
    );

    const perKegiatan = {};
    sorted.forEach((a) => {
      const keg = a.kegiatan || "PIKET HARIAN";
      if (!perKegiatan[keg]) perKegiatan[keg] = [];
      perKegiatan[keg].push({
        nisn: String(a.nisn).trim(),
        keterangan: String(a.status || "HADIR").toUpperCase(),
        jam: String(a.jam || "").trim()
      });
    });

    try {
      const laporan = [];
      for (const keg of Object.keys(perKegiatan)) {
        const res = await fetch(APPS_SCRIPT_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "simpanAbsenMassal",
            payload: { kegiatan: keg, items: perKegiatan[keg] }
          })
        });
        const result = await res.json();
        laporan.push(`${keg}: ${result.message || result.status || "OK"}`);
      }

      state.queue = [];
      saveJson(STORAGE_KEYS.QUEUE, state.queue);
      refreshCounters();
      setStatus("Terkirim ke Google Sheets ✓");

      if (!isAuto) {
        await showPopup({ title: "Berhasil Dikirim!", message: laporan.join("\n"), type: "success" });
      }
    } catch (err) {
      setStatus("Gagal kirim ke Apps Script (antrean aman di HP).");
      if (!isAuto) {
        await showPopup({
          title: "Gagal Mengirim",
          message: `Antrean lokal tetap aman.\nDetail: ${err.message || err}`,
          type: "warn"
        });
      }
    } finally {
      state.isSendingSheets = false;
      el.btnKirimAntrean.disabled = false;
      el.btnKirimAntrean.textContent = prevLabel;
      refreshCounters();
    }
  }

  async function stopAllCameras(triggerTimer = false) {
    state.scanning = false;
    el.btnToggleScan.textContent = "Start Scanning";

    if (state.faceLoopId) {
      cancelAnimationFrame(state.faceLoopId);
      state.faceLoopId = null;
    }

    if (state.qrScanner && typeof state.qrScanner.stop === "function") {
      try { await state.qrScanner.stop(); } catch {}
      try { await state.qrScanner.clear(); } catch {}
      state.qrScanner = null;
    }

    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }

    el.faceVideo.srcObject = null;
    el.faceVideo.classList.add("hidden");
    el.faceOverlay.classList.add("hidden");
    el.qrReaderContainer.classList.add("hidden");
    el.idlePlaceholder.classList.remove("hidden");

    if (triggerTimer) {
      startAutoSendTimer();
    }
  }

  async function enumerateCameras(preferFacing) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === "videoinput");
      el.cameraSelect.innerHTML = "";
      if (!cams.length) {
        el.cameraSelect.innerHTML = `<option value="">Kamera tidak terdeteksi</option>`;
        return;
      }
      cams.forEach((cam, idx) => {
        const opt = document.createElement("option");
        opt.value = cam.deviceId;
        opt.textContent = cam.label || `camera ${idx}`;
        el.cameraSelect.appendChild(opt);
      });
      const target = cams.find((c) => {
        const l = (c.label || "").toLowerCase();
        return preferFacing === "front"
          ? l.includes("front") || l.includes("user") || l.includes("depan")
          : l.includes("back") || l.includes("environment") || l.includes("belakang");
      });
      if (target) el.cameraSelect.value = target.deviceId;
    } catch {}
  }

  async function ensureScript(src) {
    if (document.querySelector(`script[src="${src}"]`)) return;
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  async function ensureFaceModelsLazy() {
    if (state.faceModelsLoaded || state.faceModelsLoading) return;
    state.faceModelsLoading = true;
    el.aiStatusBadge.textContent = "Memuat model AI...";
    el.aiStatusBadge.classList.remove("hidden");

    try {
      if (!window.faceapi) {
        await ensureScript("https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js");
      }
      const modelUrl = "https://justadudewhohacks.github.io/face-api.js/models";
      await Promise.all([
        window.faceapi.nets.tinyFaceDetector.loadFromUri(modelUrl),
        window.faceapi.nets.faceLandmark68Net.loadFromUri(modelUrl),
        window.faceapi.nets.faceRecognitionNet.loadFromUri(modelUrl)
      ]);
      state.faceModelsLoaded = true;
      el.aiStatusBadge.textContent = "Model AI siap";
      setTimeout(() => el.aiStatusBadge.classList.add("hidden"), 2200);
    } catch {
      el.aiStatusBadge.textContent = "Model AI gagal dimuat";
    } finally {
      state.faceModelsLoading = false;
    }
  }

  async function applyMode(nextMode, { fromSwitch = false } = {}) {
    if (fromSwitch) await stopAllCameras(false);
    state.mode = nextMode === "face" ? "face" : "qr";
    localStorage.setItem(STORAGE_KEYS.MODE, state.mode);
    document.body.dataset.mode = state.mode;

    const isFace = state.mode === "face";
    el.modeSubtitle.textContent = isFace ? "(FACE ID)" : "(BARCODE)";
    el.switchModeIcon.textContent = isFace ? "▦" : "☺";
    el.switchModeLabel.textContent = isFace ? "QR" : "FACE-ID";

    el.qrIdleGraphic.classList.toggle("hidden", isFace);
    el.faceIdleGraphic.classList.toggle("hidden", !isFace);
    el.faceBulkPanel.classList.toggle("hidden", !isFace);
    el.backupSectionTitle.textContent = isFace
      ? "3. Rekap Excel, Lihat Rekapan & Backup Wajah"
      : "3. Rekap Excel, Lihat Rekapan & Backup Data";

    await enumerateCameras(isFace ? "front" : "back");
    if (isFace) ensureFaceModelsLazy();
    else el.aiStatusBadge.classList.add("hidden");
  }

  function findStudentByNisn(nisnRaw) {
    const nisn = String(nisnRaw || "").trim();
    return state.master.find((s) => String(s.nisn).trim() === nisn) || null;
  }

  function recordAttendance(nisnRaw, status = "HADIR", kegiatanOverride = null, metodeOverride = null) {
    const nisn = String(nisnRaw || "").trim();
    if (!nisn) return false;

    const kegiatan = kegiatanOverride || el.selectKegiatan.value;
    const metode = metodeOverride || (state.mode === "face" ? "FACE-ID" : "QR");
    const tanggal = todayIso();
    const jam = nowTime();
    const bulan = bulanIndo();

    const student = findStudentByNisn(nisn) || {
      nisn,
      nama: `NISN ${nisn}`,
      kelas: el.selectKelas.value === "SEMUA" ? "-" : el.selectKelas.value
    };

    const dedupKey = `${tanggal}|${kegiatan}|${nisn}`;
    const entry = {
      dedupKey,
      tanggal,
      jam,
      nisn: student.nisn,
      nama: student.nama,
      kelas: student.kelas,
      kegiatan,
      status,
      bulan,
      metode
    };

    const idx = state.logs.findIndex((r) => r.dedupKey === dedupKey);
    if (idx >= 0) state.logs[idx] = entry;
    else state.logs.push(entry);

    const qIdx = state.queue.findIndex((q) => q.dedupKey === dedupKey);
    if (qIdx >= 0) state.queue[qIdx] = entry;
    else state.queue.push(entry);

    saveJson(STORAGE_KEYS.LOGS, state.logs);
    saveJson(STORAGE_KEYS.QUEUE, state.queue);

    setStatus(`${student.nama} (${student.kelas}) • ${status}`);
    showToast(student, status, metode);
    refreshCounters();
    return true;
  }

  async function startScanning() {
    if (state.scanning) {
      await stopAllCameras(true);
      return;
    }

    stopAutoSendTimer();
    const deviceId = el.cameraSelect.value || undefined;
    el.idlePlaceholder.classList.add("hidden");

    if (state.mode === "qr") {
      try {
        if (!window.Html5Qrcode) {
          await ensureScript("https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js");
        }
        el.qrReaderContainer.classList.remove("hidden");
        state.qrScanner = new window.Html5Qrcode("qrReaderContainer");
        const cameraArg = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" };
        await state.qrScanner.start(
          cameraArg,
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            const nisn = String(decodedText || "").trim();
            const now = Date.now();
            if ((state.cooldownMap.get(nisn) || 0) + 2500 > now) return;
            state.cooldownMap.set(nisn, now);
            recordAttendance(nisn, "HADIR", null, "QR");
          },
          () => {}
        );
        state.scanning = true;
        el.btnToggleScan.textContent = "Stop Scanning";
        setStatus("Kamera QR aktif...");
      } catch (err) {
        await stopAllCameras(false);
        setStatus(`Gagal buka kamera QR: ${err?.message || "izin ditolak"}`);
      }
      return;
    }

    await ensureFaceModelsLazy();
    try {
      const constraints = {
        video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" },
        audio: false
      };
      state.stream = await navigator.mediaDevices.getUserMedia(constraints);
      el.faceVideo.srcObject = state.stream;
      el.faceVideo.classList.remove("hidden");
      el.faceOverlay.classList.remove("hidden");
      await el.faceVideo.play();

      state.scanning = true;
      el.btnToggleScan.textContent = "Stop Scanning";
      setStatus("Kamera Face-ID aktif...");
      runFaceLoop();
    } catch (err) {
      await stopAllCameras(false);
      setStatus(`Gagal buka kamera Face-ID: ${err?.message || "izin ditolak"}`);
    }
  }

  async function runFaceLoop() {
    if (!state.scanning || state.mode !== "face") return;
    if (state.faceModelsLoaded && window.faceapi && el.faceVideo.readyState >= 2) {
      const labeledEntries = Object.entries(state.faceDb);
      if (labeledEntries.length) {
        try {
          const det = await window.faceapi
            .detectSingleFace(el.faceVideo, new window.faceapi.TinyFaceDetectorOptions())
            .withFaceLandmarks()
            .withFaceDescriptor();
          if (det) {
            let bestNisn = null;
            let bestDist = 0.55;
            for (const [nisn, descArr] of labeledEntries) {
              const dist = window.faceapi.euclideanDistance(det.descriptor, new Float32Array(descArr));
              if (dist < bestDist) { bestDist = dist; bestNisn = nisn; }
            }
            if (bestNisn) {
              const now = Date.now();
              if ((state.cooldownMap.get(bestNisn) || 0) + 3500 < now) {
                state.cooldownMap.set(bestNisn, now);
                recordAttendance(bestNisn, "HADIR", null, "FACE-ID");
              }
            }
          }
        } catch {}
      }
    }
    state.faceLoopId = requestAnimationFrame(runFaceLoop);
  }

  function populateClassSelects() {
    const classes = [...new Set(state.master.map((s) => String(s.kelas || "").trim()).filter(Boolean))].sort();
    const buildOpts = (selectEl, includeSemua) => {
      const prev = selectEl.value;
      selectEl.innerHTML = includeSemua
        ? `<option value="SEMUA">Semua Kelas</option>`
        : `<option value="">-- Pilih Kelas --</option>`;
      classes.forEach((cls) => {
        const opt = document.createElement("option");
        opt.value = cls;
        opt.textContent = cls;
        selectEl.appendChild(opt);
      });
      if ([...selectEl.options].some((o) => o.value === prev)) selectEl.value = prev;
    };

    buildOpts(el.selectKelas, true);
    buildOpts(el.editDataKelasSelect, false);
    buildOpts(el.rekapKelasFilter, false);
    buildOpts(el.manualKelasSelect, false);

    el.manualKegiatanSelect.innerHTML = "";
    KEGIATAN_DEFAULT.forEach((k) => {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = k;
      el.manualKegiatanSelect.appendChild(opt);
    });
    el.manualKegiatanSelect.value = el.selectKegiatan.value;
  }

  function refreshCounters() {
    const kegiatan = el.selectKegiatan.value;
    const kelas = el.selectKelas.value;
    const today = todayIso();

    const pool = kelas === "SEMUA" ? state.master : state.master.filter((s) => s.kelas === kelas);
    const todayLogs = state.logs.filter((r) => r.tanggal === today && r.kegiatan === kegiatan);
    const doneSet = new Set(todayLogs.filter((r) => kelas === "SEMUA" || r.kelas === kelas).map((r) => String(r.nisn)));

    const belumCount = Math.max(0, pool.length - doneSet.size);
    const rekapCount = todayLogs.filter((r) => kelas === "SEMUA" || r.kelas === kelas).length;

    el.btnOpenBelum.textContent = `Belum (${belumCount})`;
    el.btnOpenRekap.textContent = `Rekap (${rekapCount})`;
    el.btnKirimAntrean.textContent = state.queue.length ? `KIRIM (${state.queue.length})` : "KIRIM";
  }

  function openModal(id) {
    const modal = el[id];
    if (!modal) return;
    modal.classList.remove("hidden");
    if (id === "modalBelum") renderBelumList();
    if (id === "modalRekap") renderRekapList();
    if (id === "modalManual") renderManualRows();
    if (id === "modalData") renderEditDataList();
  }

  function closeModal(id) {
    if (el[id]) el[id].classList.add("hidden");
  }

  function renderEditDataList() {
    const kelas = el.editDataKelasSelect.value;
    if (!kelas) {
      el.editDataList.innerHTML = `<p class="empty-note">Pilih kelas terlebih dahulu.</p>`;
      return;
    }
    const list = state.master.filter((s) => s.kelas === kelas);
    if (!list.length) {
      el.editDataList.innerHTML = `<p class="empty-note">Tidak ada siswa di kelas ${kelas}.</p>`;
      return;
    }
    el.editDataList.innerHTML = list.map((s) => `
      <div class="panel-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
        <div><strong>${s.nama}</strong><br/><small>${s.nisn} • ${s.kelas}</small></div>
        <button type="button" class="btn-red" data-del-nisn="${s.nisn}">Hapus</button>
      </div>
    `).join("");
  }

  function renderBelumList() {
    const kegiatan = el.selectKegiatan.value;
    const kelas = el.selectKelas.value;
    const today = todayIso();
    el.belumMetaInfo.textContent = `Kegiatan: ${kegiatan} | Kelas: ${kelas === "SEMUA" ? "Semua Kelas" : kelas}`;

    const doneSet = new Set(state.logs.filter((r) => r.tanggal === today && r.kegiatan === kegiatan).map((r) => String(r.nisn)));
    const list = state.master.filter((s) => (kelas === "SEMUA" || s.kelas === kelas) && !doneSet.has(String(s.nisn)));

    if (!list.length) {
      el.belumListContainer.innerHTML = `<p class="empty-note">Semua siswa sudah absen.</p>`;
      return;
    }
    el.belumListContainer.innerHTML = list.map((s) => `
      <div class="panel-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div><strong>${s.nama}</strong><br/><small>${s.nisn} • ${s.kelas}</small></div>
        <button type="button" class="btn-green" data-mark-hadir="${s.nisn}">Hadir</button>
      </div>
    `).join("");
  }

  function renderRekapList() {
    const kelas = el.rekapKelasFilter.value;
    const q = (el.rekapSearchInput.value || "").trim().toLowerCase();
    const today = todayIso();

    if (!kelas) {
      el.rekapListContainer.innerHTML = `<p class="empty-note">Pilih kelas terlebih dahulu untuk menampilkan data rekap.</p>`;
      return;
    }
    const rows = state.logs.filter((r) => r.tanggal === today && r.kelas === kelas && (!q || String(r.nama).toLowerCase().includes(q) || String(r.nisn).includes(q)));
    if (!rows.length) {
      el.rekapListContainer.innerHTML = `<p class="empty-note">Belum ada data rekap hari ini untuk kelas ${kelas}.</p>`;
      return;
    }
    el.rekapListContainer.innerHTML = rows.map((r) => `
      <div class="panel-box" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div><strong>${r.nama}</strong> (${r.kegiatan})<br/><small>${r.jam} • ${r.metode}</small></div>
        <select data-edit-status="${r.dedupKey}">
          ${["HADIR", "SAKIT", "IZIN", "ALPA"].map((st) => `<option value="${st}" ${r.status === st ? "selected" : ""}>${st}</option>`).join("")}
        </select>
      </div>
    `).join("");
  }

  function renderManualRows() {
    const kelas = el.manualKelasSelect.value;
    if (!kelas) {
      el.manualRowsContainer.innerHTML = `<p class="empty-note">Pilih kelas terlebih dahulu.</p>`;
      return;
    }
    const students = state.master.filter((s) => s.kelas === kelas);
    el.manualRowsContainer.innerHTML = students.map((s, i) => `
      <div class="panel-box" style="display:grid;grid-template-columns:36px 1fr 112px;gap:6px;align-items:center;margin-bottom:6px;">
        <span>${i + 1}</span><span>${s.nama}</span>
        <select data-manual-nisn="${s.nisn}">
          <option value="HADIR">HADIR</option>
          <option value="SAKIT">SAKIT</option>
          <option value="IZIN">IZIN</option>
          <option value="ALPA">ALPA</option>
        </select>
      </div>
    `).join("");
  }

  async function importFaceBulk(files) {
    await ensureFaceModelsLazy();
    if (!state.faceModelsLoaded || !window.faceapi) {
      await showPopup({ title: "Model AI Belum Siap", message: "Tunggu sebentar lalu coba lagi.", type: "info" });
      return;
    }
    let okCount = 0;
    for (const file of files) {
      const nisn = file.name.replace(/\.[^.]+$/, "").trim();
      if (!nisn) continue;
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = URL.createObjectURL(file);
      });
      const det = await window.faceapi.detectSingleFace(img, new window.faceapi.TinyFaceDetectorOptions()).withFaceLandmarks().withFaceDescriptor();
      URL.revokeObjectURL(img.src);
      if (det) { state.faceDb[nisn] = Array.from(det.descriptor); okCount++; }
    }
    saveJson(STORAGE_KEYS.FACE_DB, state.faceDb);
    await showPopup({ title: "Import Wajah Selesai", message: `Berhasil konversi ${okCount} dari ${files.length} foto wajah.`, type: "success" });
  }

  function parseCsvMaster(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsed = [];
    lines.forEach((line, idx) => {
      const cols = line.split(/[;,]/).map((c) => c.trim());
      if (idx === 0 && /nisn/i.test(cols[0])) return;
      if (cols.length >= 3) {
        parsed.push({ nisn: cols[0], nama: cols[1].toUpperCase(), kelas: cols[2].toUpperCase(), jk: (cols[3] || "").toUpperCase(), agama: (cols[4] || "").toUpperCase() });
      }
    });
    if (parsed.length) {
      state.master = parsed;
      saveJson(STORAGE_KEYS.MASTER, state.master);
      populateClassSelects();
      refreshCounters();
      showPopup({ title: "Import CSV Selesai", message: `Berhasil import ${parsed.length} siswa.`, type: "success" });
    }
  }

  function buildTotalSheetRows(kegiatanName) {
    const mapByNisn = new Map();
    state.master.forEach((s) => {
      mapByNisn.set(String(s.nisn), { NISN: s.nisn, NAMA: s.nama, KELAS: s.kelas, HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0, QR: 0, FACE_ID: 0 });
    });
    state.logs.filter((r) => r.kegiatan === kegiatanName).forEach((r) => {
      const key = String(r.nisn);
      if (!mapByNisn.has(key)) {
        mapByNisn.set(key, { NISN: r.nisn, NAMA: r.nama, KELAS: r.kelas, HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0, QR: 0, FACE_ID: 0 });
      }
      const row = mapByNisn.get(key);
      if (r.status === "HADIR") row.HADIR++;
      else if (r.status === "SAKIT") row.SAKIT++;
      else if (r.status === "IZIN") row.IZIN++;
      else if (r.status === "ALPA") row.ALPA++;
      if (r.metode === "FACE-ID") row.FACE_ID++;
      else row.QR++;
    });
    return [...mapByNisn.values()].map((r, i) => ({ NO: i + 1, ...r }));
  }

  async function exportExcelWorkbook() {
    if (!window.XLSX) {
      await ensureScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js");
    }
    const XLSX = window.XLSX;
    const wb = XLSX.utils.book_new();
    const baseSheets = ["MASTER SISWA", "HASIL ABSEN", "REKAP MTK", "REKAP SHALAT DZUHUR", "REKAP SHALAT ASHAR", "REKAP PIKET HARIAN", "TOTAL"];
    const extra = state.extraSheets || {};

    baseSheets.forEach((name) => {
      if (Array.isArray(extra[name]) && extra[name].length) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(extra[name]), sanitizeSheetName(name));
      } else if (name === "MASTER SISWA") {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(state.master.map((s) => ({ NISN: s.nisn, NAMA: s.nama, KELAS: s.kelas, AGAMA: s.agama || "" }))), "MASTER SISWA");
      } else if (name === "HASIL ABSEN") {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(state.logs.map((r) => ({ TANGGAL: r.tanggal, JAM: r.jam, NISN: r.nisn, NAMA: r.nama, KELAS: r.kelas, KEGIATAN: r.kegiatan, STATUS: r.status, BULAN: r.bulan, METODE: r.metode }))), "HASIL ABSEN");
      } else {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["INFO", "Belum ada data template"]]), sanitizeSheetName(name));
      }
    });

    const kegiatanSet = new Set([...KEGIATAN_DEFAULT, ...state.logs.map((r) => r.kegiatan).filter(Boolean)]);
    kegiatanSet.forEach((keg) => {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buildTotalSheetRows(keg)), toTotalSheetName(keg));
    });
    XLSX.writeFile(wb, `REKAP_ABSEN_${todayIso()}.xlsx`);
  }

  function bindEvents() {
    el.btnSwitchMode.addEventListener("click", () => applyMode(state.mode === "qr" ? "face" : "qr", { fromSwitch: true }));
    el.selectKegiatan.addEventListener("change", refreshCounters);
    el.selectKelas.addEventListener("change", refreshCounters);
    el.btnToggleScan.addEventListener("click", startScanning);

    el.btnScanImage.addEventListener("click", () => el.fileScanInput.click());
    el.fileScanInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (state.mode === "qr") {
        if (!window.Html5Qrcode) await ensureScript("https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js");
        const temp = new window.Html5Qrcode("qrReaderContainer");
        try {
          const decoded = await temp.scanFile(file, true);
          recordAttendance(decoded, "HADIR", null, "QR");
        } catch {
          setStatus("QR pada gambar tidak terbaca.");
        }
      }
      e.target.value = "";
    });

    el.btnInfo.addEventListener("click", () => {
      showPopup({
        title: "Panduan Aplikasi",
        message: "Switch pojok kiri atas pindah QR ↔ Face-ID.\nKIRIM: Kirim antrean ke Google Sheets (lalu Fonnte via Apps Script); otomatis 10 menit setelah Stop Scanning.\nFoto repo khusus kelas binaan (XII B2).",
        type: "info"
      });
    });

    el.btnInputManual.addEventListener("click", () => openModal("modalManual"));
    el.btnOpenBelum.addEventListener("click", () => openModal("modalBelum"));
    el.btnOpenData.addEventListener("click", () => openModal("modalData"));
    el.btnOpenRekap.addEventListener("click", () => openModal("modalRekap"));
    el.btnDataLihatRekap.addEventListener("click", () => { closeModal("modalData"); openModal("modalRekap"); });
    document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => closeModal(btn.dataset.close)));

    el.btnKirimAntrean.addEventListener("click", () => kirimKeAppsScript(false));

    el.belumListContainer.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mark-hadir]");
      if (!btn) return;
      recordAttendance(btn.dataset.markHadir, "HADIR", null, "MANUAL");
      renderBelumList();
    });

    el.editDataKelasSelect.addEventListener("change", renderEditDataList);
    el.editDataList.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-del-nisn]");
      if (!btn) return;
      const nisn = btn.dataset.delNisn;
      const yakin = await showPopup({ title: "Hapus Siswa?", message: `Hapus siswa NISN ${nisn}?`, type: "warn", okText: "Hapus", cancelText: "Batal" });
      if (!yakin) return;
      state.master = state.master.filter((s) => String(s.nisn) !== String(nisn));
      saveJson(STORAGE_KEYS.MASTER, state.master);
      populateClassSelects();
      renderEditDataList();
      refreshCounters();
    });

    el.rekapKelasFilter.addEventListener("change", renderRekapList);
    el.rekapSearchInput.addEventListener("input", renderRekapList);
    el.rekapListContainer.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-edit-status]");
      if (!sel) return;
      const target = state.logs.find((r) => r.dedupKey === sel.dataset.editStatus);
      if (target) {
        target.status = sel.value;
        saveJson(STORAGE_KEYS.LOGS, state.logs);
        refreshCounters();
      }
    });

    el.btnResetHariIni.addEventListener("click", async () => {
      const yakin = await showPopup({ title: "Reset Hari Ini?", message: "Hapus semua rekap absen hari ini?", type: "warn", okText: "Reset", cancelText: "Batal" });
      if (!yakin) return;
      const today = todayIso();
      state.logs = state.logs.filter((r) => r.tanggal !== today);
      saveJson(STORAGE_KEYS.LOGS, state.logs);
      renderRekapList();
      refreshCounters();
    });

    el.manualKelasSelect.addEventListener("change", renderManualRows);
    el.btnSimpanManualSemua.addEventListener("click", () => {
      const kegiatan = el.manualKegiatanSelect.value;
      el.manualRowsContainer.querySelectorAll("[data-manual-nisn]").forEach((sel) => {
        recordAttendance(sel.dataset.manualNisn, sel.value, kegiatan, "MANUAL");
      });
      closeModal("modalManual");
    });

    el.csvMasterInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => parseCsvMaster(String(reader.result || ""));
      reader.readAsText(file);
      e.target.value = "";
    });

    el.faceBulkInput.addEventListener("change", (e) => {
      const files = [...(e.target.files || [])];
      if (files.length) importFaceBulk(files);
      e.target.value = "";
    });

    el.btnAddSiswa.addEventListener("click", () => {
      const nisn = el.addSiswaNisn.value.trim();
      const nama = el.addSiswaNama.value.trim().toUpperCase();
      const kelas = el.addSiswaKelas.value.trim().toUpperCase();
      if (!nisn || !nama || !kelas) return;
      state.master.push({ nisn, nama, kelas });
      saveJson(STORAGE_KEYS.MASTER, state.master);
      el.addSiswaNisn.value = ""; el.addSiswaNama.value = ""; el.addSiswaKelas.value = "";
      populateClassSelects();
      renderEditDataList();
      refreshCounters();
    });

    el.btnBackupJson.addEventListener("click", () => {
      const payload = { master: state.master, logs: state.logs, queue: state.queue, faceDb: state.faceDb, extraSheets: state.extraSheets };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `BACKUP_ABSEN_${todayIso()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    el.btnRestoreJson.addEventListener("click", () => el.restoreJsonInput.click());
    el.restoreJsonInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result || "{}"));
          if (Array.isArray(data.master)) state.master = data.master;
          if (Array.isArray(data.logs)) state.logs = data.logs;
          if (Array.isArray(data.queue)) state.queue = data.queue;
          if (data.faceDb && typeof data.faceDb === "object") state.faceDb = data.faceDb;
          if (data.extraSheets) state.extraSheets = data.extraSheets;
          saveJson(STORAGE_KEYS.MASTER, state.master);
          saveJson(STORAGE_KEYS.LOGS, state.logs);
          saveJson(STORAGE_KEYS.QUEUE, state.queue);
          saveJson(STORAGE_KEYS.FACE_DB, state.faceDb);
          saveJson(STORAGE_KEYS.EXTRA_SHEETS, state.extraSheets);
          populateClassSelects();
          refreshCounters();
          showPopup({ title: "Restore Berhasil", message: "Data berhasil dipulihkan.", type: "success" });
        } catch {
          showPopup({ title: "File Tidak Valid", message: "File JSON tidak valid.", type: "warn" });
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    el.btnDataExportExcel.addEventListener("click", exportExcelWorkbook);
    el.btnRekapExportExcel.addEventListener("click", exportExcelWorkbook);

    el.btnClearCache.addEventListener("click", async () => {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      location.reload();
    });
  }

  window.addEventListener("load", hideSplashScreen);

  document.addEventListener("DOMContentLoaded", async () => {
    cacheDom();
    bindEvents();
    populateClassSelects();
    refreshCounters();
    await applyMode(state.mode, { fromSwitch: false });
    syncMasterFromAppsScript();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  });
})();
