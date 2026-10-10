export const WSOL="So11111111111111111111111111111111111111112";
// Volume for scanner: only directly observed SOL-denominated buys count.
export function observedSolBuy(raw){
 if(String(raw?.quoteMint||"")!==WSOL)return null;
 if(raw?.quoteTokenDecimals!=null&&Number(raw.quoteTokenDecimals)!==9)return null;
 const v=raw.quoteAmount??raw.solAmount;
 return v!=null&&v!==""&&Number.isFinite(Number(v))&&Number(v)>0?Number(v):null;
}
