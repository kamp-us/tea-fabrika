// PROTOTYPE for issue 2660, throwaway. Test key only.
import { createAppAuth } from "@octokit/auth-app";
import { request } from "@octokit/request";

export default {
  async fetch(req, env) {
    const fmt = new URL(req.url).searchParams.get("key") ?? "pkcs8";
    const privateKey = fmt === "pkcs1" ? env.KEY_PKCS1 : env.KEY_PKCS8;
    const calls = [];
    let n = 0;
    // Local fake of GitHub's token route, inside the Worker.
    const fakeFetch = async (url, init) => {
      calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      n++;
      return new Response(JSON.stringify({
        token: `ghs_fake_${n}`,
        expires_at: new Date(Date.now() + 3600e3).toISOString(),
        permissions: { contents: "write", issues: "write" },
        repository_selection: "selected",
        repositories: [{ id: 1, name: "tea-fabrika" }],
      }), { status: 201, headers: { "content-type": "application/json" } });
    };
    const out = { fmt, nodeProcess: typeof process !== "undefined" };
    try {
      const auth = createAppAuth({
        appId: 12345, privateKey, installationId: 678,
        request: request.defaults({ baseUrl: "https://fake.github.local", request: { fetch: fakeFetch } }),
      });
      const app = await auth({ type: "app" });
      out.appJwt = app.token;
      const ask = { type: "installation", repositoryNames: ["tea-fabrika"], permissions: { contents: "write", issues: "write" } };
      const t1 = await auth(ask);
      const t2 = await auth(ask); // should come from cache
      const realNow = Date.now;
      Date.now = () => realNow() + 60 * 60e3; // jump 60 minutes
      const t3 = await auth(ask); // cache expired, should refresh
      Date.now = realNow;
      out.tokens = [t1.token, t2.token, t3.token];
      out.t1 = t1;
    } catch (e) { out.error = String(e && e.stack || e); }
    out.calls = calls;
    return Response.json(out);
  },
};
