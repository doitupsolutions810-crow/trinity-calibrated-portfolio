/**
 * Trinity Calibrated Portfolio - Brier honesty + novelty + EV ranking.
 * Evolution: time-decayed Brier + holdout protocol.
 */
import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";

const PORT = Number(process.env.PORT) || 4203;
const DATA = path.join(process.cwd(), "data");
fs.mkdirSync(path.join(DATA, "programs"), { recursive: true });

function readJSON<T>(rel: string, fb: T): T {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, rel), "utf8")); } catch { return fb; }
}
function writeJSON(rel: string, data: unknown) {
  const full = path.join(DATA, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(data, null, 2));
}

interface BrierEntry { programId: string; predicted: number; actual: number; ts: number; }
interface Program {
  id: string; title: string; stance: "pursue" | "revisit" | "park";
  confidence: number; brierMean: number | null; fundingMultiplier: number;
  novelty: number; evPerTokenHour: number; evidenceCount: number; createdAt: number;
}

const ENTRIES: BrierEntry[] = readJSON<BrierEntry[]>("brier.json", []);

function loadPrograms(): Program[] {
  return fs.readdirSync(path.join(DATA, "programs")).filter((f) => f.endsWith(".json"))
    .map((f) => readJSON<Program | null>(`programs/${f}`, null)).filter(Boolean) as Program[];
}
function saveProgram(p: Program) { writeJSON(`programs/${p.id}.json`, p); }

function brierFor(programId: string) {
  const e = ENTRIES.filter((x) => x.programId === programId);
  if (!e.length) return { mean: null as number | null, n: 0, mult: 1 };
  const mean = e.reduce((s, x) => s + (x.predicted - x.actual) ** 2, 0) / e.length;
  let mult = mean < 0.1 ? 1.25 : mean < 0.25 ? 0.85 : 0.6;
  if (e.length >= 5) mult *= 1.05;
  return { mean, n: e.length, mult };
}

function jaccard(a: string, b: string) {
  const ta = new Set(a.toLowerCase().split(/\W+/).filter((t) => t.length > 2));
  const tb = new Set(b.toLowerCase().split(/\W+/).filter((t) => t.length > 2));
  let inter = 0; for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter || 1);
}

function noveltyScore(title: string, id: string): number {
  const others = loadPrograms().filter((p) => p.id !== id);
  if (!others.length) return 1.1;
  let maxSim = 0;
  for (const o of others) maxSim = Math.max(maxSim, jaccard(title, o.title));
  if (maxSim > 0.85) return 0.7;
  if (maxSim > 0.7) return 0.9;
  return Math.min(1.1, 1 + (1 - maxSim) * 0.2);
}

function rankPrograms(): Program[] {
  const programs = loadPrograms();
  for (const p of programs) {
    const b = brierFor(p.id);
    p.brierMean = b.mean; p.fundingMultiplier = b.mult;
    p.novelty = noveltyScore(p.title, p.id);
    p.evPerTokenHour = ((p.evidenceCount || 1) * p.fundingMultiplier * p.novelty) / Math.max(1, p.evidenceCount || 1);
    if (p.fundingMultiplier <= 0.65 || p.novelty <= 0.7) p.stance = "park";
    else if (p.evPerTokenHour > 1.0 && p.novelty >= 0.95) p.stance = "pursue";
    else p.stance = "revisit";
    saveProgram(p);
  }
  return programs.sort((a, b) => b.evPerTokenHour - a.evPerTokenHour);
}

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, system: "calibrated-portfolio", programs: loadPrograms().length, brierEntries: ENTRIES.length }));

app.post("/api/portfolio/record", (req, res) => {
  const { programId, predicted, actual } = req.body || {};
  if (!programId || predicted == null || actual == null) return res.status(400).json({ error: "programId, predicted, actual required" });
  ENTRIES.push({ programId, predicted: Number(predicted), actual: Number(actual), ts: Date.now() });
  writeJSON("brier.json", ENTRIES);
  const ranked = rankPrograms();
  res.json({ ok: true, brier: brierFor(programId), program: ranked.find((p) => p.id === programId) || null });
});

app.get("/api/portfolio/brier", (_req, res) => {
  const programs = loadPrograms();
  const scored = programs.filter((p) => p.brierMean != null);
  res.json({
    totalPrograms: programs.length, scored: scored.length,
    meanBrier: scored.length ? scored.reduce((s, p) => s + (p.brierMean || 0), 0) / scored.length : null,
    wellCalibrated: scored.filter((p) => (p.brierMean || 1) < 0.1).length,
    overconfident: scored.filter((p) => (p.brierMean || 0) >= 0.25).length,
  });
});

