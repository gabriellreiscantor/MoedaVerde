// Sample registered wallets fairly across user-triggered SHADOW benchmark windows.
// This is NOT wallet qualification: B status is configured separately.
export const MAX_PROBE_WALLETS = 5;
export const PROBE_WINDOW_MS = 30_000;

export function selectProbeWallets(rows, windowIndex, maxSlots = MAX_PROBE_WALLETS) {
  if (!Array.isArray(rows) || !Number.isInteger(maxSlots) || maxSlots < 1 ||
      !Number.isInteger(windowIndex) || windowIndex < 0) throw new RangeError("invalid probe selection");
  const unique=new Map();
  for(const row of rows){
    const address=String(row?.address||"");
    if (!address || unique.has(address) || row.enabled === false ||
        !["B","C"].includes(String(row.category))) continue;
    unique.set(address,row);
  }
  const values=[...unique.values()];
  const ordered=category=>values.filter(x=>x.category===category)
    .sort((a,b)=>String(a.address).localeCompare(String(b.address)));
  const bs=ordered("B"),cs=ordered("C");
  const takeRotate=(list,count)=>{
    if(!count || !list.length)return [];
    const start=windowIndex % list.length;
    const picked=[];
    for(let i=0;i<Math.min(count,list.length);i++)picked.push(list[(start+i)%list.length]);
    return picked;
  };
  const selectedB=takeRotate(bs,maxSlots);
  const selectedC=takeRotate(cs,maxSlots-selectedB.length);
  return { selected:[...selectedB,...selectedC],
    counts:{active_B:bs.length,active_C:cs.length,selected_B:selectedB.length,
      selected_C:selectedC.length,total_available:bs.length+cs.length,selected_total:selectedB.length+selectedC.length},
    rotation_policy:"B_PRIORITY_C_ROTATES_BY_30S_WINDOW",
  };
}
