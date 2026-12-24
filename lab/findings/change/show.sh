#!/bin/bash
# Prints one graded JSON object from stdin, one line per check.
node -e 'const g=JSON.parse(require("fs").readFileSync(0));console.log("types",g.types,"passes",g.passes,g.changedOutside.join());for(const c of g.checks)console.log(" ",c.ok===true?"ok  ":c.ok==="skip"?"skip":"FAIL",c.kind,c.check,c.ok?"":"\n        "+c.message.slice(0,220).replace(/\s+/g," "))'