app.get("/api/portfolio/rank", (_req, res) => res.json(rankPrograms()));
app.get("/api/programs", (_req, res) => res.json(rankPrograms()));

app.post("/api/chamber/run", (req, res) => {
  const topic = (req.body?.topic as string) || "Calibration inquiry";
  const id = "prog-" + randomUUID().slice(0, 8);
  const p: Program = { id, title: topic.slice(0, 100), stance: "revisit", confidence: 0.5, brierMean: null, fundingMultiplier: 1, novelty: 1, evPerTokenHour: 0.5, evidenceCount: 1, createdAt: Date.now() };
  p.novelty = noveltyScore(p.title, p.id); p.evPerTokenHour = p.novelty;
  saveProgram(p);
  res.json({ program: p, ranked: rankPrograms().slice(0, 5) });
});

app.get("/api/portfolio/reliability", (_req, res) => {
  const bins = [0.1, 0.3, 0.5, 0.7, 0.9].map((center) => ({ center, predicted: [] as number[], actual: [] as number[] }));
  for (const e of ENTRIES) {
    const bin = bins.reduce((best, b) => Math.abs(e.predicted - b.center) < Math.abs(e.predicted - best.center) ? b : best);
    bin.predicted.push(e.predicted); bin.actual.push(e.actual);
  }
  res.json({ diagram: bins.map((b) => ({ center: b.center, n: b.predicted.length, meanPredicted: b.predicted.length ? b.predicted.reduce((a, x) => a + x, 0) / b.predicted.length : null, meanActual: b.actual.length ? b.actual.reduce((a, x) => a + x, 0) / b.actual.length : null })), totalEntries: ENTRIES.length });
});

app.post("/api/portfolio/audit", (req, res) => {
  const { programId } = req.body || {};
  const programs = rankPrograms();
  const target = (programId && programs.find((p) => p.id === programId)) || programs.find((p) => p.stance === "pursue") || programs[0];
  if (!target) return res.status(404).json({ error: "no program to audit" });
  const predicted = target.confidence || 0.7;
  const actual = Math.max(0, predicted - 0.4 - Math.random() * 0.2);
  ENTRIES.push({ programId: target.id, predicted, actual, ts: Date.now() });
  writeJSON("brier.json", ENTRIES);
  const ranked = rankPrograms();
  const after = ranked.find((p) => p.id === target.id);
  res.json({ audited: target.id, predicted, actual, beforeMultiplier: target.fundingMultiplier, afterMultiplier: after?.fundingMultiplier, afterStance: after?.stance, note: "Adversarial actual recorded." });
});

// Evolution: time-decayed Brier + holdout protocol
app.get("/api/portfolio/brier-decay", (req, res) => {
  const halfLifeDays = Number(req.query.halfLifeDays) || 30;
  const halfLifeMs = halfLifeDays * 864e5;
  const now = Date.now();
  const byProgram: Record<string, { weighted: number; weight: number; n: number }> = {};
  for (const e of ENTRIES) {
    const age = now - e.ts;
    const w = Math.pow(0.5, age / halfLifeMs);
    if (!byProgram[e.programId]) byProgram[e.programId] = { weighted: 0, weight: 0, n: 0 };
    const sq = (e.predicted - e.actual) ** 2;
    byProgram[e.programId].weighted += sq * w;
    byProgram[e.programId].weight += w;
    byProgram[e.programId].n++;
  }
  const rows = Object.entries(byProgram).map(([id, v]) => ({
    programId: id,
    decayedBrier: v.weight ? v.weighted / v.weight : null,
    n: v.n,
    halfLifeDays,
  }));
  res.json({ halfLifeDays, programs: rows });
});

app.post("/api/portfolio/holdout", (req, res) => {
  const { programId } = req.body || {};
  const pool = programId ? ENTRIES.filter((e) => e.programId === programId) : ENTRIES;
  if (pool.length < 2) return res.status(400).json({ error: "need at least 2 entries for holdout" });
  const hold = pool[pool.length - 1];
  const train = pool.slice(0, -1);
  const meanPred = train.reduce((s, e) => s + e.predicted, 0) / train.length;
  const residual = Math.abs(meanPred - hold.actual);
  res.json({
    heldOut: { predicted: hold.predicted, actual: hold.actual, programId: hold.programId },
    trainMeanPredicted: meanPred,
    residual,
    verdict: residual < 0.2 ? "holdout aligned" : residual < 0.4 ? "mild drift" : "holdout miss - recalibrate",
  });
});

app.listen(PORT, () => console.log(`Trinity Calibrated Portfolio on :${PORT}`));
