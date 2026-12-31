// SMART SAVINGS SCANNER (complete script.js)
const MODEL_URL = "model/"; // the model is inside your project now
const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxYfxkXzylezVxYvL3mkh9woM85N3oWyaQkkOcUAiSfo6zNEeyvZWtm5dLM04OP_VT5/exec";

// ===== HTML ELEMENTS =====
const $ = id => document.getElementById(id);
const camera = $("camera"), snapshot = $("snapshot"), capturedImage = $("capturedImage");
const scanButton = $("scanButton"), confirmButton = $("confirmButton"), amountDisplay = $("amount");
const monthPicker = $("monthPicker"), recentBox = $("recentDeposits");
const resetModal = $("resetModal"), resetAgreement = $("resetAgreement");
const cancelReset = $("cancelReset"), confirmReset = $("confirmReset");
const archiveButton = $("archiveButton"), archivePanel = $("archivePanel");
const summaryBody = $("archiveTableBody");

// ===== VARIABLES =====
let model, cameraStream = null, scannedAmount = 0;
let allDeposits = [], monthlyArchive = [], archivedTransactions = [];
let pendingDelete = null, busy = false;

// ===== SERVER =====
// ===== OFFLINE SAVING =====
const readStore = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (error) { return fallback; }
};
const writeStore = (key, value) => localStorage.setItem(key, JSON.stringify(value));
// each account keeps its own saved data on this device
const mine = key => key + ":" + (session ? session.userId : "none");
let syncing = null;

// Sends waiting deposits to Google Sheets, one at a time
function syncDeposits() {
    if (!syncing) syncing = (async () => {
        let queue;
        while ((queue = readStore(mine("queue"), [])).length) {
            await postToServer(queue[0]);
            writeStore(mine("queue"), readStore(mine("queue"), []).filter(item => item.id !== queue[0].id));
        }
    })().finally(() => { syncing = null; });
    return syncing;
}

async function sendRequest(data = { action: "load" }) {
    // a deposit is saved on the phone first, so it works without internet
    if (data.denomination) {
        const id = Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, "0");
        writeStore(mine("queue"), [...readStore(mine("queue"), []),
            { denomination: data.denomination, quantity: 1, id, date: new Date().toISOString() }]);
        syncDeposits().catch(console.error);
        return { success: true };
    }

    if (data.action !== "load") {
        // reset and delete change the sheet, so they need internet
        try { await syncDeposits(); return await postToServer(data); }
        catch (error) { throw new Error("Connect to the internet first. " + error.message); }
    }

    let records;
    try {
        await syncDeposits();
        records = await postToServer(data);
        writeStore(mine("records"), records);
    } catch (error) {
        console.error(error);
        records = readStore(mine("records"), { deposits: [], monthlyArchive: [], archivedTransactions: [] });
    }
    const saved = new Set(records.deposits.map(d => d.id));
    const waiting = readStore(mine("queue"), []).filter(item => !saved.has(item.id)).map(item =>
        ({ id: item.id, date: item.date, time: item.date, amount: item.denomination, status: "Waiting to sync" }));
    return { ...records, deposits: [...records.deposits, ...waiting] };
}

async function postToServer(data) {
    const response = await fetch(GOOGLE_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ ...data, username: session.name, token: session.token }),
        signal: AbortSignal.timeout(30000)
    });
    const result = await response.json();
    if (result.message === "SESSION") endSession(); // log in again
    if (!result.success) throw new Error(result.message);
    return result;
}

async function loadSavingsRecords() {
    if (!session) return;
    try {
        const result = await sendRequest();
        allDeposits = result.deposits;
        monthlyArchive = result.monthlyArchive;
        archivedTransactions = result.archivedTransactions;
        $("totalSavings").textContent = peso(sum(allDeposits));
        showRecentDeposits();
        showMonthlyStatistics();
        showArchiveSummary();
        showMessages(result.messages || []);
        if (result.userId) writeStore(mine("shownId"), result.userId);
    } catch (error) {
        console.error(error);
        alert("Could not load savings records. " + error.message);
    }
}

// ===== FORMATTING =====
const peso = value => "₱" + Number(value || 0).toFixed(2);
const sum = list => list.reduce((total, item) => total + Number(item.amount || 0), 0);
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function format(value, options, fallback) {
    const date = new Date(value);
    if (!value || isNaN(date)) return fallback;
    return date.toLocaleString("en-PH", { ...options, timeZone: "Asia/Manila" });
}
const formatDate = v => format(v, { day: "2-digit", month: "short", year: "numeric" }, "Date unavailable");
const formatTime = v => format(v, { hour: "numeric", minute: "2-digit", hour12: true }, "Time unavailable");
const monthName = key => format(key + "-01T12:00:00+08:00", { month: "long", day: "2-digit", year: "numeric" }, key);
const monthOf = value => {
    const date = new Date(value);
    if (!value || isNaN(date)) return "";
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Manila" })
        .format(date).slice(0, 7);
};

// ===== SCANNER FRAME (shaped like a peso bill, 160 x 66 mm) =====
const BILL_RATIO = 160 / 66;
let vertical = false;

document.head.insertAdjacentHTML("beforeend", `<style>
.cam-box { display:none; position:relative; width:100%; margin:0 auto 10px; aspect-ratio:160/66; border-radius:15px; overflow:hidden; background:#000; }
.cam-box video { position:absolute; inset:0; width:100%; height:100%; min-height:0; margin:0; border-radius:0; object-fit:cover; }
.cam-box.vertical, #capturedImage.vertical { max-width:200px; margin-left:auto; margin-right:auto; }
.cam-box.vertical { aspect-ratio:66/160; }
.corner { position:absolute; width:28px; height:28px; border:0 solid #fff; pointer-events:none; filter:drop-shadow(0 0 2px rgba(0,0,0,.6)); }
.corner.tl { top:10px; left:10px; border-top-width:5px; border-left-width:5px; border-top-left-radius:14px; }
.corner.tr { top:10px; right:10px; border-top-width:5px; border-right-width:5px; border-top-right-radius:14px; }
.corner.bl { bottom:10px; left:10px; border-bottom-width:5px; border-left-width:5px; border-bottom-left-radius:14px; }
.corner.br { bottom:10px; right:10px; border-bottom-width:5px; border-right-width:5px; border-bottom-right-radius:14px; }
#rotateButton { display:none; width:auto; margin:0 auto 8px; padding:8px 14px; font-size:13px; }
</style>`);

const camBox = document.createElement("div");
camBox.className = "cam-box";
camera.before(camBox);
camBox.append(camera);
["tl", "tr", "bl", "br"].forEach(side =>
    camBox.insertAdjacentHTML("beforeend", `<span class="corner ${side}"></span>`));
camBox.insertAdjacentHTML("afterend", '<button type="button" id="rotateButton">🔄 Vertical</button>');
const rotateButton = $("rotateButton");

rotateButton.addEventListener("click", () => {
    vertical = !vertical;
    camBox.classList.toggle("vertical", vertical);
    rotateButton.textContent = vertical ? "🔄 Horizontal" : "🔄 Vertical";
});

function showFrame(show) {
    camBox.style.display = show ? "block" : "none";
    rotateButton.style.display = show ? "block" : "none";
}

// The part of the photo that was visible inside the frame
function framedImage() {
    const ratio = vertical ? 1 / BILL_RATIO : BILL_RATIO;
    const width = Math.min(snapshot.width, snapshot.height * ratio);
    const height = width / ratio;
    const canvas = document.createElement("canvas");
    // A smaller photo uploads faster
    const scale = Math.min(1, 800 / Math.max(width, height));
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.getContext("2d").drawImage(snapshot,
        (snapshot.width - width) / 2, (snapshot.height - height) / 2, width, height,
        0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
}

// ===== CAMERA AND RECOGNITION =====
async function openCamera() {
    setScanLabel("OPENING CAMERA");
    try {
        cameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false
        });
        camera.srcObject = cameraStream;
        camera.style.display = "block";
        capturedImage.style.display = "none";
        showFrame(true);
        await camera.play();
        setScanLabel("CAPTURE BANKNOTE");
    } catch (error) {
        console.error(error);
        stopCamera();
        setScanLabel("SCAN BANKNOTE");
        alert("Could not open the camera. Please try again.");
    }
}

function stopCamera() {
    if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
    camera.srcObject = null;
    showFrame(false);
}

async function captureBanknote() {
    if (!camera.videoWidth) return alert("Camera is still starting. Please wait.");

    snapshot.width = camera.videoWidth;
    snapshot.height = camera.videoHeight;
    snapshot.getContext("2d").drawImage(camera, 0, 0);
    capturedImage.src = framedImage();
    capturedImage.classList.toggle("vertical", vertical);
    capturedImage.style.display = "block";
    stopCamera();
    camera.style.display = "none";
    setScanLabel("SCAN AGAIN");

    await readCameraPhoto(); // your own model, no Gemini
}

scanButton.addEventListener("click", async () => {
    scanButton.disabled = true;
    try {
        await (cameraStream ? captureBanknote() : openCamera());
    } finally {
        scanButton.disabled = false;
    }
});

confirmButton.addEventListener("click", async () => {
    if (scannedAmount <= 0) return alert("Please scan a banknote first.");
    const amount = scannedAmount;
    confirmButton.disabled = true;
    unlockSuccessSound();
    showLoading(true);
    try {
        await sendRequest({ denomination: amount, quantity: 1 });
        showLoading(false);
        scannedAmount = 0;
        capturedImage.style.display = "none";
        setScanLabel("SCAN BANKNOTE");
        amountDisplay.textContent = "No banknote scanned yet.";
        showSuccess();
        addNotice("deposit", "Successful deposit:", peso(amount) + " added to your savings");
        await loadSavingsRecords();
    } catch (error) {
        showLoading(false);
        alert("Could not confirm the deposit. Check your sheet before trying again. " + error.message);
    } finally {
        confirmButton.disabled = false;
    }
});

// ===== RECENT DEPOSITS AND MONTHLY STATISTICS =====
function showRecentDeposits() {
    recentBox.innerHTML = [...allDeposits].reverse().map(d => `
        <div class="deposit-item">
            <div><strong>${peso(d.amount)}</strong>
            <p>${formatDate(d.date)} · ${formatTime(d.time)}</p></div>
            <span class="deposit-status">${escapeHTML(d.status || "Recorded")}</span>
        </div>`).join("") || "<p>No deposits yet.</p>";
}

