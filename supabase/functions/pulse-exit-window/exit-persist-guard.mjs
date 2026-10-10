// Pure compare-and-set guard for manual SHADOW exit persistence.
// PostgREST success with return=minimal proves HTTP success, not that a row changed.
export function openTradeCompareAndSetFilter(id,userId,loadedLastMarkTs){
 if(typeof id!=="string"||!id||typeof userId!=="string"||!userId)
  throw new TypeError("Missing owner or trade id");
 const mark=loadedLastMarkTs===null||loadedLastMarkTs===undefined?"is.null":
  Number.isFinite(Date.parse(String(loadedLastMarkTs)))?
  "eq."+String(loadedLastMarkTs):null;
 if(mark===null)throw new RangeError("Invalid original last-mark timestamp");
 return {id:"eq."+id,user_id:"eq."+userId,status:"eq.OPEN",last_mark_ts:mark};
}
export function verifiedPatchAck(rows,id){
 if(!Array.isArray(rows))throw new TypeError("Missing PostgREST update acknowledgment");
 if(rows.length===0)return false; // Optimistic concurrency: another window won.
 if(rows.length!==1||String(rows[0]?.id||"")!==id)
  throw new Error("INVALID_SHADOW_UPDATE_ACK");
 return true;
}
