import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { getDb } from "../db.js";

const EVENTS_DIR = path.join(os.homedir(), ".openclaw", "antfarm");
const EVENTS_FILE = path.join(EVENTS_DIR, "events.jsonl");

interface ClearResult {
  cleared: number;
  steps: number;
  stories: number;
  events: number;
}

/**
 * Clear completed and failed runs from the database.
 * With --force, also clears running runs.
 * Events associated with cleared runs are removed from the JSONL log.
 */
export function clearRuns(opts: { force?: boolean } = {}): ClearResult {
  const db = getDb();
  const { force = false } = opts;

  const statusFilter = force
    ? "1=1"
    : "status IN ('completed', 'failed')";

  // Get run IDs to clear
  const runs = db.prepare(`SELECT id FROM runs WHERE ${statusFilter}`).all() as Array<{ id: string }>;
  if (runs.length === 0) return { cleared: 0, steps: 0, stories: 0, events: 0 };

  const runIds = runs.map((r) => r.id);
  const placeholders = runIds.map(() => "?").join(",");

  // Delete steps and stories first (foreign key refs)
  const stepsResult = db.prepare(`DELETE FROM steps WHERE run_id IN (${placeholders})`).run(...runIds);
  const storiesResult = db.prepare(`DELETE FROM stories WHERE run_id IN (${placeholders})`).run(...runIds);
  const runsResult = db.prepare(`DELETE FROM runs WHERE id IN (${placeholders})`).run(...runIds);

  // Clean events JSONL
  let eventsRemoved = 0;
  if (fs.existsSync(EVENTS_FILE)) {
    const runIdSet = new Set(runIds);
    const lines = fs.readFileSync(EVENTS_FILE, "utf-8").split("\n");
    const kept: string[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const evt = JSON.parse(line);
        if (evt.runId && runIdSet.has(evt.runId)) {
          eventsRemoved++;
        } else {
          kept.push(line);
        }
      } catch {
        kept.push(line); // preserve unparseable lines
      }
    }
    fs.writeFileSync(EVENTS_FILE, kept.length > 0 ? kept.join("\n") + "\n" : "");
  }

  return {
    cleared: Number(runsResult.changes),
    steps: Number(stepsResult.changes),
    stories: Number(storiesResult.changes),
    events: eventsRemoved,
  };
}
