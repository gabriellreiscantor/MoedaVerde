// Append-only JSONL journal of every DRY_RUN decision and closed position.
// It is the training data for any future learning step, so each line is
// self-contained: features at decision time + outcome when known.
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export const JOURNAL_VERSION = "PULSE_DRY_RUN_JOURNAL_V1";

export class DryRunJournal {
  constructor(path, { append = appendFile, makeDir = mkdir } = {}) {
    this.path = path; this.append = append; this.makeDir = makeDir;
    this.chain = Promise.resolve(); this.ready = null;
    this.stats = { written: 0, errors: 0 };
  }
  write(kind, record) {
    const line = JSON.stringify({ v: JOURNAL_VERSION, kind, ts: new Date().toISOString(),
      mode: "DRY_RUN", no_real_orders: true, ...record },
      (_, value) => (typeof value === "bigint" ? value.toString() : value)) + "\n";
    this.chain = this.chain.then(async () => {
      try {
        this.ready ??= this.makeDir(dirname(this.path), { recursive: true });
        await this.ready;
        await this.append(this.path, line);
        this.stats.written++;
      } catch { this.stats.errors++; }
    });
    return this.chain;
  }
  flush() { return this.chain; }
}