function showMonthlyStatistics() {
    const monthly = allDeposits.filter(d => monthOf(d.date) === monthPicker.value);
    $("monthlyTotal").textContent = peso(sum(monthly));
    $("monthlyDeposits").textContent = monthly.length + " deposits this month";
}

// ===== ARCHIVE =====
const deleteX = (kind, key) =>
    `<button type="button" class="delete-x" data-${kind}="${escapeHTML(key)}" aria-label="Delete">×</button>`;

function showArchiveSummary() {
    // One row for every saving list (every reset), newest first
    const sorted = [...monthlyArchive].sort((a, b) => String(b.lastUpdated).localeCompare(String(a.lastUpdated)));
    summaryBody.innerHTML = sorted.map(r => `
        <tr>
            <td>${escapeHTML(formatDate(r.start))}</td>
            <td>${peso(r.total)}</td>
            <td>${Number(r.deposits)}</td>
            <td>${formatDate(r.lastUpdated)}</td>
            <td>${formatTime(r.lastUpdated)} ${deleteX("list", r.id)}</td>
        </tr>`).join("") ||
        '<tr><td colspan="5" class="archive-empty">No archived savings yet.</td></tr>';
}

const archiveHeads = summaryBody.closest("table").querySelectorAll("th");
if (archiveHeads.length === 5) {
    archiveHeads[0].textContent = "Date Started";
    archiveHeads[3].textContent = "Date Reset";
}

function toggleArchive(open) {
    archivePanel.style.display = open ? "block" : "none";
    archiveButton.setAttribute("aria-expanded", String(open));
}

archiveButton.addEventListener("click", () => toggleArchive(archivePanel.style.display !== "block"));
$("closeArchive").addEventListener("click", () => toggleArchive(false));
const hint = document.querySelector(".archive-description");
if (hint) hint.remove();

// ===== DELETE BOX =====
document.head.insertAdjacentHTML("beforeend", `<style>
#deleteModal { position:fixed; inset:0; z-index:9999; display:none; align-items:center; justify-content:center; padding:18px; background:rgba(20,45,30,.45); }
#deleteModal .card { width:100%; max-width:380px; padding:18px; border-radius:14px; background:#fff; border:1px solid #f0b4b4; }
#deleteModal h2 { font-size:17px; margin-bottom:14px; }
#deleteModal p { font-size:14px; line-height:1.5; margin-bottom:16px; }
#deleteModal .actions { display:flex; gap:10px; }
#deleteModal button { margin:0; padding:11px; font-size:14px; }
#deleteModal #deleteCancel { background:#e5e7eb; color:#111; font-weight:normal; }
#deleteModal #deleteConfirm { background:#dc2626; }
.delete-x { width:18px; height:18px; padding:0; margin:0 0 0 8px; border-radius:50%; background:#e02b2b; font-size:13px; line-height:18px; vertical-align:middle; }
.delete-x:hover { background:#b91c1c; }
</style>`);
document.body.insertAdjacentHTML("beforeend", `
<div id="deleteModal">
  <div class="card" role="dialog" aria-modal="true">
    <h2>⚠️ Permanent Deletion</h2>
    <p id="deleteMessage"></p>
    <div class="actions">
      <button type="button" id="deleteCancel">Cancel</button>
      <button type="button" id="deleteConfirm">Delete</button>
    </div>
  </div>
</div>`);

function askDelete(request, message) {
    pendingDelete = request;
    $("deleteMessage").textContent = message;
    $("deleteModal").style.display = "flex";
}

summaryBody.addEventListener("click", event => {
    const button = event.target.closest(".delete-x");
    if (!button) return;
    const list = monthlyArchive.find(r => r.id === button.dataset.list);
    askDelete({ action: "deleteList", listId: button.dataset.list },
        "Permanently delete the " + peso(list.total) + " saving list started on " + formatDate(list.start) + " or ");

    const link = document.createElement("a");
    link.href = "#";
    link.textContent = "Download";
    link.addEventListener("click", event => {
        event.preventDefault();
        downloadList(list);
    });
    $("deleteMessage").append(link, " this file before deleting?");
});

$("deleteCancel").addEventListener("click", () => {
    if (!busy) $("deleteModal").style.display = "none";
});

$("deleteConfirm").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    $("deleteConfirm").textContent = "Deleting...";
    try {
        await sendRequest(pendingDelete);
        await loadSavingsRecords();
    } catch (error) {
        alert("Could not confirm the deletion. Please check your sheet. " + error.message);
    } finally {
        busy = false;
        $("deleteConfirm").textContent = "Delete";
        $("deleteModal").style.display = "none";
    }
});

// ===== RESET =====
function showResetModal(show) {
    resetModal.style.display = show ? "flex" : "none";
    resetAgreement.checked = false;
    confirmReset.disabled = true;
}

$("resetButton").addEventListener("click", () => showResetModal(true));
cancelReset.addEventListener("click", () => showResetModal(false));
resetAgreement.addEventListener("change", () => confirmReset.disabled = !resetAgreement.checked);
resetModal.addEventListener("click", event => {
    if (event.target === resetModal && !cancelReset.disabled) showResetModal(false);
});

confirmReset.addEventListener("click", async () => {
    confirmReset.disabled = cancelReset.disabled = true;
    confirmReset.textContent = "Resetting...";
    try {
        const hadRecords = allDeposits.length > 0;
        await sendRequest({ action: "reset" });
        if (hadRecords) addNotice("reset", "Successful reset:", "View your Archive");
        await loadSavingsRecords();
    } catch (error) {
        alert("Could not confirm the reset. Please check your sheet. " + error.message);
    } finally {
        cancelReset.disabled = false;
        confirmReset.textContent = "Reset All";
        showResetModal(false);
    }
});

// ===== START =====
monthPicker.value = monthOf(new Date());
monthPicker.addEventListener("change", showMonthlyStatistics);
loadSavingsRecords();

// ===== LIGHT AND NIGHT MODE =====
const stars = Array.from({ length: 90 }, () =>
    `<circle cx="${(Math.random() * 400).toFixed(0)}" cy="${(Math.random() * 400).toFixed(0)}" r="${(Math.random() * 0.9 + 0.2).toFixed(1)}" fill="white" opacity="${(Math.random() * 0.7 + 0.2).toFixed(1)}"/>`).join("");
const starImage = "url(\"data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">${stars}</svg>`) + "\")";

document.head.insertAdjacentHTML("beforeend", `<style>
.savings { position:relative; padding-bottom:52px; }
#themeToggle { position:absolute; right:14px; bottom:12px; width:68px; height:34px; margin:0; padding:0; border-radius:20px; background:#2fc93b; box-shadow:0 0 0 2px #fff; overflow:hidden; transition:background .5s; }
#themeToggle:hover { background:#2fc93b; }
#themeToggle svg { position:absolute; inset:0; width:100%; height:100%; }
#themeToggle .knob, #themeToggle .black-cloud, #themeToggle .white-cloud { transition:transform .55s cubic-bezier(.6,-.4,.3,1.4), opacity .4s; }
/* Light mode: sun on the left, white cloud */
#themeToggle .knob { transform:translateX(-34px); }
#themeToggle .knob circle.base { fill:#fff; }
#themeToggle .moon, #themeToggle .black-cloud { opacity:0; }
#themeToggle .black-cloud { transform:translateY(-20px); }
/* Dark mode: moon on the right, black cloud */
:root.dark #themeToggle { background:#fff; box-shadow:0 0 12px #39ff6a; }
:root.dark #themeToggle .knob { transform:none; }
:root.dark #themeToggle .knob circle.base { fill:#2fc93b; }
:root.dark #themeToggle .moon, :root.dark #themeToggle .black-cloud { opacity:1; }
:root.dark #themeToggle .black-cloud { transform:none; }
:root.dark #themeToggle .sun, :root.dark #themeToggle .white-cloud { opacity:0; }
:root.dark #themeToggle .white-cloud { transform:translateY(20px); }

