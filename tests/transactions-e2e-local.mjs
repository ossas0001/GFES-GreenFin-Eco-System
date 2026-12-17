// Full transaction walk-through (all roles, every write action). Run against a local server:
//   GFES_TEST_URL=http://localhost:4310 node tests/transactions-e2e-local.mjs
// Needs production-like data (farmer002–004 with passwords, consumer001 with ≥ 2,000 points): load a D1 export
// into a separate --persist-to directory. It creates test orders／projects／news, so never point it at production.
import { login, snap, act, api, base } from "./transactions-e2e-lib.mjs";
import { writeFileSync } from "node:fs";

const results = [];
function record(step, ok, detail = "") {
  results.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300) });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail && !ok ? `  → ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}` : ""}`);
}
async function step(name, fn) {
  try { const out = await fn(); record(name, true, out ?? ""); return out; } catch (error) { record(name, false, error.message); return undefined; }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const ok = (r, msg = "") => { expect(r.status === 200, `${msg} HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

// Unique bytes per run: identical proofs are (correctly) treated as duplicates of an earlier submission.
const png = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), Buffer.from(`run-${Date.now()}-${Math.random()}`)]);
const pdf = Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF ${Date.now()}`);
const form = (fields, file, name, type) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); if (file) f.append("file", new Blob([file], { type }), name); return f; };

const consumer = await login("consumer", "consumer001", "12345678");
const farmers = {};
for (const id of ["farmer001", "farmer002", "farmer003", "farmer004"]) farmers[id] = await step(`登入 ${id}`, () => login("farmer", id, "12345678"));
const institution = await login("institution", "institution001", "12345678");
const admin = await login("admin", "admin001", "13245678");
record("登入 consumer001／institution001／admin001", true);

for (const [id, s] of Object.entries(farmers)) if (s) await step(`${id} 後台資料載入`, async () => { const d = await snap(s); expect(d.farmer?.id, "no farmer"); return `${d.farmer.displayName}・綠點 ${d.farmer.points}・商品 ${d.products.length}・專案 ${d.projects.length}`; });

const farmer = farmers.farmer002 ?? farmers.farmer001;
let c = await snap(consumer);
const startPoints = c.consumer.points;

// ---------- Consumer ----------
await step("消費者：更新個人與配送設定", async () => {
  ok(await act(consumer, "update_consumer_settings", { ...c.consumerSettings, phone: "0912-000-111", deliveryNote: "E2E 測試：請放管理室" }));
  const after = (await snap(consumer)).consumerSettings;
  expect(after.phone === "0912-000-111", `phone not saved: ${after.phone}`);
  ok(await act(consumer, "update_consumer_settings", c.consumerSettings));
});
await step("消費者：切換所在地區", async () => { ok(await act(consumer, "set_location", { city: "台中市", district: "西屯區" })); ok(await act(consumer, "set_location", { city: c.consumer.city, district: c.consumer.district })); });
await step("消費者：報名在地綠色行動", async () => {
  const open = c.localActions.filter((a) => !a.eventEnd || Date.parse(a.eventEnd) > Date.now());
  const target = open[0] ?? c.localActions[0];
  const r = await act(consumer, "register_local_action", { actionId: target.id, attendeeName: "林子晴", attendeePhone: "0912345678", attendeeEmail: "consumer@gfes.tw", participantCount: 1, emergencyContactName: "林小明", emergencyContactPhone: "0922333444", note: "E2E" });
  if (open.length === 0) { expect(r.status === 400, "ended event accepted"); throw new Error(`所有在地行動都已結束（${c.localActions.map((a) => `${a.title} ${a.eventEnd}`).join("；")}），消費者目前無法報名任何活動`); }
  ok(r);
});
const project = c.projects.find((p) => p.status === "funding" && p.farmerId === "farmer-002") ?? c.projects.find((p) => p.status === "funding");
await step(`消費者：支持改善專案（${project?.title}）`, async () => {
  const before = (await snap(consumer)).consumer.points;
  ok(await act(consumer, "support_project", { projectId: project.id }));
  const after = (await snap(consumer)).consumer.points;
  expect(after === before - project.points, `points ${before} → ${after}, expected -${project.points}`);
  return `扣 ${project.points} 點，餘額 ${after}`;
});
const product = c.productsForConsumer.find((p) => p.farmerId === "farmer-002") ?? c.productsForConsumer[0];
let orderId;
await step(`消費者：兌換小農商品（${product?.title}）`, async () => {
  const before = (await snap(consumer)).consumer.points;
  const d = ok(await act(consumer, "redeem_product", { productId: product.id, quantity: 1, recipientName: "林子晴", recipientPhone: "0912345678", postalCode: "106", shippingCity: "台北市", shippingDistrict: "大安區", shippingAddress: "仁愛路四段 1 號", deliveryNote: "E2E" }));
  const s = await snap(consumer);
  orderId = d.orderId ?? s.orders.find((o) => o.productId === product.id && o.stage === 0)?.id;
  expect(orderId, "order not found");
  expect(s.consumer.points === before - product.points, `points ${before} → ${s.consumer.points}`);
  return `訂單 ${orderId.slice(0, 22)}…`;
});
const orderFarmer = Object.values(farmers).find(Boolean) && (product?.farmerId === "farmer-002" ? farmers.farmer002 : farmers[product?.farmerId?.replace("-", "")]);
let changeId;
await step("消費者：申請修改訂單收件資料", async () => {
  ok(await act(consumer, "request_order_change", { orderId, recipientName: "林子晴", recipientPhone: "0912345678", postalCode: "100", shippingCity: "台北市", shippingDistrict: "中正區", shippingAddress: "重慶南路一段 2 號", deliveryNote: "改地址", reasonCode: "delivery_change", reasonDetail: "E2E 改地址" }));
  changeId = (await snap(orderFarmer)).changeRequests.find((r) => r.targetId === orderId && r.status === "pending")?.id;
  expect(changeId, "farmer cannot see change request");
});
await step("小農：核准訂單修改並套用新地址", async () => {
  ok(await act(orderFarmer, "review_order_change", { requestId: changeId, decision: "approved", reviewNote: "OK" }));
  const o = (await snap(consumer)).orders.find((x) => x.id === orderId);
  expect(o.shippingDistrict === "中正區", `address not applied: ${o.shippingDistrict}`);
});
await step("小農：訂單 備貨→配送（物流單號）→完成", async () => {
  ok(await act(orderFarmer, "advance_order", { orderId }), "stage1");
  ok(await act(orderFarmer, "advance_order", { orderId, carrier: "黑貓宅急便", trackingNumber: "E2E-123456", fulfillmentNote: "已出貨" }), "stage2");
  ok(await act(orderFarmer, "advance_order", { orderId }), "stage3");
  const o = (await snap(consumer)).orders.find((x) => x.id === orderId);
  expect(o.stage === 3 && o.trackingNumber === "E2E-123456" && o.completedAt, `order ${JSON.stringify({ stage: o.stage, t: o.trackingNumber })}`);
});
await step("消費者：配送後不能再改訂單", async () => { const r = await act(consumer, "request_order_change", { orderId, recipientName: "x", recipientPhone: "0912345678", shippingCity: "台北市", shippingDistrict: "大安區", shippingAddress: "x" }); expect(r.status === 400, `status ${r.status}`); });

let submissionId;
await step("消費者：上傳綠色行動證明（環保杯照片）", async () => {
  const r = await api(consumer, "POST", "/api/uploads", form({ submissionType: "consumer_action", actionType: "reusable_cup", note: "E2E 環保杯" }, png, `cup-${Date.now()}.png`, "image/png"), true);
  submissionId = ok(r).submissionId; expect(submissionId, "no id");
});
await step("管理員：先審核未查看證明會被擋下", async () => { const r = await act(admin, "admin_review_action_submission", { submissionId, decision: "approved", reviewNote: "OK" }); expect(r.status === 400, `status ${r.status}`); });
await step("管理員：查看證明檔案", async () => {
  const r = await fetch(`${base}/api/uploads?submissionId=${encodeURIComponent(submissionId)}`, { headers: { cookie: admin.cookie, "x-gfes-role": "admin" } });
  expect(r.status === 200, `view proof HTTP ${r.status}`);
  ok(await act(admin, "admin_mark_action_submission_viewed", { submissionId }));
});
await step("管理員：核准行動證明並發放綠點", async () => {
  const before = (await snap(consumer)).consumer.points;
  ok(await act(admin, "admin_review_action_submission", { submissionId, decision: "approved", reviewNote: "照片清楚，核准" }));
  const after = (await snap(consumer)).consumer.points;
  expect(after === before + 10, `points ${before} → ${after}`);
  await act(admin, "admin_review_action_submission", { submissionId, decision: "approved", reviewNote: "再按一次" });
  expect((await snap(consumer)).consumer.points === after, "double approval paid twice");
  return `+10 點（重複核准不會重發）`;
});
let invoiceSubmission;
await step("消費者：登錄發票（送管理員審核）", async () => {
  const no = `EE${String(Date.now()).slice(-8)}`;
  const d = ok(await act(consumer, "simulate_integration", { serviceKey: "invoice", input: { mode: "manual", invoiceNumber: no, amount: 520, transactionDate: "2026-12-10", randomCode: "1234" } }));
  expect(d.pendingReview, "not pending");
  invoiceSubmission = `INVOICE-${d.runId}`;
  const dup = await act(consumer, "simulate_integration", { serviceKey: "invoice", input: { mode: "manual", invoiceNumber: no, amount: 520, transactionDate: "2026-12-10", randomCode: "1234", note: "換備註" } });
  expect(dup.status === 400, "duplicate invoice accepted");
});
await step("管理員：審核發票並入帳", async () => {
  const sub = (await snap(admin)).admin.actionSubmissions.find((s) => s.id === invoiceSubmission);
  expect(sub, "invoice submission not in admin list");
  ok(await act(admin, "admin_mark_action_submission_viewed", { submissionId: invoiceSubmission }));
  const before = (await snap(consumer)).consumer.points;
  ok(await act(admin, "admin_review_action_submission", { submissionId: invoiceSubmission, decision: "approved", reviewNote: "發票核對無誤" }));
  const after = (await snap(consumer)).consumer.points;
  expect(after === before + sub.rewardPoints, `points ${before} → ${after}`);
  return `+${sub.rewardPoints} 點`;
});
await step("管理員：退回一筆行動證明（不發點）", async () => {
  const r = await api(consumer, "POST", "/api/uploads", form({ submissionType: "consumer_action", actionType: "public_transport", note: "E2E 退回測試" }, pdf, `bus-${Date.now()}.pdf`, "application/pdf"), true);
  const id = ok(r).submissionId;
  ok(await act(admin, "admin_mark_action_submission_viewed", { submissionId: id }));
  const before = (await snap(consumer)).consumer.points;
  ok(await act(admin, "admin_review_action_submission", { submissionId: id, decision: "rejected", reviewNote: "證明不清楚" }));
  expect((await snap(consumer)).consumer.points === before, "rejected submission paid");
});

// ---------- Farmer ----------
let newProductId, newProjectId;
await step("小農：上架新商品", async () => {
  const d = ok(await act(farmer, "create_product", { title: `E2E 測試米 ${Date.now() % 10000}`, points: 150, stock: 5, unit: "包", proof: "產銷履歷", delivery: "宅配", description: "E2E 測試商品" }));
  newProductId = d.productId ?? (await snap(farmer)).products.find((p) => p.title.startsWith("E2E 測試米"))?.id;
  expect(newProductId, "product id");
});
await step("小農：編輯商品", async () => { ok(await act(farmer, "update_product", { id: newProductId, title: "E2E 測試米（改）", points: 160, stock: 4, unit: "包", proof: "產銷履歷", delivery: "宅配", description: "改過" })); expect((await snap(farmer)).products.find((p) => p.id === newProductId)?.points === 160, "not updated"); });
await step("消費者：買到新商品後庫存扣減", async () => {
  ok(await act(consumer, "redeem_product", { productId: newProductId, quantity: 2, recipientName: "林子晴", recipientPhone: "0912345678", postalCode: "106", shippingCity: "台北市", shippingDistrict: "大安區", shippingAddress: "仁愛路四段 1 號" }));
  expect((await snap(farmer)).products.find((p) => p.id === newProductId)?.stock === 2, "stock not reduced");
});
await step("消費者：超過庫存會被拒絕", async () => { const r = await act(consumer, "redeem_product", { productId: newProductId, quantity: 3, recipientName: "林子晴", recipientPhone: "0912345678", postalCode: "106", shippingCity: "台北市", shippingDistrict: "大安區", shippingAddress: "x" }); expect(r.status === 400, `status ${r.status}`); });
await step("小農：建立改善專案", async () => {
  const d = ok(await act(farmer, "create_project", { title: `E2E 節水專案 ${Date.now() % 10000}`, points: 100, targetPoints: 300, note: "E2E", purpose: "滴灌", impact: "節水", city: "雲林縣", district: "斗六市", distanceKm: 12, completionDate: "2027-03-31", proof: "照片", allocations: [{ label: "設備", amount: 300 }], story: {} }));
  newProjectId = d.projectId ?? (await snap(farmer)).projects.find((p) => p.title.startsWith("E2E 節水專案"))?.id;
  expect(newProjectId, "project id");
});
await step("消費者：支持到達標後專案停止募集", async () => {
  for (let i = 0; i < 3; i++) ok(await act(consumer, "support_project", { projectId: newProjectId }), `support ${i}`);
  const p = (await snap(consumer)).projects.find((x) => x.id === newProjectId);
  const r = await act(consumer, "support_project", { projectId: newProjectId });
  expect(r.status === 400, `4th support status ${r.status}, project ${JSON.stringify({ status: p?.status, progress: p?.progress })}`);
  return `專案狀態 ${p?.status}，進度 ${p?.progress}%`;
});
await step("小農：上傳永續證明（PDF）", async () => { ok(await api(farmer, "POST", "/api/uploads", form({ submissionType: "farmer_evidence", evidenceType: "友善耕作紀錄", title: "E2E 友善耕作紀錄" }, pdf, `farm-${Date.now()}.pdf`, "application/pdf"), true)); });
await step("小農：登記專案佐證", async () => { ok(await act(farmer, "submit_evidence", { projectId: newProjectId, title: "E2E 施工照片", evidenceType: "低碳作業證明" })); });
let reportId;
await step("小農：送出專案成果", async () => {
  ok(await act(farmer, "submit_outcome", { projectId: newProjectId, waterLiters: 12000, carbonKg: 300, beneficiaries: 20, note: "E2E 成果" }));
  reportId = (await snap(institution)).outcomeReports.find((r) => r.projectId === newProjectId && r.status === "submitted")?.id;
  expect(reportId, "institution cannot see report");
});
await step("機構：核准成果，專案變為完成", async () => { ok(await act(institution, "verify_outcome", { reportId })); const p = (await snap(admin)).projects.find((x) => x.id === newProjectId); expect(p?.status === "completed", `project ${p?.status}`); });
let storyImage;
await step("小農：上傳故事圖片並儲存故事草稿", async () => {
  storyImage = ok(await api(farmer, "POST", "/api/uploads", form({ submissionType: "farmer_media", mediaKind: "story" }, png, "story.png", "image/png"), true)).fileKey;
  const f = await snap(farmer);
  ok(await act(farmer, "update_farmer_story", { ...(f.farmerStory ?? {}), headline: f.farmerStory?.headline || "E2E 故事", summary: f.farmerStory?.summary || "摘要", body: f.farmerStory?.body || "內文", quote: f.farmerStory?.quote || "引言", imageKey: storyImage, status: f.farmerStory?.status === "published" ? "published" : "draft" }));
  const img = await fetch(`${base}/api/farmer-media?key=${encodeURIComponent(storyImage)}`); expect(img.status === 200 || img.status === 404, `media HTTP ${img.status}`);
  return `圖片讀取 HTTP ${img.status}`;
});
let newsId;
await step("小農：發布最新消息", async () => {
  const d = ok(await act(farmer, "create_farmer_news", { title: "E2E 收成消息", content: "今年收成很好", category: "收成", status: "draft" }));
  newsId = d.newsId ?? d.id ?? (await snap(farmer)).farmerNews.find((n) => n.title === "E2E 收成消息")?.id;
  ok(await act(farmer, "update_farmer_news", { id: newsId, title: "E2E 收成消息", content: "今年收成很好（更新）", category: "收成", status: "published" }));
  expect((await snap(farmer)).farmerNews.find((n) => n.id === newsId)?.status === "published", "not published");
});
await step("消費者：看得到支持過的小農的新消息", async () => { const n = (await snap(consumer)).consumerNews.find((x) => x.id === newsId); expect(n, "news not pushed to consumer"); });

// ---------- Resources (farmer ↔ institution) ----------
let redemptionId;
await step("管理員：發送綠點給測試小農", async () => {
  const f = await snap(farmer);
  ok(await act(admin, "admin_send_points", { profileId: f.farmer.id, points: 1000 }));
  expect((await snap(farmer)).farmer.points === f.farmer.points + 1000, "points not received");
});
await step("小農：兌換農業資源", async () => {
  const f = await snap(farmer);
  const offer = f.resources.find((r) => r.requiredScore <= f.farmer.points);
  ok(await act(farmer, "redeem_resource", { offerId: offer.id, cooperative: "斗六市農會", contactName: "王小農", contactPhone: "0933123456", fulfillmentType: "delivery", deliveryAddress: "雲林縣斗六市 E2E 路 1 號", note: "E2E" }));
  const after = await snap(farmer);
  redemptionId = after.resourceRedemptions[0]?.id;
  expect(after.farmer.points === f.farmer.points - offer.requiredScore, `points ${f.farmer.points} → ${after.farmer.points}`);
  return `${offer.name}，扣 ${offer.requiredScore} 點`;
});
let resourceChange;
await step("小農：申請修改資源配送地址", async () => {
  ok(await act(farmer, "request_resource_change", { redemptionId, fulfillmentType: "delivery", cooperative: "斗六市農會", contactName: "王小農", contactPhone: "0933123456", deliveryAddress: "雲林縣斗六市 E2E 路 9 號", reasonCode: "delivery_change", reasonDetail: "換地址" }));
  resourceChange = (await snap(institution)).changeRequests.find((r) => r.targetId === redemptionId && r.status === "pending")?.id;
  expect(resourceChange, "institution cannot see change");
});
await step("機構：核准修改並推進履約到完成", async () => {
  ok(await act(institution, "review_resource_change", { requestId: resourceChange, decision: "approved", reviewNote: "OK" }));
  for (let i = 0; i < 3; i++) ok(await act(institution, "advance_resource_redemption", { redemptionId }), `advance ${i}`);
  const r = (await snap(farmer)).resourceRedemptions.find((x) => x.id === redemptionId);
  expect(r.stage === 3 && r.deliveryAddress.includes("9 號"), `stage ${r.stage} addr ${r.deliveryAddress}`);
});

// ---------- Institution ----------
let programId, procurementId;
await step("機構：建立綠點激勵計畫", async () => { const d = ok(await act(institution, "create_incentive", { name: "E2E 低碳通勤", sponsor: "E2E 企業", activityDescription: "搭乘大眾運輸", reward: "每次 10 點", budgetPoints: 5000, participantCount: 0, participantUnit: "人", esg: "氣候行動" })); programId = d.programId ?? (await snap(institution)).incentives.find((p) => p.name === "E2E 低碳通勤")?.id; expect(programId, "no id"); });
await step("機構：建立永續採購需求", async () => { const d = ok(await act(institution, "create_procurement", { title: "E2E 員工福利箱", category: "友善農產箱", quantity: 20, budgetPoints: 6000, deliveryRegion: "台北市" })); procurementId = d.procurementId ?? (await snap(institution)).procurements.find((p) => p.title === "E2E 員工福利箱")?.id; expect(procurementId, "no id"); });
await step("機構：產生成果報告頁資料", async () => { const d = await snap(institution); expect(d.outcomeReports.length > 0 && d.incentives.length > 0, "empty"); return `成果 ${d.outcomeReports.length} 筆・計畫 ${d.incentives.length} 項`; });

// ---------- Admin ----------
const a = await snap(admin);
await step("管理員：編輯帳號資料後還原", async () => {
  const acct = a.admin.accounts.find((x) => x.id === "consumer-007");
  ok(await act(admin, "admin_update_account", { profileId: acct.id, displayName: acct.displayName, email: acct.email, username: acct.username, city: "高雄市", district: "苓雅區", status: acct.status, pointAdjustment: 0, reason: "E2E" }));
  ok(await act(admin, "admin_update_account", { profileId: acct.id, displayName: acct.displayName, email: acct.email, username: acct.username, city: acct.city, district: acct.district, status: acct.status, pointAdjustment: 0, reason: "E2E 還原" }));
});
await step("管理員：停權後無法登入、恢復後可登入", async () => {
  const acct = (await snap(admin)).admin.accounts.find((x) => x.id === "farmer-003");
  ok(await act(admin, "admin_update_account", { profileId: acct.id, displayName: acct.displayName, email: acct.email, username: acct.username, city: acct.city, district: acct.district, status: "suspended", pointAdjustment: 0, reason: "E2E 停權" }));
  const blocked = await fetch(`${base}/api/auth`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.250" }, body: JSON.stringify({ role: "farmer", email: "farmer003", password: "12345678" }) });
  ok(await act(admin, "admin_update_account", { profileId: acct.id, displayName: acct.displayName, email: acct.email, username: acct.username, city: acct.city, district: acct.district, status: "active", pointAdjustment: 0, reason: "E2E 恢復" }));
  expect(blocked.status === 403, `suspended login HTTP ${blocked.status}`);
  await login("farmer", "farmer003", "12345678");
});
await step("管理員：調整商品／專案／計畫／採購", async () => {
  ok(await act(admin, "admin_update_product", { productId: newProductId, points: 170, stock: 2, status: "active" }), "product");
  ok(await act(admin, "admin_update_project", { projectId: project.id, points: project.points, targetPoints: project.targetPoints ?? (await snap(admin)).admin.projects.find((p) => p.id === project.id).targetPoints, status: "funding" }), "project");
  ok(await act(admin, "admin_update_incentive", { programId, budgetPoints: 5500, progress: 10 }), "incentive");
  ok(await act(admin, "admin_update_procurement", { procurementId, quantity: 25, budgetPoints: 6500, deliveryRegion: "新北市", status: "open" }), "procurement");
});
await step("管理員：系統參數儲存（原值）", async () => { const p = a.admin.parameters[0]; ok(await act(admin, "admin_update_parameter", { parameterKey: p.parameterKey, value: p.value })); });
await step("管理員：API 測試設定儲存（原值）", async () => { const s = a.integrationSettings[0]; ok(await act(admin, "update_integration_setting", { serviceKey: s.serviceKey, enabled: s.enabled, rewardPoints: s.rewardPoints, endpointLabel: s.endpointLabel, sampleResponse: JSON.stringify(s.sampleResponse) })); });
await step("管理員：範例資料模板儲存與產生", async () => {
  const t = a.admin.dataTemplates[0];
  ok(await act(admin, "admin_update_data_template", { templateKey: t.templateKey, schemaVersion: t.schemaVersion, sampleData: JSON.stringify(t.sampleData) }), "update");
  const g = ok(await act(admin, "admin_generate_data_template", { templateKey: t.templateKey }), "generate");
  return Object.keys(g).join(",");
});
await step("管理員：營運儀表板數字合理", async () => { const d = await snap(admin); const s = d.admin.summary; expect(s.totalAccounts >= d.admin.accounts.length && s.activeAccounts <= s.totalAccounts && Number.isInteger(s.totalPoints) && s.pendingReviews >= 0, JSON.stringify(s)); return JSON.stringify(s); });
await step("管理員：稽核紀錄有寫入", async () => { const logs = (await snap(admin)).admin.auditLogs; expect(logs.length > 0, "no logs"); return `最新：${logs[0].action}`; });

// ---------- Cross-role isolation spot checks ----------
await step("隔離：小農看不到別的小農的商品編輯權", async () => { const other = farmers.farmer004; if (!other) return "skip"; const r = await act(other, "update_product", { id: newProductId, title: "hack", points: 1, stock: 1, unit: "包", proof: "x", delivery: "x", description: "x" }); expect(r.status === 400 || r.status === 403, `status ${r.status}`); });
await step("隔離：消費者不能推進訂單", async () => { const r = await act(consumer, "advance_order", { orderId }); expect(r.status === 401 || r.status === 403, `status ${r.status}`); });

const final = (await snap(consumer)).consumer.points;
record("消費者綠點總變化", true, `${startPoints} → ${final}`);
writeFileSync(new URL("../.wrangler/transactions-e2e-report.json", import.meta.url), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
