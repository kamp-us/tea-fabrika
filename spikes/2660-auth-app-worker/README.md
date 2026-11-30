# PROTOTYPE, throwaway: does `@octokit/auth-app` run in a Cloudflare Worker?

For https://github.com/kamp-us/tea-fabrika/issues/2660. Never merges. The answer is in the issue.

Run it with a test key made here, never a real one:

```sh
npm install
node -e 'const c=require("crypto"),fs=require("fs");const k=c.generateKeyPairSync("rsa",{modulusLength:2048}).privateKey;
fs.writeFileSync(".dev.vars","KEY_PKCS1="+JSON.stringify(k.export({type:"pkcs1",format:"pem"}))+"\nKEY_PKCS8="+JSON.stringify(k.export({type:"pkcs8",format:"pem"}))+"\n")'
npx wrangler dev                          # or: npx wrangler dev -c wrangler.node.jsonc
curl 'localhost:8787/?key=pkcs8'          # App JWT, installation token, cache hit, refresh after 60 minutes
curl 'localhost:8787/?key=pkcs1'          # refused: only PKCS#8 is supported
```
