// Bounded SHADOW-only reserve tape for replay of a delayed entry.
// SPARSE provider trade updates are NOT a continuous executable order book.
export const MAX_RESERVE_TICKS = 192;
export const MAX_TAPE_AGE_MS = 30000;
export const POST_EXIT_TAIL_MS = 5000;
export function appendReserveTick(tape, tick) {
  if(!tape || !Array.isArray(tape.ticks))throw new TypeError("Invalid reserve tape");
  const delay=Number(tick?.delay_ms),sol=Number(tick?.v_sol_raw),tokens=Number(tick?.v_tokens_raw);
  const observed=Date.parse(String(tick?.observed_ts||""));
  if(!Number.isFinite(delay)||delay<0||delay>MAX_TAPE_AGE_MS||
     !(sol>0&&tokens>0)||!Number.isFinite(observed))return false;
  const previous=tape.ticks.at(-1);
  if(previous && (delay<previous.delay_ms||
      observed<Date.parse(previous.observed_ts)))return false;
  if(previous && previous.delay_ms===delay &&
     previous.v_sol_raw===sol && previous.v_tokens_raw===tokens)return false;
  if(tape.ticks.length>=MAX_RESERVE_TICKS){tape.truncated=true;return false;}
  tape.ticks.push({delay_ms:delay,observed_ts:new Date(observed).toISOString(),v_sol_raw:sol,v_tokens_raw:tokens});
  return true;
}
export function createReserveTape(){
 return {version:"RESERVE_TAPE_V1",source:"pumpdev_account_or_token_trade_events",
  resolution:"SPARSE_RECEIVED_TRADE_TICKS_NOT_ONCHAIN_FILL",truncated:false,
  tail_after_original_exit_ms:POST_EXIT_TAIL_MS,
  ticks:[]};
}
