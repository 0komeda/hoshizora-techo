// 実行: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code = ["storage.js", "backup.js"].map(f => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf-8")).join("\n");
const ctx = vm.createContext({});
vm.runInContext(`${code}\nglobalThis.api={createLocalStore,createCloudStore,mergeEarly,readBackup,makeBackup,isDate}`, ctx);
const { createLocalStore, createCloudStore, mergeEarly, readBackup, makeBackup, isDate } = ctx.api;
const plain = v => JSON.parse(JSON.stringify(v));

function fakeLs(init = {}, fail) {
  const m = { ...init };
  return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { if (fail) throw Object.assign(new Error(), { name: fail }); m[k] = v; } };
}

test("最初の版の保存データをそのまま読み書きできる", async () => {
  const old = { diary: { "2026-12-01": { text: "a" } }, habits: {}, wishes: {}, settings: {} };
  const ls = fakeLs({ "yutaka-v1": JSON.stringify(old) });
  const store = createLocalStore(() => ls);
  const { data, error } = store.load();
  assert.deepEqual([plain(data), error], [old, null]);
  assert.equal(await store.save("diary", "x", {}, data), null);
  assert.deepEqual(JSON.parse(ls.m["yutaka-v1"]), old);
});

test("壊れたデータは別名で残し、保存の失敗は理由を返す", async () => {
  const ls = fakeLs({ "yutaka-v1": "{broken" });
  assert.match(createLocalStore(() => ls).load().error, /消さずに/);
  assert.equal(ls.m["yutaka-v1-broken"], "{broken");
  assert.match(await createLocalStore(() => fakeLs({}, "QuotaExceededError")).save("", "", null, {}), /いっぱい/);
  const blocked = createLocalStore(() => { throw new Error("SecurityError"); });
  assert.match(blocked.load().error, /保存できません/);
  assert.equal((await blocked.saveAll([1, 2], {})).ok, 0);
});

test("クラウドは、成功した件数だけを数える", async () => {
  const db = { doc: p => ({ set: () => p.endsWith("/b") ? Promise.reject(new Error()) : Promise.resolve() }) };
  const r = await createCloudStore(db, "u").saveAll(["a", "b", "c"].map(id => ({ kind: "wishes", id, obj: {} })));
  assert.equal(r.ok, 2);
  assert.ok(r.error);
});

test("クラウドは、同じ項目を順番に保存し、古い控えの内容では始めない", async () => {
  let running = 0, most = 0; const log = [], subs = [];
  const db = {
    doc: () => ({ set: async o => { most = Math.max(most, ++running); await new Promise(r => setTimeout(r, 5)); log.push(o.n); running--; } }),
    collection: () => ({ onSnapshot: f => subs.push(f) })
  };
  const store = createCloudStore(db, "u");
  await Promise.all([1, 2, 3].map(n => store.save("diary", "d", { n })));
  assert.deepEqual([most, log], [1, [1, 2, 3]]);

  const got = [];
  store.watch((k, o) => got.push([k, Object.keys(o).length]), () => {});
  const snap = (fromCache, n) => ({ metadata: { fromCache }, docs: Array.from({ length: n }, (_, i) => ({ id: "x" + i, data: () => ({}) })) });
  subs[0](snap(true, 1)); subs[0](snap(false, 2)); subs[0](snap(true, 3));
  assert.deepEqual(got, [["diary", 2], ["diary", 3]]);
});

test("読み込み前に書いた日記は、クラウドの内容を消さずに合わせる", () => {
  const m = (c, x) => mergeEarly("diary", c, x);
  assert.equal(m({ text: "朝の散歩", energy: 2 }, { text: "昼ごはん" }).text, "朝の散歩\n昼ごはん");
  assert.equal(m({ text: "朝", energy: 2 }, { text: "朝の散歩" }).text, "朝の散歩");
  assert.equal(m({ text: "朝の散歩", energy: 2 }, { text: "朝" }), undefined);
  assert.equal(m({ text: "朝" }, null), undefined);
  assert.deepEqual(plain(m({ text: "朝" }, { text: "", energy: 3 })), { text: "朝", energy: 3 });
});

test("日付は実在するものだけを通す", () => {
  for (const ok of ["2026-12-17", "2024-02-29"]) assert.ok(isDate(ok));
  for (const ng of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-1-1", "<b>"]) assert.ok(!isDate(ng));
});

test("復元データの検証", () => {
  const good = { diary: { "2026-12-01": { text: "a", energy: 2, at: 1 } }, wishes: { w1: { text: "旅", done: true, doneAt: "2026-12-02" } }, settings: { me: { birth: "1990-01-01", years: 90 }, prefs: { theme: "dark", goal: 10 } }, habits: {} };
  const r = readBackup(makeBackup(good));
  assert.deepEqual([r.list.length, r.skipped], [4, 0]);

  const bad = {
    diary: { "2026-02-30": { text: "a" }, "2026-12-03": { text: 5 }, "2026-12-04": { text: "x", energy: 9 }, "2026-12-05": { text: "ok", extra: "<img>" }, "2026-12-06": "文字" },
    wishes: { "a/b": { text: "x" }, w: { text: "" }, w2: { text: "x", doneAt: "きのう" }, w3: [] },
    settings: { me: { birth: 5 }, prefs: { theme: "x" }, other: {} }, habits: []
  };
  const b = readBackup(makeBackup(bad));
  assert.deepEqual(plain(b.list), [{ kind: "diary", id: "2026-12-05", obj: { text: "ok" } }]);
  assert.equal(b.skipped, 12);
  const proto = readBackup('{"app":"yutaka-techo","version":1,"data":{"wishes":{"__proto__":{"text":"x"},"ok":{"text":"y"}}}}');
  assert.deepEqual(plain(proto.list.map(x => x.id)), ["ok"]);
});

test("別のアプリ・別の版・壊れたファイルは読み込まない", () => {
  for (const t of ["", "[]", "null", "{}", '{"app":"x","version":1,"data":{}}', '{"app":"yutaka-techo","version":2,"data":{"diary":{}}}', '{"app":"yutaka-techo","version":1,"data":{}}'])
    assert.ok(readBackup(t).error, t);
});
