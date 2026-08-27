#!/usr/bin/env node
/* ============================================================
 * 装修工作台 · 自建服务器后端
 * 技术栈：Node.js 标准库（http + fs），零 npm 依赖
 * 功能：
 *   - 静态托管 renovation-workspace.html（含 SDK 兼容层）
 *   - REST API 提供四张表（任务/预算/灵感/档案）的增删改查
 *   - 数据存 data.json（内存 + 防抖原子写盘），所有访客读写同一份
 * 用法：
 *   node server.js [端口]     # 默认 8080
 * ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.argv[2] || process.env.PORT || '8080', 10);
const DIR = __dirname;
const HTML_FILE = path.join(DIR, 'renovation-workspace.html');
const DATA_FILE = path.join(DIR, 'data.json');

/* ---------- 五张表的元信息（与资料库建表 schema 保持一致） ---------- */
const DB_META = {
  'LcXCvQsKmghxkHYjhtvDcu': { table: 'tasks', label: '装修待办表' },
  'T5ZdlmdLWKNpjGLS44ITV3': { table: 'budget', label: '装修预算表' },
  'rB6utjSlXcA1yqB0K4BG7L': { table: 'inspiration', label: '装修灵感库' },
  'SbaTvQyXzsJfwGsbk45m1u': { table: 'profile', label: '装修档案表' },
  'PHChase20260826x1': { table: 'purchase', label: '购买清单表' }
};

const SCHEMAS = {
  tasks: { properties: [
    { name: '任务名称', type: 'text', config: {} },
    { name: '施工阶段', type: 'select', config: { options: ['设计','拆改','水电','泥木','油漆','安装','软装','完工','日常'] } },
    { name: '优先级', type: 'select', config: { options: ['P0','P1','P2'] } },
    { name: '分类', type: 'select', config: { options: ['工程','采购','联系','其他'] } },
    { name: '截止日期', type: 'date', config: {} },
    { name: '已完成', type: 'checkbox', config: {} },
    { name: '真实开始日', type: 'date', config: {} },
    { name: '真实完成日', type: 'date', config: {} },
    { name: '备注', type: 'text', config: {} }
  ]},
  budget: { properties: [
    { name: '项目名称', type: 'text', config: {} },
    { name: '预算分类', type: 'select', config: { options: ['主材','辅材','人工','家具家电','软装','其他'] } },
    { name: '施工阶段', type: 'select', config: { options: ['设计','拆改','水电','泥木','油漆','安装','软装','完工'] } },
    { name: '预算金额', type: 'currency', config: {} },
    { name: '实际花销', type: 'currency', config: {} },
    { name: '备注', type: 'text', config: {} }
  ]},
  inspiration: { properties: [
    { name: '图片', type: 'image', config: {} },
    { name: '风格标签', type: 'multi_select', config: { options: ['侘寂','中古','现代','简约','日式','北欧','工业','法式','新中式','其他'] } },
    { name: '描述', type: 'text', config: {} },
    { name: '收藏', type: 'checkbox', config: {} }
  ]},
  profile: { properties: [
    { name: '风格', type: 'text', config: {} },
    { name: '面积', type: 'number', config: {} },
    { name: '户型号', type: 'text', config: {} },
    { name: '总预算', type: 'currency', config: {} },
    { name: '装修方式', type: 'select', config: { options: ['全包','半包','清包'] } },
    { name: '开工日期', type: 'date', config: {} }
  ]},
  purchase: { properties: [
    { name: '物品名称', type: 'text', config: {} },
    { name: '分类', type: 'select', config: { options: ['主材','辅材','家具家电','软装','五金','其他'] } },
    { name: '数量', type: 'number', config: {} },
    { name: '单位', type: 'select', config: { options: ['件','个','套','米','平方米','桶','箱','其他'] } },
    { name: '单价', type: 'currency', config: {} },
    { name: '购买状态', type: 'select', config: { options: ['待购买','已购买','已退货'] } },
    { name: '购买日期', type: 'date', config: {} },
    { name: '购买渠道', type: 'select', config: { options: ['未填','线下','淘宝','天猫','京东','拼多多','抖音','快手','唯品会','苏宁易购','闲鱼','1688','小红书','其他'] } },
    { name: '备注', type: 'text', config: {} }
  ]}
};

/* ---------- 数据存储：内存 + 防抖原子写盘 ---------- */
let data = { tasks: [], budget: [], inspiration: [], profile: [], purchase: [] };
let writeTimer = null;
let writePending = false;

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    data = {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      budget: Array.isArray(parsed.budget) ? parsed.budget : [],
      inspiration: Array.isArray(parsed.inspiration) ? parsed.inspiration : [],
      profile: Array.isArray(parsed.profile) ? parsed.profile : [],
      purchase: Array.isArray(parsed.purchase) ? parsed.purchase : []
    };
    console.log('[data] 已加载', DATA_FILE, '(' + totalCount() + ' 条记录)');
  } catch (e) {
    console.log('[data] data.json 不存在或损坏，使用内置示例数据');
  }
}

function totalCount() {
  return data.tasks.length + data.budget.length + data.inspiration.length + data.profile.length + data.purchase.length;
}