:root.dark { color-scheme:dark; background:#030b08; }
:root.dark body { background:#030b08 ${starImage}; color:#d9ffe6; min-height:100vh; }
:root.dark section { background:rgba(8,22,16,.88); border:1px solid #176b3a; box-shadow:0 0 14px rgba(57,255,106,.18); }
:root.dark .savings { background:linear-gradient(160deg,#0f5c34,#062a19); border-color:#39ff6a; box-shadow:0 0 20px rgba(57,255,106,.45); }
:root.dark h1, :root.dark section h2, :root.dark h3, :root.dark h4, :root.dark #amount, :root.dark #monthlyTotal, :root.dark .deposit-item strong { color:#4dff88; text-shadow:0 0 8px rgba(57,255,106,.5); }
:root.dark .savings p, :root.dark #totalSavings { color:#eafff1; }
:root.dark header p, :root.dark .scanner > p, :root.dark .statistics label, :root.dark #monthlyDeposits, :root.dark .deposit-item p { color:#9bc7ab; }
:root.dark button:where(:not(.delete-x, .archive-month-link, #themeToggle)) { background:#0a2e1c; color:#eafff1; border:1px solid #39ff6a; box-shadow:0 0 8px rgba(57,255,106,.4); }
:root.dark button:where(:not(.delete-x, #themeToggle)):disabled { opacity:.45; box-shadow:none; }
:root.dark #result, :root.dark #monthPicker, :root.dark .archive-panel, :root.dark .deposit-status { background:#071a11; color:#d9ffe6; border-color:#1f7a44; }
:root.dark .archive-table { background:#06140e; }
:root.dark .archive-table th { background:#0c2b1b; color:#4dff88; }
:root.dark .archive-table td, :root.dark .deposit-item { color:#d9ffe6; border-color:#153d28; }
:root.dark .reset-modal-content, :root.dark #deleteModal .card { background:#08160f; border-color:#39ff6a; }
:root.dark .reset-warning-text, :root.dark .reset-checkbox-label, :root.dark .warning-label, :root.dark #deleteModal h2, :root.dark #deleteModal p { color:#d9ffe6; }

::view-transition-old(root), ::view-transition-new(root) { animation:none; mix-blend-mode:normal; }
</style>`);

document.querySelector(".savings").insertAdjacentHTML("beforeend", `
<button type="button" id="themeToggle">
  <svg viewBox="0 0 68 34" aria-hidden="true">
    <g class="black-cloud" fill="#000">
      <path d="M11 4l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z"/>
      <path d="M13 31a7 7 0 0 1 1-14 10 10 0 0 1 18-1 8 8 0 0 1 2 15z"/>
    </g>
    <g class="white-cloud">
      <circle cx="58" cy="9" r="4" fill="#ffd91a" stroke="#ffd91a" stroke-width="2" stroke-dasharray="1.5 2"/>
      <path fill="#fff" d="M37 31a7 7 0 0 1 1-14 10 10 0 0 1 18-1 8 8 0 0 1 2 15z"/>
    </g>
    <g class="knob">
      <circle class="base" cx="51" cy="17" r="15" fill="#2fc93b"/>
      <path class="moon" fill="#fff" d="M50 9a9 9 0 1 0 9 11 7 7 0 0 1-9-11z"/>
      <g class="sun" fill="none" stroke="#2fc93b" stroke-width="3">
        <circle cx="51" cy="17" r="5"/>
        <circle cx="51" cy="17" r="10" stroke-dasharray="2.5 5.35"/>
      </g>
    </g>
  </svg>
</button>`);

function setTheme(dark) {
    document.documentElement.classList.toggle("dark", dark);
    $("themeToggle").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to night mode");
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (error) {}
}

$("themeToggle").addEventListener("click", event => {
    const dark = !document.documentElement.classList.contains("dark");
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return setTheme(dark);
    }
    // The new theme spreads out in a circle from the switch
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(() => setTheme(dark)).ready.then(() =>
        document.documentElement.animate(
            { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 700, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" }));
});

let savedTheme = "dark";
try { savedTheme = localStorage.getItem("theme") || "dark"; } catch (error) {}
setTheme(savedTheme !== "light");

// ===== CAMERA ICON =====
const cameraIcon = `<svg class="cam-icon" width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
  <path d="M4 13V4h9M35 4h9v9M44 35v9h-9M13 44H4v-9"/>
  <path d="M13 17h5l3-4h6l3 4h5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V19a2 2 0 0 1 2-2z"/>
  <circle cx="24" cy="25" r="5"/>
</svg>`;

function setScanLabel(text) {
    // Icon only; the words are kept for screen readers and mouse hover
    scanButton.innerHTML = cameraIcon;
    scanButton.title = text;
    scanButton.setAttribute("aria-label", text);
}

setScanLabel("SCAN BANKNOTE");
const scannerTitle = document.querySelector(".scanner h2");
if (scannerTitle) scannerTitle.innerHTML = cameraIcon + " Banknote Scanner";

// ===== LIVE WALLPAPER (Total Savings box, day and night) =====
document.head.insertAdjacentHTML("beforeend", `<style>
.cam-icon { width:1em; height:1em; vertical-align:-0.15em; margin-right:4px; }
.savings { overflow:hidden; isolation:isolate; min-height:150px; }
.savings .wallpaper { position:absolute; inset:0; width:100%; height:100%; min-height:0; margin:0; border-radius:0; object-fit:cover; object-position:50% 62%; z-index:-2; pointer-events:none; }
.savings::after { content:""; position:absolute; inset:0; background:rgba(0,30,15,.22); z-index:-1; }
:root.dark .savings::after { background:rgba(0,10,20,.5); }
.savings p, #totalSavings { text-shadow:0 2px 6px #000; }
#scanButton { display:flex; align-items:center; justify-content:center; width:84px; height:84px; margin:0 auto; padding:0; border-radius:14px; color:#1f2b25; }
#scanButton .cam-icon { width:58px; height:58px; margin:0; }
:root.dark #scanButton { color:#eafff1; }
</style>`);

const wallpaper = document.createElement("video");
wallpaper.className = "wallpaper";
wallpaper.muted = wallpaper.loop = wallpaper.autoplay = wallpaper.playsInline = true;
wallpaper.setAttribute("aria-hidden", "true");
wallpaper.src = "wallpaper.mp4";
document.querySelector(".savings").prepend(wallpaper);
wallpaper.play().catch(() => {
    // Some phones wait for the first tap before playing video
    document.addEventListener("click", () => wallpaper.play(), { once: true });
});

// ===== NIGHT MODE: PLAIN TEXT COLOR =====
document.head.insertAdjacentHTML("beforeend", `<style>
:root.dark #amount, :root.dark #monthlyTotal, :root.dark .statistics h2, :root.dark .recent h2 { color:#fff; text-shadow:none; }
</style>`);

// ===== SMALL DAY/NIGHT SWITCH (all screen sizes) =====
document.head.insertAdjacentHTML("beforeend", `<style>
#themeToggle { width:40px !important; height:20px !important; right:10px; bottom:10px; }
</style>`);

// ===== SUCCESS POP-UP =====
document.head.insertAdjacentHTML("beforeend", `<style>
#successModal { position:fixed; inset:0; z-index:9998; display:none; align-items:center; justify-content:center; padding:24px; background:rgba(20,45,30,.45); }
#successModal .card { width:100%; max-width:320px; padding:30px 20px; text-align:center; border:1px solid rgba(255,255,255,.7); border-radius:18px; background:linear-gradient(45deg, rgba(214,240,222,.88), rgba(255,255,255,.95)); backdrop-filter:blur(8px); box-shadow:0 10px 35px rgba(0,0,0,.2); animation:successPop .4s cubic-bezier(.3,1.5,.5,1); }
#successModal .title { display:flex; align-items:center; justify-content:center; gap:8px; color:#16834a; font-size:21px; font-weight:bold; }
#successModal svg { width:22px; height:22px; }
#successDone { font-family:Arial, sans-serif; width:120px; margin:18px 0 0; padding:10px; border-radius:30px; font-size:14px; box-shadow:0 3px 10px rgba(22,131,74,.35); }
:root.dark #successModal .card { background:linear-gradient(45deg, rgba(8,32,20,.94), rgba(23,80,50,.9)); border-color:#39ff6a; }
:root.dark #successModal .title { color:#fff; }
@keyframes successPop { from { transform:scale(.6); opacity:0; } to { transform:scale(1); opacity:1; } }
@media (prefers-reduced-motion: reduce) { #successModal .card { animation:none; } }
</style>`);
document.body.insertAdjacentHTML("beforeend", `
<div id="successModal">
  <div class="card" role="dialog" aria-modal="true" aria-labelledby="successTitle">
    <div class="title" id="successTitle">Success
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#1e8e4e"/>
        <path d="M8 17l5.5 5.5L24 11" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>
    <button type="button" id="successDone">Done</button>
  </div>
</div>`);

function showSuccess() {
    $("successModal").style.display = "flex";
    $("successDone").focus();
    successSound.muted = false;
    successSound.currentTime = 0;
    successSound.play().catch(error => console.warn("Sound blocked:", error));
}

$("successDone").addEventListener("click", () => $("successModal").style.display = "none");

// ===== UPLOAD A BILL PHOTO =====
document.head.insertAdjacentHTML("beforeend", `<style>
.scan-row { display:flex; justify-content:center; gap:40px; margin:8px 0; }
.scan-row #scanButton, #uploadButton { display:flex; align-items:center; justify-content:center; width:84px; height:84px; margin:0; padding:0; border-radius:14px; }
#uploadButton { color:#1f2b25; }
#uploadButton svg { width:54px; height:54px; }
#uploadModal { position:fixed; inset:0; z-index:9997; display:none; align-items:center; justify-content:center; padding:24px; background:rgba(20,45,30,.45); }
#uploadModal .card { position:relative; width:100%; max-width:320px; padding:40px 18px 18px; text-align:center; background:#fff; border-radius:18px; animation:successPop .4s cubic-bezier(.3,1.5,.5,1); }
#uploadModal .drop { padding:26px 10px; margin-bottom:16px; border-radius:12px; background:#f0f7f2; color:#20352a; }
#uploadModal .drop svg { width:64px; height:48px; }
#uploadModal h3 { font-size:16px; margin:8px 0 6px; }
#uploadModal small { color:#718078; font-size:13px; }
#uploadModal button { font-family:Arial, sans-serif; margin:0; padding:12px; font-size:14px; border-radius:10px; }
#uploadModal #uploadClose { position:absolute; top:8px; right:8px; width:28px; height:28px; padding:0; border-radius:50%; font-size:18px; }
:root.dark #uploadButton { color:#eafff1; }
:root.dark #uploadModal .card { background:#08160f; border:1px solid #39ff6a; }
:root.dark #uploadModal .drop { background:#0c2b1b; color:#fff; }
:root.dark #uploadModal small { color:#9bc7ab; }
@media (prefers-reduced-motion: reduce) { #uploadModal .card { animation:none; } }
</style>`);

const scanRow = document.createElement("div");
scanRow.className = "scan-row";
scanButton.before(scanRow);
scanRow.append(scanButton);
scanRow.insertAdjacentHTML("beforeend", `
<button type="button" id="uploadButton" title="Upload a bill photo" aria-label="Upload a bill photo">
  <svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M24 31V6M14 15L24 5l10 10M6 30v8a4 4 0 0 0 4 4h28a4 4 0 0 0 4-4v-8"/>
  </svg>
</button>`);

document.body.insertAdjacentHTML("beforeend", `
<div id="uploadModal">
  <div class="card" role="dialog" aria-modal="true" aria-label="Upload image">
    <button type="button" id="uploadClose" aria-label="Close">×</button>
    <div class="drop">
      <svg viewBox="0 0 64 48" aria-hidden="true">
        <path fill="currentColor" d="M50 19a18 18 0 0 0-34-5A17 17 0 0 0 17 48h32a14.5 14.5 0 0 0 1-29z"/>
        <path fill="#fff" d="M32 17l12 13h-8v9h-8v-9h-8z"/>
      </svg>
      <h3>Upload Image</h3>
      <small>Image size must be less than <b>10MB</b></small>
    </div>
    <button type="button" id="selectImage">Select Image</button>
    <input type="file" id="billFile" accept="image/*" hidden>
  </div>
</div>`);

const uploadModal = $("uploadModal"), billFile = $("billFile"), uploadButton = $("uploadButton");

uploadButton.addEventListener("click", () => uploadModal.style.display = "flex");
$("uploadClose").addEventListener("click", () => uploadModal.style.display = "none");
$("selectImage").addEventListener("click", () => billFile.click());
uploadModal.addEventListener("click", event => {
    if (event.target === uploadModal) uploadModal.style.display = "none";
});

billFile.addEventListener("change", async () => {
    const file = billFile.files[0];
    billFile.value = ""; // lets the same file be chosen again
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return alert("Please choose an image smaller than 10MB.");

    uploadModal.style.display = "none";
    stopCamera();
    camera.style.display = "none";
    setScanLabel("SCAN BANKNOTE");
    scannedAmount = 0;
    scanButton.disabled = uploadButton.disabled = true;

    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();

        // Shrink large phone photos so they upload quickly
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = image.width * scale;
        canvas.height = image.height * scale;
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);

        capturedImage.src = canvas.toDataURL("image/jpeg", 0.9);
        capturedImage.classList.toggle("vertical", canvas.height > canvas.width);
        capturedImage.style.display = "block";
        await readWithTrainedModel(canvas);
    } catch (error) {
        console.error(error);
        amountDisplay.textContent = "Could not open that image. Please try a JPG or PNG.";
    } finally {
        URL.revokeObjectURL(url);
        scanButton.disabled = uploadButton.disabled = false;
    }
});

// ===== CAMERA AND UPLOADS USE YOUR TRAINED MODEL (runs on the phone) =====
const trainedModel = tmImage.load(MODEL_URL + "model.json", MODEL_URL + "metadata.json");
trainedModel.catch(error => console.error("Model loading error:", error));

async function readWithTrainedModel(canvas) {
    scannedAmount = 0;
    amountDisplay.textContent = "Recognizing banknote...";
    try {
        const predictions = await (await trainedModel).predict(canvas);
        const best = predictions.sort((a, b) => b.probability - a.probability)[0];
        const match = best.className.match(/^(\d+)_Peso(?:_V[12])?$/);

        if (match && best.probability >= 0.90) {
            scannedAmount = Number(match[1]);
            amountDisplay.textContent = "₱" + scannedAmount + " banknote recognized (" +
                (best.probability * 100).toFixed(1) + "% confidence). Please check before confirming.";
        } else {
            amountDisplay.textContent = "Banknote not recognized. Please try again.";
        }
    } catch (error) {
        console.error(error);
        amountDisplay.textContent = "Could not load your trained model. Check your internet and reload.";
    }
}

// ===== CAMERA PHOTO: CHECK SEVERAL VIEWS OF THE SAME BILL =====
// A square picture with the whole framed bill in it, turned by the given angle
function squareView(image, degrees) {
    const size = Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    context.fillStyle = "#808080";
    context.fillRect(0, 0, size, size);
    context.translate(size / 2, size / 2);
    context.rotate(degrees * Math.PI / 180);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    return canvas;
}

async function readCameraPhoto() {
    scannedAmount = 0;
    amountDisplay.textContent = "Recognizing banknote...";
    try {
        const liveModel = await trainedModel;
        await capturedImage.decode(); // the picture inside the frame

        // full photo, close-up of the frame, and the whole bill
        const views = [snapshot, capturedImage, squareView(capturedImage, 0)];
        if (vertical) views.push(squareView(capturedImage, 90), squareView(capturedImage, -90));

        const votes = {};
        let closest = null;
        for (const view of views) {
            const predictions = await liveModel.predict(view);
            const best = predictions.sort((a, b) => b.probability - a.probability)[0];
            const match = best.className.match(/^(\d+)_Peso(?:_V[12])?$/);
            if (!match) continue;
            const value = Number(match[1]);
            if (!closest || best.probability > closest.probability) {
                closest = { value, probability: best.probability };
            }
            if (best.probability >= 0.85) votes[value] = (votes[value] || 0) + 1;
        }

        // accept only if one value clearly has the most sure views
        const ranked = Object.entries(votes).sort((a, b) => b[1] - a[1]);
        if (ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1])) {
            scannedAmount = Number(ranked[0][0]);
            amountDisplay.textContent = "₱" + scannedAmount + " banknote recognized. Please check before confirming.";
        } else if (closest && closest.probability >= 0.50) {
            scannedAmount = closest.value;
            amountDisplay.textContent = "₱" + scannedAmount + " closest match (" +
                Math.round(closest.probability * 100) + "% sure). Check the bill before confirming.";
        } else {
            amountDisplay.textContent = "Banknote not recognized. Please try again.";
        }
    } catch (error) {
        console.error(error);
        amountDisplay.textContent = "Could not scan. Check your internet and reload.";
    }
}

// ===== BOTTOM BAR AND SETTINGS DRAWER =====
document.head.insertAdjacentHTML("beforeend", `<style>
body { padding-bottom:110px; }
.archive-button, .reset-container { display:none !important; }
.savings { padding-bottom:30px; }
#bottomBar { position:fixed; z-index:900; bottom:0; left:0; right:0; max-width:550px; margin:auto; display:flex; justify-content:center; gap:44px; padding:10px 0 calc(8px + env(safe-area-inset-bottom, 0px)); background:#fff; border-radius:20px 20px 0 0; box-shadow:0 -4px 15px rgba(0,0,0,.08); }
#bottomBar button { display:flex; flex-direction:column; align-items:center; gap:3px; width:64px; margin:0; padding:2px; background:none; border:0; box-shadow:none; color:#16834a; font:12px Arial, sans-serif; }
#bottomBar svg { width:32px; height:32px; }
#settingsShade { position:fixed; inset:0; z-index:950; background:rgba(20,45,30,.35); opacity:0; visibility:hidden; transition:.35s; }
#settingsDrawer { position:absolute; top:0; bottom:0; left:0; width:min(70%, 240px); display:flex; flex-direction:column; gap:10px; padding:90px 14px calc(40px + env(safe-area-inset-bottom, 0px)); background:#16834a; border-radius:0 20px 20px 0; transform:translateX(-100%); transition:transform .4s cubic-bezier(.3,1.2,.5,1); }
#settingsShade.open { opacity:1; visibility:visible; }
#settingsShade.open #settingsDrawer { transform:none; }
#settingsDrawer .item { display:flex; align-items:center; gap:14px; width:100%; margin:0; padding:12px 8px; background:none; border:0; box-shadow:none; color:#fff; font:17px Arial, sans-serif; text-align:left; cursor:pointer; }
#settingsDrawer .item > svg { width:34px; height:34px; flex-shrink:0; }
#settingsDrawer #settingsBack { margin-top:auto; }
#settingsDrawer #themeToggle { position:relative; right:auto; bottom:auto; flex-shrink:0; width:48px !important; height:24px !important; }
:root.dark #bottomBar { background:#08160f; border-top:1px solid #39ff6a; }
:root.dark #bottomBar button { color:#4dff88; }
:root.dark #settingsDrawer { background:#0a2e1c; border-right:1px solid #39ff6a; box-shadow:0 0 20px rgba(57,255,106,.35); }
@media (prefers-reduced-motion: reduce) { #settingsShade, #settingsDrawer { transition:none; } }
</style>`);

const lineIcon = paths => `<svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

document.body.insertAdjacentHTML("beforeend", `
<nav id="bottomBar">
  <button type="button" id="settingsButton">${lineIcon('<path d="M5 10h8M23 10h20M5 24h24M39 24h4M5 38h6M21 38h22"/><circle cx="18" cy="10" r="5"/><circle cx="34" cy="24" r="5"/><circle cx="16" cy="38" r="5"/>')}<span>Settings</span></button>
  <button type="button" id="profileButton">${lineIcon('<circle cx="24" cy="24" r="21"/><circle cx="24" cy="19" r="7"/><path d="M10 39c3-7 8-9 14-9s11 2 14 9"/>')}<span>Profile</span></button>
</nav>
<div id="settingsShade">
  <aside id="settingsDrawer" aria-label="Settings">
    <button type="button" class="item" id="settingsReset">${lineIcon('<path d="M9 21a15 15 0 0 1 25-8M39 27a15 15 0 0 1-25 8"/><path d="M36 5v10H26M12 43V33h10"/>')}Reset</button>
    <button type="button" class="item" id="settingsArchive">${lineIcon('<path d="M5 39V9h12l5 6h17v5M5 39l7-19h32l-6 19z"/>')}Archive</button>
    <div class="item" id="settingsTheme"><span>Dark Mode</span></div>
    <button type="button" class="item" id="settingsBack">${lineIcon('<path d="M20 9L6 22l14 13v-8c10-1 17 2 22 11 0-15-8-22-22-22z"/>')}Back</button>
  </aside>
</div>`);

// Move your day/night switch beside the "Dark Mode" label
$("settingsTheme").prepend($("themeToggle"));

const showSettings = open => $("settingsShade").classList.toggle("open", open);

$("settingsButton").addEventListener("click", () => showSettings(true));
$("settingsBack").addEventListener("click", () => showSettings(false));
$("settingsShade").addEventListener("click", event => {
    if (event.target === $("settingsShade")) showSettings(false);
});
$("settingsTheme").querySelector("span").addEventListener("click", () => $("themeToggle").click());

$("settingsReset").addEventListener("click", () => {
    showSettings(false);
    showResetModal(true);
});
$("settingsArchive").addEventListener("click", () => {
    showSettings(false);
    toggleArchive(true);
    archivePanel.scrollIntoView({ behavior: "smooth", block: "center" });
});
// ===== PROFILE =====
document.body.insertAdjacentHTML("beforeend", `
<div id="profileModal" class="reset-modal" style="display:none">
  <div class="reset-modal-content" role="dialog" aria-modal="true" aria-label="Profile">
    <div class="warning-label" id="profileName"></div>
    <p class="reset-warning-text" id="profileId"></p>
    <div class="reset-actions">
      <button type="button" class="cancel-reset" id="profileClose">Close</button>
      <button type="button" class="confirm-reset" id="logoutButton">Log out</button>
    </div>
  </div>
</div>`);

$("profileButton").addEventListener("click", () => {
    $("profileName").textContent = session.name;
    $("profileId").textContent = "User ID: " + readStore(mine("shownId"), session.userId);
    $("profileModal").style.display = "flex";
});
$("profileClose").addEventListener("click", () => $("profileModal").style.display = "none");
$("logoutButton").addEventListener("click", logOut);

// ===== CLEAN NIGHT MODE, NIGHT HEADER VIDEO AND SWITCH LABEL =====
document.head.insertAdjacentHTML("beforeend", `<style>
:root.dark { background:#111214; }
:root.dark body { background:#111214; color:#f3f4f6; }
:root.dark section, :root.dark .savings { background:#1b1d21; border:1px solid #2e3137; box-shadow:none; }
:root.dark h1, :root.dark section h2, :root.dark h3, :root.dark h4, :root.dark #amount, :root.dark #monthlyTotal, :root.dark .deposit-item strong, :root.dark .archive-table th { color:#fff; text-shadow:none; }
:root.dark header p, :root.dark .scanner > p, :root.dark .statistics label, :root.dark #monthlyDeposits, :root.dark .deposit-item p, :root.dark #uploadModal small { color:#a1a1aa; }
:root.dark button:where(:not(.delete-x, #themeToggle)), :root.dark #successDone { background:#f3f4f6; color:#111214; border:1px solid #f3f4f6; box-shadow:none; }
:root.dark #scanButton, :root.dark #uploadButton { color:#111214; }
:root.dark #result, :root.dark #monthPicker, :root.dark .archive-panel, :root.dark .deposit-status, :root.dark #uploadModal .drop { background:#24272c; color:#f3f4f6; border-color:#34383f; }
:root.dark .archive-table { background:#1b1d21; }
:root.dark .archive-table th { background:#24272c; }
:root.dark .archive-table td, :root.dark .deposit-item { color:#f3f4f6; border-color:#2e3137; }
:root.dark .reset-modal-content, :root.dark #deleteModal .card, :root.dark #uploadModal .card, :root.dark #successModal .card { background:#1b1d21; border:1px solid #3a3e45; box-shadow:none; }
:root.dark #bottomBar { background:#1b1d21; border-top:1px solid #2e3137; }
:root.dark #bottomBar button { background:none; border:0; color:#f3f4f6; }
:root.dark #settingsDrawer { background:#1b1d21; border-right:1px solid #34383f; box-shadow:none; }
:root.dark #settingsDrawer button.item { background:none; border:0; color:#fff; }
:root.dark #themeToggle { box-shadow:none; }
:root.dark #themeToggle .knob circle.base { fill:#3a3e45; }
:root.dark .savings { background:#000; }
:root.dark .savings::after { background:rgba(0,0,0,.15); }
</style>`);

const themeLabel = $("settingsTheme").querySelector("span");

function matchTheme() {
    const dark = document.documentElement.classList.contains("dark");
    themeLabel.textContent = dark ? "Dark Mode" : "Light Mode";

    const video = dark ? "night.mp4" : "wallpaper.mp4";
    if (wallpaper.getAttribute("src") !== video) {
        wallpaper.src = video;
        wallpaper.play().catch(() => {});
    }
}

new MutationObserver(matchTheme).observe(document.documentElement, { attributeFilter: ["class"] });
matchTheme();

// ===== LOADING SPINNER AND SUCCESS SOUND =====
const successSound = new Audio("success.mp3");
successSound.preload = "auto";

// Phones only allow sound after a tap, so prepare it when Confirm is tapped
function unlockSuccessSound() {
    successSound.muted = true;
    successSound.play().then(() => {
        successSound.pause();
        successSound.currentTime = 0;
    }).catch(() => {});
}

document.head.insertAdjacentHTML("beforeend", `<style>
#loadingScreen { position:fixed; inset:0; z-index:9999; display:none; align-items:center; justify-content:center; background:rgba(255,255,255,.45); touch-action:none; }
#loadingScreen .spinner { position:relative; width:90px; height:90px; animation:spinDots .8s steps(8) infinite; }
#loadingScreen i { position:absolute; left:35px; top:35px; width:20px; height:20px; border-radius:50%; background:#222; }
:root.dark #loadingScreen { background:rgba(0,0,0,.55); }
:root.dark #loadingScreen i { background:#fff; }
@keyframes spinDots { to { transform:rotate(360deg); } }
</style>`);

const dots = [.2, .2, .2, .2, .2, .5, .75, 1].map((opacity, i) =>
    `<i style="opacity:${opacity}; transform:rotate(${i * 45}deg) translateY(-35px)"></i>`).join("");
document.body.insertAdjacentHTML("beforeend",
    `<div id="loadingScreen" role="status" aria-label="Saving your deposit"><div class="spinner">${dots}</div></div>`);

function showLoading(show) {
    $("loadingScreen").style.display = show ? "flex" : "none";
}

// ===== DOWNLOAD SAVING LISTS =====
function readDownloads() {
    try { return JSON.parse(localStorage.getItem(mine("downloads"))) || []; } catch (error) { return []; }
}

function writeDownloads(list) {
    try {
        localStorage.setItem(mine("downloads"), JSON.stringify(list));
    } catch (error) {
        alert("Could not update the Downloads list on this device.");
    }
}

function downloadList(list) {
    const rows = archivedTransactions.filter(t => list.id.startsWith("old-")
        ? !t.listId && monthOf(t.date) === list.id.slice(4)
        : t.listId === list.id);
    if (!rows.length) return alert("No transactions were found for this list. Check that you deployed the new Code.gs.");

    const sheet = {
        name: "Savings " + formatDate(list.start),
        total: peso(list.total),
        rows: [["Amount (PHP)", "Date", "Time", "Status"],
            ...rows.map(t => [Number(t.amount).toFixed(2), formatDate(t.date), formatTime(t.time), t.status]),
            [Number(list.total).toFixed(2), "TOTAL", "", ""]]
    };

    const csv = "\ufeff" + sheet.rows.map(row =>
        row.map(cell => '"' + String(cell).replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = sheet.name.replace(/[^a-z0-9]+/gi, "_") + ".csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);

    writeDownloads([...readDownloads(), sheet]); // oldest first, newest last
    showToast();
    addNotice("download", "Successful download:", "View your Downloads");
}

document.head.insertAdjacentHTML("beforeend", `<style>
#deleteMessage a { color:#16834a; font-weight:bold; text-decoration:underline; }
#toast { position:fixed; z-index:10000; top:24px; left:50%; transform:translate(-50%, -150%); visibility:hidden; display:flex; align-items:center; gap:8px; padding:16px 26px; border-radius:16px; background:#fff; color:#16834a; font-weight:bold; box-shadow:0 6px 25px rgba(0,0,0,.2); transition:.35s; }
#toast.show { transform:translate(-50%, 0); visibility:visible; }
#toast svg { width:20px; height:20px; }
#downloadsModal { position:fixed; inset:0; z-index:9996; display:none; align-items:center; justify-content:center; padding:20px; background:rgba(20,45,30,.45); }
#downloadsModal .card { width:100%; max-width:420px; max-height:80vh; display:flex; flex-direction:column; padding:18px; border-radius:18px; background:#fff; animation:successPop .4s cubic-bezier(.3,1.5,.5,1); }
#downloadsModal h2 { margin-bottom:12px; text-align:center; color:#16834a; font-size:20px; }
#downloadsBody { overflow:auto; min-height:60px; }
#downloadsList { padding:8px 14px; border-radius:14px; background:#16834a; color:#fff; }
.download-row { display:flex; align-items:center; gap:10px; }
#downloadsModal .download-open { flex:1; width:auto; margin:0; padding:10px 0; background:none; border:0; box-shadow:none; color:#fff; text-align:left; font:14px Arial, sans-serif; }
#downloadsModal .download-remove { flex-shrink:0; width:22px; height:22px; margin:0; padding:0; border:0; border-radius:50%; background:#d40000; box-shadow:none; display:flex; align-items:center; justify-content:center; }
.download-remove::before { content:""; width:12px; height:4px; border-radius:2px; background:#fff; }
#downloadsModal .footer { margin:12px 0 0; padding:11px; font:bold 14px Arial, sans-serif; }
:root.dark #deleteMessage a { color:#fff; }
:root.dark #toast { background:#1b1d21; color:#fff; border:1px solid #3a3e45; }
:root.dark #downloadsModal .card { background:#1b1d21; border:1px solid #3a3e45; }
:root.dark #downloadsModal h2 { color:#fff; }
:root.dark #downloadsList { background:#24272c; }
:root.dark #downloadsModal .download-open { background:none; border:0; color:#fff; }
:root.dark #downloadsModal .download-remove { background:#d40000; border:0; }
</style>`);

document.body.insertAdjacentHTML("beforeend", `
<div id="toast" role="status">Downloaded
  <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#00b414"/><path d="M8 17l5.5 5.5L24 11" fill="none" stroke="#fff" stroke-width="4"/></svg>
</div>
<div id="downloadsModal">
  <div class="card" role="dialog" aria-modal="true" aria-label="Downloads">
    <h2 id="downloadsTitle">Downloads</h2>
    <div id="downloadsBody"></div>
    <button type="button" class="footer" id="downloadsBack">Back</button>
  </div>
</div>`);

let toastTimer;
function showToast() {
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2500);
}

let viewingSheet = false;

// Only the name can be changed; the date and amount always stay
const sheetDate = sheet => sheet.name.replace(/^Savings /, "");
const sheetName = sheet => {
    // also cleans up earlier renames that included the date and amount
    const name = (sheet.title || "Savings").split(sheetDate(sheet))[0].trim();
    return name || "Savings";
};
const sheetTitle = sheet => sheetName(sheet) + " " + sheetDate(sheet) + " - " + sheet.total;

const openButton = (sheet, i) =>
    `<button type="button" class="download-open" data-open="${i}">${escapeHTML(sheetTitle(sheet))}</button>`;

function showDownloads() {
    viewingSheet = false;
    $("downloadsTitle").textContent = "Downloads";
    const list = readDownloads(); // saved oldest first
    $("downloadsBody").innerHTML = list.length ? list.map((sheet, i) => `
        <div class="download-row">
            ${openButton(sheet, i)}
            <button type="button" class="download-rename" data-rename="${i}" aria-label="Rename">
                <svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M5 21L20 6l6 6-15 15H5z"/><path stroke="currentColor" stroke-width="3" d="M15 28h14"/></svg>
            </button>
            <button type="button" class="download-remove" data-remove="${i}" aria-label="Remove"></button>
        </div>`).join("") : "<p>No downloads yet.</p>";
    $("downloadsModal").style.display = "flex";
}

function openSheet(sheet) {
    viewingSheet = true;
    $("downloadsTitle").textContent = sheetTitle(sheet);
    $("downloadsBody").innerHTML = '<table class="archive-table" style="min-width:100%">' +
        sheet.rows.map((row, i) => "<tr>" + row.map(cell =>
            (i ? "<td>" : "<th>") + escapeHTML(cell) + (i ? "</td>" : "</th>")).join("") + "</tr>").join("") +
        "</table>";
}

// The name becomes a text box; Enter or tapping outside saves it
function renameSheet(row, index) {
    const current = row.querySelector(".download-open");
    if (!current) return;

    const input = document.createElement("input");
    input.className = "download-input";
    input.maxLength = 30;
    input.value = sheetName(readDownloads()[index]);
    current.replaceWith(input);
    input.focus();
    input.select();

    let cancelled = false;
    input.addEventListener("keydown", event => {
        if (event.key === "Escape") cancelled = true;
        if (event.key === "Enter" || event.key === "Escape") input.blur();
    });
    input.addEventListener("blur", () => {
        if (!input.isConnected) return;
        const list = readDownloads();
        const name = input.value.trim();
        if (!cancelled && name) {
            list[index].title = name;
            writeDownloads(list);
        }
        input.outerHTML = openButton(list[index], index);
    });
}

$("downloadsBody").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { open, rename, remove } = button.dataset;
    if (open) return openSheet(readDownloads()[Number(open)]);
    if (rename) return renameSheet(button.closest(".download-row"), Number(rename));

    const list = readDownloads();
    list.splice(Number(remove), 1); // removed at once, no warning
    writeDownloads(list);
    showDownloads();
});

$("downloadsBack").addEventListener("click", () => {
    if (viewingSheet) return showDownloads();
    $("downloadsModal").style.display = "none";
});

$("settingsArchive").insertAdjacentHTML("afterend",
    `<button type="button" class="item" id="settingsDownload">${lineIcon('<path d="M24 6v25M14 22l10 10 10-10M7 31v9h34v-9"/>')}Download</button>`);

$("settingsDownload").addEventListener("click", () => {
    showSettings(false);
    showDownloads();
});

// ===== DOWNLOADS BOX DESIGN =====
document.head.insertAdjacentHTML("beforeend", `<style>
#downloadsModal .card { padding:0; overflow:hidden; }
#downloadsModal h2 { margin:0; padding:16px; background:#eaf5ee; overflow-wrap:anywhere; }
#downloadsBody { padding:0 14px; }
#downloadsBody p { padding:20px 0; text-align:center; }
.download-row { padding:6px 0; border-bottom:1px solid #e3ece6; }
#downloadsModal .download-open { color:#3f4a43; font-size:15px; overflow-wrap:anywhere; }
.download-input { flex:1; min-width:0; padding:8px; border:1px solid #16834a; border-radius:8px; font:15px Arial, sans-serif; }
#downloadsModal .download-rename { flex-shrink:0; width:36px; height:36px; margin:0; padding:5px; background:none; border:0; box-shadow:none; color:#2f5d36; }
.download-rename svg { width:100%; height:100%; }
#downloadsModal .footer { align-self:flex-start; width:56px; height:46px; margin:6px 10px; padding:6px; background:none; border:0; box-shadow:none; color:#1e8e5a; }
.footer svg { width:100%; height:100%; }
:root.dark #downloadsModal h2 { background:#24272c; }
:root.dark .download-row { border-color:#2e3137; }
:root.dark #downloadsModal .download-open { color:#fff; }
:root.dark .download-input { background:#24272c; color:#fff; border-color:#a1a1aa; }
:root.dark #downloadsModal .download-rename, :root.dark #downloadsModal .footer { background:none; border:0; color:#fff; }
</style>`);

$("downloadsBack").setAttribute("aria-label", "Back");
$("downloadsBack").innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="currentColor" d="M20 7L4 22l16 15v-9c12-1 19 2 24 13 0-18-9-25-24-25z"/></svg>';

// ===== UPLOAD, SCANNER AND VOICE COMMAND ROW =====
document.head.insertAdjacentHTML("beforeend", `<style>
.scan-row { gap:16px; align-items:flex-start; }
.scan-item { display:flex; flex-direction:column; align-items:center; gap:6px; width:92px; }
.scan-item span { color:#00777b; font:bold 12px Arial, sans-serif; text-align:center; }
.scan-row #voiceButton { position:relative; display:flex; align-items:center; justify-content:center; width:84px; height:84px; margin:0; padding:0; border-radius:14px; touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
#voiceButton svg { width:54px; height:54px; pointer-events:none; }
.scan-row #scanButton, .scan-row #uploadButton, .scan-row #voiceButton { color:#fff; }
:root.dark .scan-row #scanButton, :root.dark .scan-row #uploadButton, :root.dark .scan-row #voiceButton { background:#16834a; border-color:#16834a; color:#fff; }
:root.dark .scan-item span { color:#fff; text-shadow:none; }
#voiceButton.listening { animation:voicePulse .9s ease-in-out infinite; }
#voiceButton.listening::before, #voiceButton.listening::after { content:""; position:absolute; inset:0; border:3px solid #00a3a8; border-radius:14px; animation:voiceWave 1.4s ease-out infinite; pointer-events:none; }
#voiceButton.listening::after { animation-delay:.7s; }
@keyframes voicePulse { 50% { transform:scale(1.14); } }
@keyframes voiceWave { from { transform:scale(1); opacity:.9; } to { transform:scale(1.6); opacity:0; } }
@media (prefers-reduced-motion: reduce) { #voiceButton.listening, #voiceButton.listening::before, #voiceButton.listening::after { animation:none; } }
</style>`);

scanRow.insertAdjacentHTML("beforeend", `
<button type="button" id="voiceButton" aria-label="Voice command: hold and say the amount">
  <svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round">
    <rect x="17" y="5" width="14" height="24" rx="7" fill="currentColor"/>
    <path d="M10 22a14 14 0 0 0 28 0M24 36v7M17 43h14"/>
  </svg>
</button>`);

const voiceButton = $("voiceButton");

// Order: Upload, Scanner, Voice Command, each with its name below
[[uploadButton, "Upload"], [scanButton, "Scanner"], [voiceButton, "Voice"]].forEach(([button, name]) => {
    const item = document.createElement("div");
    item.className = "scan-item";
    item.append(button);
    item.insertAdjacentHTML("beforeend", `<span>${name}</span>`);
    scanRow.append(item);
});

// ===== VOICE COMMAND (hold the button and say the amount) =====
const spokenAmounts = {
    "20": 20, "twenty": 20, "dalawampu": 20,
    "50": 50, "fifty": 50, "limampu": 50,
    "100": 100, "one hundred": 100, "a hundred": 100, "hundred": 100, "isang daan": 100,
    "200": 200, "two hundred": 200, "dalawang daan": 200,
    "500": 500, "five hundred": 500, "limang daan": 500,
    "1000": 1000, "one thousand": 1000, "a thousand": 1000, "thousand": 1000, "isang libo": 1000
};
// other ways a phone may write what you said (English, Tagalog, Bisaya/Spanish numbers)
Object.assign(spokenAmounts, {
    "bente": 20, "beinte": 20, "baynte": 20,
    "singkwenta": 50, "singkuwenta": 50, "singkwinta": 50,
    "a 100": 100, "1 hundred": 100, "isandaan": 100, "isang daang": 100, "sandaan": 100, "syento": 100, "siento": 100,
    "2 hundred": 200, "to hundred": 200, "too hundred": 200, "dalawang daang": 200, "dos syentos": 200, "dos siyentos": 200,
    "5 hundred": 500, "limang daang": 500, "kinyentos": 500, "singko syentos": 500,
    "1k": 1000, "1 thousand": 1000, "one grand": 1000, "isang libong": 1000, "sanlibo": 1000, "mil": 1000
});

// turns "₱1,000 pesos" or "P 100" into a bill value (0 = not a bill)
function billFromSpeech(said) {
    const words = said.toLowerCase()
        .replace(/[₱,.!?]|pesos?|php|piso|\bbill\b/g, "")
        .replace(/-/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^p ?(?=\d)/, "")
        .replace(/(\d) (?=000$)/, "$1");
    return spokenAmounts[words] || 0;
}

const SpeechAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

function startListening() {
    if (recognition || scanButton.disabled) return;
    if (!SpeechAPI) return alert("Voice command is not supported in this browser. Please use Chrome.");

    stopCamera();
    camera.style.display = "none";
    capturedImage.style.display = "none";
    setScanLabel("SCAN BANKNOTE");
    scannedAmount = 0;
    amountDisplay.textContent = "Listening... say the amount.";

    let heard = false;
    recognition = new SpeechAPI();
    recognition.lang = "en-PH";
    recognition.maxAlternatives = 5; // ask the phone for its other guesses too
    recognition.onresult = event => {
        heard = true;
        const guesses = Array.from(event.results[0], guess => guess.transcript);
        const said = guesses[0];
        // the first guess that is exactly a bill value wins
        scannedAmount = guesses.map(billFromSpeech).find(Boolean) || 0;
        amountDisplay.textContent = scannedAmount
            ? "₱" + scannedAmount + " heard. Tap Confirm Deposit to save."
            : "I heard \"" + said + "\". Please say only a bill value.";
    };
    recognition.onerror = event => {
        heard = true;
        amountDisplay.textContent = event.error === "not-allowed"
            ? "Please allow the microphone, then try again."
            : "Could not hear you (" + event.error + "). Please try again.";
    };
    recognition.onend = () => {
        recognition = null;
        voiceButton.classList.remove("listening");
        if (!heard) amountDisplay.textContent = "Nothing heard. Hold the button while you speak.";
    };
    recognition.start();
    voiceButton.classList.add("listening");
}

function stopListening() {
    const current = recognition;
    // phones often cut off the last word, so keep listening a little longer
    if (current) setTimeout(() => current.stop(), 700);
    voiceButton.classList.remove("listening");
}

voiceButton.addEventListener("pointerdown", event => {
    voiceButton.setPointerCapture(event.pointerId);
    startListening();
});
voiceButton.addEventListener("pointerup", stopListening);
voiceButton.addEventListener("pointercancel", stopListening);
voiceButton.addEventListener("contextmenu", event => event.preventDefault());
voiceButton.addEventListener("keydown", event => {
    if ((event.key === " " || event.key === "Enter") && !event.repeat) startListening();
});
voiceButton.addEventListener("keyup", event => {
    if (event.key === " " || event.key === "Enter") stopListening();
});

// ===== SMALLER SCAN BUTTONS =====
document.head.insertAdjacentHTML("beforeend", `<style>
.scan-row #scanButton, .scan-row #uploadButton, .scan-row #voiceButton { width:62px; height:62px; border-radius:12px; }
.scan-row #scanButton svg, .scan-row #uploadButton svg, .scan-row #voiceButton svg { width:40px; height:40px; }
.scan-item { width:72px; }
#voiceButton.listening::before, #voiceButton.listening::after { border-radius:12px; }
</style>`);

// ===== CAMERA TARGET LOCK, FLASHLIGHT AND GUIDE TEXT =====
document.head.insertAdjacentHTML("beforeend", `<style>
.cam-box .corner { transition:border-color .2s; animation:seekTL 1.6s ease-in-out infinite; }
.cam-box .corner.tr { animation-name:seekTR; }
.cam-box .corner.bl { animation-name:seekBL; }
.cam-box .corner.br { animation-name:seekBR; }
@keyframes seekTL { 50% { transform:translate(9px, 7px); } }
@keyframes seekTR { 50% { transform:translate(-9px, 7px); } }
@keyframes seekBL { 50% { transform:translate(9px, -7px); } }
@keyframes seekBR { 50% { transform:translate(-9px, -7px); } }
.cam-box.locked .corner { border-color:#39e07a; animation:none; }
.cam-box.locked .tl { animation:lockTL .4s ease-out forwards; }
.cam-box.locked .tr { animation:lockTR .4s ease-out forwards; }
.cam-box.locked .bl { animation:lockBL .4s ease-out forwards; }
.cam-box.locked .br { animation:lockBR .4s ease-out forwards; }
@keyframes lockTL { 60% { transform:translate(18px, 14px); } 100% { transform:translate(12px, 9px); } }
@keyframes lockTR { 60% { transform:translate(-18px, 14px); } 100% { transform:translate(-12px, 9px); } }
@keyframes lockBL { 60% { transform:translate(18px, -14px); } 100% { transform:translate(12px, -9px); } }
@keyframes lockBR { 60% { transform:translate(-18px, -14px); } 100% { transform:translate(-12px, -9px); } }
#lockRing { position:absolute; left:50%; top:50%; width:46px; height:46px; margin:-23px; border:3px solid #39e07a; border-radius:50%; opacity:0; pointer-events:none; }
.cam-box.locked #lockRing { animation:lockRing .5s ease-out forwards; }
@keyframes lockRing { from { transform:scale(2.2); opacity:0; } to { transform:scale(1); opacity:1; } }
#camHint { position:absolute; left:8px; right:8px; bottom:6px; color:#fff; font:12px Arial, sans-serif; text-align:center; text-shadow:0 1px 4px #000; pointer-events:none; }
.cam-box #flashButton { position:absolute; top:10px; left:46px; z-index:2; width:28px; height:28px; margin:0; padding:5px; border:0; border-radius:50%; background:rgba(0,0,0,.35); box-shadow:none; color:#fff; }
.cam-box #flashButton[aria-pressed="true"] { background:#ffd21f; color:#222; }
.cam-box.vertical #flashButton { left:44px; }
#flashButton svg { display:block; width:100%; height:100%; }
@media (prefers-reduced-motion: reduce) { .cam-box .corner, .cam-box.locked .corner, .cam-box.locked #lockRing { animation:none; } .cam-box.locked #lockRing { opacity:1; } }
</style>`);

camBox.insertAdjacentHTML("beforeend", `
<span id="lockRing"></span>
<span id="camHint"></span>
<button type="button" id="flashButton" aria-label="Flashlight" aria-pressed="false">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 2L4 14h6l-1 8 11-13h-7z"/></svg>
</button>`);

const flashButton = $("flashButton");

flashButton.addEventListener("click", async () => {
    const track = cameraStream && cameraStream.getVideoTracks()[0];
    if (!track) return;
    const on = flashButton.getAttribute("aria-pressed") !== "true";
    try {
        if (!track.getCapabilities || !track.getCapabilities().torch) throw new Error("No flashlight");
        await track.applyConstraints({ advanced: [{ torch: on }] });
        flashButton.setAttribute("aria-pressed", String(on));
    } catch (error) {
        alert("The flashlight is not available on this camera or browser.");
    }
});

function setLock(locked) {
    camBox.classList.toggle("locked", locked);
    $("camHint").textContent = locked ? "Locked! Tap the Scanner button" : "Place the bill inside the frame";
}

let lockSession = 0;

// Checks the live picture with your trained model while the camera is open
async function watchForBill() {
    const session = ++lockSession;
    let lastLabel = "", hits = 0;
    setLock(false);
    try {
        const liveModel = await trainedModel;
        while (session === lockSession && cameraStream) {
            const predictions = await liveModel.predict(camera);
            if (session !== lockSession) break;
            const best = predictions.sort((a, b) => b.probability - a.probability)[0];
            const isBill = /^\d+_Peso/.test(best.className) && best.probability >= 0.95;

            hits = isBill ? (best.className === lastLabel ? hits + 1 : 1) : 0;
            lastLabel = best.className;
            setLock(hits >= 3); // three clear readings in a row
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    } catch (error) {
        console.warn("Target lock unavailable:", error);
    }
}

camera.addEventListener("playing", watchForBill);
camera.addEventListener("emptied", () => {
    lockSession++;
    setLock(false);
    flashButton.setAttribute("aria-pressed", "false");
});
// ===== OFFLINE APP FILES AND AUTO SYNC =====
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.error);
window.addEventListener("online", () => loadSavingsRecords());

// ===== LIME AND CHARCOAL THEME (Dark Mode) =====
document.head.insertAdjacentHTML("beforeend", `<style>
:root.dark, :root.dark body { background:#121411; color:#fff; }
:root.dark section, :root.dark .savings { background:#1f211e; border:0; border-radius:28px; box-shadow:none; }
:root.dark .savings { background:none; text-align:left; padding:20px 8px 56px; }
:root.dark .savings .wallpaper, :root.dark .savings::after { display:none; }
:root.dark .savings p { color:#d6d8d4; }
:root.dark #totalSavings { color:#fff; font-size:36px; }
:root.dark button:where(:not(.delete-x, .archive-month-link, #themeToggle)), :root.dark #successDone { background:#9fe870; color:#163300; border:0; border-radius:999px; box-shadow:none; }
:root.dark .scan-row #scanButton, :root.dark .scan-row #uploadButton, :root.dark .scan-row #voiceButton { background:#9fe870; border:0; border-radius:50%; color:#163300; }
:root.dark .scan-item span { color:#9fe870; }
:root.dark #archiveButton, :root.dark #rotateButton, :root.dark .reset-button:where(*), :root.dark #backToArchive, :root.dark #cancelReset, :root.dark #deleteCancel { background:#1d3310; color:#9fe870; }
:root.dark #archiveButton { border-radius:16px; }
:root.dark #deleteModal #deleteConfirm { background:#dc2626; color:#fff; }
:root.dark #result, :root.dark #monthPicker, :root.dark .archive-panel, :root.dark #uploadModal .drop, :root.dark #downloadsList, :root.dark .archive-table th { background:#2c2f2a; border-color:#3a3d37; color:#fff; }
:root.dark .archive-table { background:#1f211e; }
:root.dark .deposit-status { background:#1d3310; color:#9fe870; }
:root.dark .deposit-item strong { color:#9fe870; }
:root.dark .reset-modal-content, :root.dark #deleteModal .card, :root.dark #uploadModal .card, :root.dark #successModal .card, :root.dark #downloadsModal .card, :root.dark #toast { background:#1f211e; border:0; }
:root.dark #bottomBar, :root.dark #settingsDrawer { background:#1a1c19; border-color:#2c2f2a; }
:root.dark #bottomBar button { background:none; color:#b9bcb6; border-radius:12px; }
:root.dark #bottomBar button:first-child { color:#9fe870; }
:root.dark #settingsDrawer button.item { background:none; color:#fff; }
</style>`);

// ===== TOTAL SAVINGS BOX =====
document.head.insertAdjacentHTML("beforeend", `<style>
:root.dark .savings { background:linear-gradient(90deg, #003a3a, #007a63); border-radius:20px; padding:30px 20px 56px; text-align:center; }
:root.dark .savings p { color:#e0f5e8; }
</style>`);

// ===== NOTIFICATIONS =====
document.head.insertAdjacentHTML("beforeend", `<style>
#bottomBar { gap:26px; }
#bottomBar button { width:78px; }
:root.dark #bottomBar button, :root.dark #bottomBar button:first-child { color:#9ee66f; }
#notifyButton { position:relative; }
.badge { position:absolute; top:-2px; right:18px; min-width:17px; height:17px; padding:0 4px; border-radius:9px; background:#e02b2b; color:#fff; font:bold 11px/17px Arial, sans-serif; }
.badge:empty { display:none; }
#notifyButton.unread svg { transform-origin:50% 8%; animation:ring 2.2s ease-in-out infinite; }
@keyframes ring { 0%, 55%, 100% { transform:rotate(0); } 62% { transform:rotate(18deg); } 70% { transform:rotate(-16deg); } 78% { transform:rotate(12deg); } 86% { transform:rotate(-8deg); } }
.ghost { position:absolute; left:23px; top:0; width:32px; pointer-events:none; opacity:0; animation:floatUp 1.3s ease-out 3; }
.ghost .badge { right:-6px; }
@keyframes floatUp { 0% { opacity:0; transform:translateY(0) scale(.7); } 25% { opacity:1; } 100% { opacity:0; transform:translateY(-58px) scale(1.15); } }
#messageList { max-height:50vh; overflow-y:auto; margin-bottom:16px; text-align:left; }
.message-item { padding:12px 0; border-bottom:1px solid rgba(128,128,128,.3); font-size:14px; line-height:1.5; white-space:pre-line; overflow-wrap:anywhere; }
.message-item a { color:#16834a; font-weight:bold; }
.message-item small { display:block; opacity:.6; }
:root.dark .message-item a { color:#9ee66f; }
#notifyClose { width:100%; }
@media (prefers-reduced-motion: reduce) { #notifyButton.unread svg, .ghost { animation:none; } }
</style>`);

const bellIcon = lineIcon('<path fill="currentColor" d="M12 34V21a12 12 0 0 1 24 0v13l4 4H8zM20 43h8M24 9V5"/>');
$("profileButton").insertAdjacentHTML("afterend",
    `<button type="button" id="notifyButton">${bellIcon}<b class="badge" id="badge"></b><span>Notification</span></button>`);
document.body.insertAdjacentHTML("beforeend", `
<div id="notifyModal" class="reset-modal" style="display:none">
  <div class="reset-modal-content" role="dialog" aria-modal="true" aria-label="Notifications">
    <div class="warning-label">Notifications</div>
    <div id="messageList"></div>
    <div class="reset-actions"><button type="button" class="cancel-reset" id="notifyClose">Close</button></div>
  </div>
</div>`);

let messages = [], lastUnread = 0;
const unread = () => {
    const seen = new Set(readStore(mine("seen"), []));
    return allMessages().filter(m => !seen.has(m.id)).length;
};
const allMessages = () => [...messages, ...readStore(mine("notices"), [])]
    .filter(m => !readStore(mine("cleared"), []).includes(m.id))
    .sort((a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));

function addNotice(type, text, link) {
    const now = new Date().toISOString();
    writeStore(mine("notices"), [...readStore(mine("notices"), []),
        { id: type + now, type, date: now, text, link }].slice(-20));
    showBadge();
}

function showBadge() {
    const count = unread();
    $("badge").textContent = count || "";
    $("notifyButton").classList.toggle("unread", count > 0);
    if (count > lastUnread) {
        // the bell floating up is only an effect for a new message
        const ghost = document.createElement("span");
        ghost.className = "ghost";
        ghost.innerHTML = bellIcon + `<b class="badge">${count}</b>`;
        $("notifyButton").append(ghost);
        setTimeout(() => ghost.remove(), 4000);
    }
    lastUnread = count;
}

function showMessages(list) {
    messages = list;
    showBadge();
}

$("notifyButton").addEventListener("click", () => {
    $("messageList").innerHTML = allMessages().reverse().map(m => `
        <div class="message-item">${escapeHTML(m.text).replace(/https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/g,
            url => `<a href="${url}" target="_blank" rel="noopener">Open my sheet</a>`)}${m.reset ? ` <a href="${escapeHTML(m.reset)}" target="_blank" rel="noopener">Reset Password</a>` : ""}${m.link ? " " + m.link.replace(/\.$/, "") : ""}<small>${m.date ? formatDate(m.date) : ""}</small></div>`
    ).join("") || "<p>No messages yet.</p>";
    $("notifyModal").style.display = "flex";
    writeStore(mine("seen"), allMessages().map(m => m.id));
    showBadge();
});
$("notifyClose").addEventListener("click", () => $("notifyModal").style.display = "none");

// check for new messages every 30 seconds while the app is open
async function checkMessages() {
    if (!session || document.hidden || !navigator.onLine) return;
    try { showMessages((await postToServer({ action: "messages" })).messages); }
    catch (error) { console.warn(error); }
}
setInterval(checkMessages, 30000);
document.addEventListener("visibilitychange", checkMessages);

if (session) showBadge();

// ===== X BUTTON: CLEAR THE INBOX =====
document.head.insertAdjacentHTML("beforeend", `<style>
.notify-title { position:relative; padding:0 34px; }
#clearInbox { position:absolute; right:0; top:50%; margin:-9px 0 0; }
#clearInbox { transition:transform .35s; }
#clearInbox:active { transform:rotate(180deg) scale(1.3); }
.message-item.leaving { animation:swipeAway .4s ease-in forwards; }
@keyframes swipeAway { to { transform:translateX(110%); opacity:0; } }
#messageList { overflow-x:hidden; }
@media (prefers-reduced-motion: reduce) { .message-item.leaving { animation-duration:.01s; } }
</style>`);

const notifyTitle = $("notifyModal").querySelector(".warning-label");
notifyTitle.classList.add("notify-title");
notifyTitle.insertAdjacentHTML("beforeend",
    '<button type="button" class="delete-x" id="clearInbox" aria-label="Clear all notifications">×</button>');

$("clearInbox").addEventListener("click", () => {
    const ids = allMessages().map(m => m.id);
    if (!ids.length) return;
    const items = [...$("messageList").querySelectorAll(".message-item")];
    items.forEach((item, i) => {
        item.style.animationDelay = Math.min(i, 6) * 0.08 + "s";
        item.classList.add("leaving");
    });
    setTimeout(() => {
        writeStore(mine("cleared"), [...readStore(mine("cleared"), []), ...ids].slice(-200));
        writeStore(mine("notices"), []);
        $("messageList").innerHTML = "<p>No messages yet.</p>";
        showBadge();
    }, 450 + Math.min(items.length, 6) * 80);
});

// ===== FEEDBACK AND GREEN DRAWER ICONS =====
document.head.insertAdjacentHTML("beforeend", `<style>
#settingsDrawer .item > svg { color:#9ee66f; }
#settingsDrawer #themeToggle, :root.dark #settingsDrawer #themeToggle { background:#9ee66f; box-shadow:none; }
:root.dark #settingsDrawer #themeToggle .knob circle.base { fill:#1b1d21; }
:root.dark #settingsDrawer #themeToggle .moon { fill:#9ee66f; }
#feedbackModal { position:fixed; inset:0; z-index:9990; display:none; overflow-y:auto; background:#121411; font-family:"Josefin Sans", sans-serif; }
#feedbackModal form { max-width:420px; margin:auto; padding:56px 22px 40px; }
#feedbackModal h2 { margin:0 0 26px; text-align:center; color:#9ee66f; font:700 34px "League Spartan", sans-serif; }
#feedbackModal label { display:block; margin:14px 0 6px 18px; color:#9ee66f; font-size:14px; }
#feedbackModal input, #feedbackModal textarea { width:100%; padding:13px 20px; border:0; border-radius:24px; background:#f6f6f6; color:#222; font:16px "Josefin Sans", sans-serif; outline:none; }
#feedbackModal textarea { height:140px; resize:none; border-radius:22px; }
#feedbackModal #feedbackSubmit { display:block; width:180px; margin:30px auto 0; padding:12px; border:0; border-radius:999px; background:#9ee66f; color:#163300; font:20px "Josefin Sans", sans-serif; }
#feedbackModal #feedbackClose { position:absolute; top:14px; right:14px; width:34px; height:34px; margin:0; padding:0; border:0; border-radius:50%; background:#2c2f2a; color:#9ee66f; font-size:22px; }
#feedbackStatus { min-height:20px; margin-top:12px; text-align:center; color:#fff; font-size:14px; }
</style>`);

$("settingsBack").insertAdjacentHTML("beforebegin",
    `<button type="button" class="item" id="settingsFeedback">${lineIcon('<path d="M5 8h28v22H15l-8 7v-7H5zM12 16h14M12 23h14M37 18h6v20h-3v6l-7-6H21v-4"/>')}Feedback</button>`);

document.body.insertAdjacentHTML("beforeend", `
<div id="feedbackModal" role="dialog" aria-modal="true" aria-label="Feedback form">
  <button type="button" id="feedbackClose" aria-label="Close">×</button>
  <form id="feedbackForm">
    <h2>Feedback Form</h2>
    <label for="fbName">Name:</label><input id="fbName" placeholder="Enter Name" maxlength="60" required>
    <label for="fbEmail">Email:</label><input id="fbEmail" type="email" placeholder="Enter email" maxlength="100" required>
    <label for="fbSubject">Subject:</label><input id="fbSubject" placeholder="Enter subject" maxlength="100" required>
    <label for="fbMessage">Message:</label><textarea id="fbMessage" placeholder="Enter message" maxlength="2000" required></textarea>
    <button id="feedbackSubmit">Submit</button>
    <p id="feedbackStatus" aria-live="polite"></p>
  </form>
</div>`);

function showFeedback(show) {
    $("feedbackModal").style.display = show ? "block" : "none";
    $("feedbackStatus").textContent = "";
}

$("settingsFeedback").addEventListener("click", () => {
    showSettings(false);
    showFeedback(true);
});
$("feedbackClose").addEventListener("click", () => showFeedback(false));

$("feedbackForm").addEventListener("submit", async event => {
    event.preventDefault();
    const status = $("feedbackStatus"), button = $("feedbackSubmit");
    if (!navigator.onLine) return status.textContent = "Connect to the internet to send feedback.";
    button.disabled = true;
    status.textContent = "Sending...";
    try {
        await postToServer({ action: "feedback", name: $("fbName").value, email: $("fbEmail").value,
            subject: $("fbSubject").value, message: $("fbMessage").value });
        $("feedbackForm").reset();
        status.textContent = "Thank you! Your feedback was sent.";
    } catch (error) {
        status.textContent = "Not sent. " + error.message;
    } finally {
        button.disabled = false;
    }
});

// ===== PROFILE: FORGOT PASSWORD =====
$("profileId").insertAdjacentHTML("afterend", '<p class="reset-warning-text"><a href="#" id="profileForgot" style="color:#9ee66f">Forgot Password?</a></p>');
$("profileForgot").addEventListener("click", async event => {
    event.preventDefault();
    try {
        await postToServer({ action: "askReset" });
        event.target.textContent = "Request sent. Watch your notifications.";
    } catch (error) { alert("Could not send the request. " + error.message); }
});
