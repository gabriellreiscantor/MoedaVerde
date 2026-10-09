import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = file => readFileSync(new URL(file,import.meta.url),"utf8");

test("wallet audit is imported by authenticated read-only shadow report",()=>{
  const src=read("../supabase/functions/pulse-shadow-report/index.ts");
  assert.match(src,/import\s*\{\s*auditShadowWallets\s*\}\s*from\s*["']\.\/wallet-audit\.mjs["']/);
  assert.match(src,/wallet_audit:\s*walletAudit/);
  assert.match(src,/user_id:"eq\."\+user\.id/);
  assert.match(src,/catalogAvailable/);
  assert.match(src,/automated_wallet_promotion:false/);
  assert.doesNotMatch(src,/method:\s*["'](?:PATCH|PUT|DELETE)["']/);
});

test("wallet audit keeps scanner rankings distinct from shadow copy evidence",()=>{
  const src=read("../supabase/functions/pulse-shadow-report/wallet-audit.mjs");
  assert.match(src,/discovery:/);
  assert.match(src,/modeled_pnl_sol:/);
  assert.match(src,/costs_complete:/);
  assert.match(src,/automatically_approved:false/);
  assert.match(src,/INSUFFICIENT_CLOSED_TRADES/);
  assert.match(src,/INSUFFICIENT_DELAY_/);
});

test("dashboard renders evidence without promoting candidate wallets",()=>{
  const html=read("./index.html"),js=read("./dashboard.js");
  assert.match(html,/id="walletEvidenceRows"/);
  assert.match(html,/id="walletEvidenceSummary"/);
  assert.match(js,/function renderWalletEvidence\(\)/);
  assert.match(js,/r\.wallet_audit/);
  assert.match(js,/renderWalletEvidence\(\)/);
  assert.match(js,/nenhuma wallet foi aprovada/i);
});