function persist() {
  if (writePending) return; // 已有一次写盘在排队
  writePending = true;
  clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writePending = false;
    const tmp = DATA_FILE + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 0), 'utf-8');
      fs.renameSync(tmp, DATA_FILE);
      console.log('[data] 已写盘', new Date().toISOString(), '(' + totalCount() + ' 条记录)');
    } catch (e) {
      console.error('[data] 写盘失败:', e.message);
    }
  }, 300);
}

/* ---------- 工具 ---------- */
function genId() {
  return 'r' + Date.now().toString(36) + Math.random().toString(36).substr(2, 8);
}
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 50 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); } catch (e) { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

/* ---------- API 路由 ---------- */
function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;

  // 静态页
  if (method === 'GET' && (p === '/' || p === '/index.html')) {
    fs.readFile(HTML_FILE, (err, buf) => {
      if (err) { json(res, 500, { error: 'HTML 文件缺失: ' + HTML_FILE }); return; }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-cache'
      });
      res.end(buf);
    });
    return;
  }

  // 健康检查
  if (method === 'GET' && p === '/api/health') {
    json(res, 200, { ok: true, time: Date.now(), total: totalCount() });
    return;
  }

  // 全量导出（备份）
  if (method === 'GET' && p === '/api/export') {
    json(res, 200, { ok: true, exportedAt: new Date().toISOString(), data: data });
    return;
  }

  // 查询
  if (method === 'GET' && p === '/api/query') {
    const meta = DB_META[url.searchParams.get('db') || ''];
    if (!meta) { json(res, 400, { error: '未知 db' }); return; }
    json(res, 200, { results: data[meta.table] });
    return;
  }

  // schema
  if (method === 'GET' && p === '/api/schema') {
    const meta = DB_META[url.searchParams.get('db') || ''];
    if (!meta) { json(res, 400, { error: '未知 db' }); return; }
    json(res, 200, SCHEMAS[meta.table]);
    return;
  }

  // 新增
  if (method === 'POST' && p === '/api/records') {
    readBody(req).then((body) => {
      const meta = DB_META[body.db || ''];
      if (!meta) { json(res, 400, { error: '未知 db' }); return; }
      const rec = Object.assign({ _id: genId() }, body.properties || {});
      data[meta.table].push(rec);
      persist();
      json(res, 200, { ok: true, id: rec._id });
    }).catch((e) => json(res, 400, { error: e.message }));
    return;
  }

  // 更新（含属性删除：properties 中为 null 的字段将被移除）
  const recMatch = p.match(/^\/api\/records\/([^/]+)$/);
  if (recMatch && (method === 'PUT' || method === 'PATCH')) {
    readBody(req).then((body) => {
      const meta = DB_META[body.db || ''];
      if (!meta) { json(res, 400, { error: '未知 db' }); return; }
      const rid = decodeURIComponent(recMatch[1]);
      const list = data[meta.table];
      const idx = list.findIndex((r) => r._id === rid);
      if (idx < 0) { json(res, 404, { error: '记录不存在' }); return; }
      const props = body.properties || {};
      Object.keys(props).forEach((k) => {
        if (props[k] === null || props[k] === undefined) { delete list[idx][k]; }
        else { list[idx][k] = props[k]; }
      });
      persist();
      json(res, 200, { ok: true });
    }).catch((e) => json(res, 400, { error: e.message }));
    return;
  }

  // 删除
  if (recMatch && method === 'DELETE') {
    const meta = DB_META[url.searchParams.get('db') || ''];
    if (!meta) { json(res, 400, { error: '未知 db' }); return; }
    const rid = decodeURIComponent(recMatch[1]);
    const list = data[meta.table];
    const idx = list.findIndex((r) => r._id === rid);
    if (idx < 0) { json(res, 404, { error: '记录不存在' }); return; }
    list.splice(idx, 1);
    persist();
    json(res, 200, { ok: true });
    return;
  }

  // 重置为示例数据（需二次确认字段）
  if (method === 'POST' && p === '/api/reset') {
    readBody(req).then((body) => {
      if (body.confirm !== 'RESET') { json(res, 400, { error: '缺少确认' }); return; }
      data = {
        tasks: body.tasks || [],
        budget: body.budget || [],
        inspiration: body.inspiration || [],
        profile: body.profile || [],
        purchase: body.purchase || []
      };
      persist();
      json(res, 200, { ok: true });
    }).catch((e) => json(res, 400, { error: e.message }));
    return;
  }

  json(res, 404, { error: 'Not Found: ' + method + ' ' + p });
}

/* ---------- 启动 ---------- */
loadData();
const server = http.createServer(route);
server.listen(PORT, '0.0.0.0', () => {
  console.log('==================================================');
  console.log('  装修工作台 自建服务器已启动');
  console.log('  本机访问:  http://127.0.0.1:' + PORT);
  console.log('  局域网/公网访问: http://<服务器IP>:' + PORT);
  console.log('  数据文件:  ' + DATA_FILE);
  console.log('==================================================');
});
server.on('error', (e) => {
  console.error('启动失败:', e.message);
  if (e.code === 'EADDRINUSE') console.error('端口 ' + PORT + ' 被占用，请换端口: node server.js <新端口>');
  process.exit(1);
});
