/* Tajemo Analytics — vanilla JS app
 * Auth: Firebase Google OAuth.
 * Per-user data: Firestore document at users/{uid}/datasets/current.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, deleteDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// ---------- Navigation ----------
const pages = document.querySelectorAll("[data-page]");
const navLinks = document.querySelectorAll(".nav__link");
function showPage(name) {
  pages.forEach((p) => (p.hidden = p.dataset.page !== name));
  navLinks.forEach((l) => l.classList.toggle("is-active", l.dataset.nav === name));
  window.scrollTo({ top: 0, behavior: "instant" });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-nav]");
  if (!t) return;
  e.preventDefault();
  const target = t.dataset.nav;
  if (target === "dashboard" && !auth.currentUser) return showPage("login");
  showPage(target);
});

// ---------- Auth ----------
const loginError = document.getElementById("loginError");
document.getElementById("googleBtn").addEventListener("click", async () => {
  loginError.hidden = true;
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    loginError.textContent = err.message || "Sign-in failed.";
    loginError.hidden = false;
  }
});
document.getElementById("logoutBtn").addEventListener("click", () => signOut(auth));

function renderAuthUI(user) {
  document.querySelectorAll("[data-auth-only]").forEach((el) => (el.hidden = !user));
  document.querySelectorAll("[data-auth-hide]").forEach((el) => (el.hidden = !!user));
  document.getElementById("userEmail").textContent = user ? (user.email || user.displayName || "") : "";
  const photo = document.getElementById("userPhoto");
  if (user && user.photoURL) { photo.src = user.photoURL; photo.hidden = false; }
  else { photo.removeAttribute("src"); photo.hidden = true; }
}

onAuthStateChanged(auth, async (user) => {
  renderAuthUI(user);
  if (user) {
    showPage("dashboard");
    const rows = await loadUserData(user.uid);
    if (rows && rows.length) {
      render(rows);
      document.getElementById("dashSubtitle").textContent =
        `Loaded ${rows.length} patients from your saved dataset.`;
      document.getElementById("clearBtn").hidden = false;
    } else {
      resetDashboard();
    }
  } else {
    resetDashboard();
    showPage("landing");
  }
});

// ---------- Per-user data (Firestore) ----------
function userDocRef(uid) { return doc(db, "users", uid, "datasets", "current"); }
async function loadUserData(uid) {
  try {
    const snap = await getDoc(userDocRef(uid));
    if (snap.exists()) return snap.data().rows || [];
  } catch (e) { console.warn("Load failed:", e); }
  return [];
}
async function saveUserData(uid, rows) {
  try {
    await setDoc(userDocRef(uid), { rows, updatedAt: serverTimestamp() });
  } catch (e) { console.warn("Save failed:", e); }
}
async function clearUserData(uid) {
  try { await deleteDoc(userDocRef(uid)); } catch (e) { console.warn(e); }
}

document.getElementById("clearBtn").addEventListener("click", async () => {
  if (!auth.currentUser) return;
  if (!confirm("Delete your saved dataset?")) return;
  await clearUserData(auth.currentUser.uid);
  resetDashboard();
});

// ---------- CSV upload ----------
document.getElementById("csvInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  Papa.parse(file, {
    header: true,
    dynamicTyping: true,
    skipEmptyLines: true,
    complete: async (res) => {
      const rows = res.data;
      render(rows);
      document.getElementById("clearBtn").hidden = false;
      document.getElementById("dashSubtitle").textContent =
        `Loaded ${rows.length} patients. Saved to your account.`;
      if (auth.currentUser) await saveUserData(auth.currentUser.uid, rows);
    },
  });
});

// ---------- Charts / analytics ----------
const charts = {};
function destroyChart(k) { if (charts[k]) { charts[k].destroy(); delete charts[k]; } }
function makeChart(k, ctx, cfg) { destroyChart(k); charts[k] = new Chart(ctx, cfg); }

function resetDashboard() {
  ["gender","age","icd","aid","vitals","los","acuity","admissions"].forEach(destroyChart);
  ["kpiPatients","kpiAge","kpiLos","kpiAcuity"].forEach((id) => {
    document.getElementById(id).textContent = "—";
  });
  document.getElementById("emptyHint").hidden = false;
  document.getElementById("clearBtn").hidden = true;
  document.getElementById("dashSubtitle").textContent =
    "Upload an OpenEMR / Tajemo CSV export to populate the charts.";
}

function avg(arr) {
  const v = arr.filter((x) => typeof x === "number" && !isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}
function counts(arr) {
  const m = {};
  arr.forEach((v) => { if (v == null || v === "") return; m[v] = (m[v] || 0) + 1; });
  return m;
}
function topN(obj, n) { return Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n); }
function days(a, b) {
  const d1 = new Date(a), d2 = new Date(b);
  if (isNaN(d1) || isNaN(d2)) return null;
  return Math.max(0, Math.round((d2 - d1) / 86400000));
}
function monthKey(d) {
  const x = new Date(d);
  if (isNaN(x)) return null;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
}
function bucketAge(a) {
  if (a == null || isNaN(a)) return null;
  if (a < 18) return "0-17";
  if (a < 30) return "18-29";
  if (a < 45) return "30-44";
  if (a < 60) return "45-59";
  if (a < 75) return "60-74";
  return "75+";
}

function render(rows) {
  document.getElementById("emptyHint").hidden = rows.length > 0;

  const ages = rows.map((r) => +r.age);
  const losVals = rows.map((r) => days(r.admission_date, r.discharge_date)).filter((x) => x != null);
  const acuityVals = rows.map((r) => (+r.icu_days) / Math.max(1, +r.ward_days)).filter((x) => isFinite(x));

  document.getElementById("kpiPatients").textContent = rows.length;
  document.getElementById("kpiAge").textContent = ages.length ? avg(ages).toFixed(1) : "—";
  document.getElementById("kpiLos").textContent = losVals.length ? avg(losVals).toFixed(1) : "—";
  document.getElementById("kpiAcuity").textContent = acuityVals.length ? avg(acuityVals).toFixed(2) : "—";

  const palette = ["#4f8cff","#22d3ee","#a78bfa","#f472b6","#fbbf24","#34d399","#f87171","#60a5fa"];

  const gender = counts(rows.map((r) => r.gender));
  makeChart("gender", document.getElementById("chartGender"), {
    type: "doughnut",
    data: { labels: Object.keys(gender), datasets: [{ data: Object.values(gender), backgroundColor: palette }] },
    options: { plugins: { legend: { labels: { color: "#e6ecff" } } } },
  });

  const ageBuckets = counts(rows.map((r) => bucketAge(+r.age)));
  const ageOrder = ["0-17","18-29","30-44","45-59","60-74","75+"];
  makeChart("age", document.getElementById("chartAge"), {
    type: "bar",
    data: { labels: ageOrder, datasets: [{ label: "Patients", data: ageOrder.map((k) => ageBuckets[k] || 0), backgroundColor: palette[0] }] },
    options: chartOpts(),
  });

  const icd = topN(counts(rows.map((r) => r.icd10)), 10);
  makeChart("icd", document.getElementById("chartIcd"), {
    type: "bar",
    data: { labels: icd.map((x) => x[0]), datasets: [{ label: "Count", data: icd.map((x) => x[1]), backgroundColor: palette[2] }] },
    options: { ...chartOpts(), indexAxis: "y" },
  });

  const aid = counts(rows.map((r) => r.medical_aid));
  makeChart("aid", document.getElementById("chartAid"), {
    type: "pie",
    data: { labels: Object.keys(aid), datasets: [{ data: Object.values(aid), backgroundColor: palette }] },
    options: { plugins: { legend: { labels: { color: "#e6ecff" } } } },
  });

  const sorted = rows.filter((r) => r.admission_date).slice()
    .sort((a, b) => new Date(a.admission_date) - new Date(b.admission_date));
  makeChart("vitals", document.getElementById("chartVitals"), {
    type: "line",
    data: {
      labels: sorted.map((r) => r.admission_date),
      datasets: [
        { label: "Systolic BP",  data: sorted.map((r) => +r.systolic_bp),  borderColor: palette[0], backgroundColor: palette[0], tension: .25 },
        { label: "Diastolic BP", data: sorted.map((r) => +r.diastolic_bp), borderColor: palette[1], backgroundColor: palette[1], tension: .25 },
        { label: "HbA1c",        data: sorted.map((r) => +r.hba1c),        borderColor: palette[3], backgroundColor: palette[3], tension: .25, yAxisID: "y1" },
      ],
    },
    options: {
      ...chartOpts(),
      scales: { ...chartOpts().scales, y1: { position: "right", grid: { drawOnChartArea: false }, ticks: { color: "#8a97c2" } } },
    },
  });

  const losBuckets = { "0-2":0, "3-5":0, "6-9":0, "10-14":0, "15+":0 };
  losVals.forEach((d) => {
    if (d <= 2) losBuckets["0-2"]++;
    else if (d <= 5) losBuckets["3-5"]++;
    else if (d <= 9) losBuckets["6-9"]++;
    else if (d <= 14) losBuckets["10-14"]++;
    else losBuckets["15+"]++;
  });
  makeChart("los", document.getElementById("chartLos"), {
    type: "bar",
    data: { labels: Object.keys(losBuckets), datasets: [{ label: "Patients", data: Object.values(losBuckets), backgroundColor: palette[4] }] },
    options: chartOpts(),
  });

  const totICU  = rows.reduce((s, r) => s + (+r.icu_days  || 0), 0);
  const totWard = rows.reduce((s, r) => s + (+r.ward_days || 0), 0);
  makeChart("acuity", document.getElementById("chartAcuity"), {
    type: "doughnut",
    data: { labels: ["ICU/HCA days","Ward days"], datasets: [{ data: [totICU, totWard], backgroundColor: [palette[6], palette[5]] }] },
    options: { plugins: { legend: { labels: { color: "#e6ecff" } } } },
  });

  const months = counts(rows.map((r) => monthKey(r.admission_date)));
  const monthLabels = Object.keys(months).filter(Boolean).sort();
  makeChart("admissions", document.getElementById("chartAdmissions"), {
    type: "line",
    data: { labels: monthLabels, datasets: [{ label: "Admissions", data: monthLabels.map((k) => months[k]), borderColor: palette[1], backgroundColor: palette[1], fill: true, tension: .3 }] },
    options: chartOpts(),
  });
}

function chartOpts() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { labels: { color: "#e6ecff" } } },
    scales: {
      x: { ticks: { color: "#8a97c2" }, grid: { color: "rgba(255,255,255,.05)" } },
      y: { ticks: { color: "#8a97c2" }, grid: { color: "rgba(255,255,255,.05)" } },
    },
  };
}
