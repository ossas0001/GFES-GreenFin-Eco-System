export const base = process.env.GFES_TEST_URL ?? "http://localhost:4310";
let ipCounter = 0;
export async function login(role, id, pw) {
  const r = await fetch(`${base}/api/auth`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": `203.0.113.${(++ipCounter % 200) + 1}` }, body: JSON.stringify({ role, email: id, password: pw }) });
  const d = await r.json(); if (r.status !== 200) throw new Error(`${id} login ${r.status} ${JSON.stringify(d)}`);
  return { role, id, cookie: r.headers.get("set-cookie").split(";")[0], csrf: d.csrfToken };
}
export const snap = async (s) => (await fetch(`${base}/api/platform`, { headers: { cookie: s.cookie, "x-gfes-role": s.role } })).json();
export async function act(s, action, payload = {}) {
  const r = await fetch(`${base}/api/platform`, { method: "POST", headers: { "content-type": "application/json", cookie: s.cookie, "x-gfes-csrf": s.csrf, "x-gfes-role": s.role }, body: JSON.stringify({ ...payload, action }) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
export async function api(s, method, path, body, isForm = false) {
  const headers = { cookie: s.cookie, "x-gfes-csrf": s.csrf, "x-gfes-role": s.role };
  if (body && !isForm) headers["content-type"] = "application/json";
  const r = await fetch(`${base}${path}`, { method, headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: r.status, data };
}
