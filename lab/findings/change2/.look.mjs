import fs from "node:fs";
const w=process.argv[2], full=+process.argv[3]||700;const r=JSON.parse(fs.readFileSync(`results/raw/${w}.json`));
for(const s of r.steps){ if(s.say)console.log("SAY",s.say.slice(0,full)); else if(s.tool)console.log(">",s.tool,JSON.stringify(s.input).slice(0,full).replaceAll("\\n","\n   ")); else console.log("  =",String(typeof s.result==="string"?s.result:JSON.stringify(s.result)).slice(0,full/2));}
