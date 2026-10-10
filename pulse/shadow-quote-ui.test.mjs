import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("./dashboard.js",import.meta.url),"utf8");
test("dashboard displays grounded reasons without injecting provider text",()=>{
 assert.match(source,/missing_quote_reasons/);
 assert.match(source,/reserva SOL ausente/);
 assert.match(source,/Nenhuma compra sintética foi criada/);
 assert.doesNotMatch(source,/innerHTML.*missing_quote_reasons/);
});
