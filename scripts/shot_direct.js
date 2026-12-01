// Cyber Hand · 单文件截图回传
// 在 AutoJS6 里直接运行本文件即可，不需要守护进程 / 闹钟 / 定时轮询。
// 用法：
//   1) 把下面 TOKEN 改成 cyber-hand-scripts 私有仓的 fine-grained PAT
//      （若同目录已有 config.json，会自动读里面的 token，这行可留空）
//   2) AutoJS6 里点运行，首次会弹系统截屏授权，点「允许 / 立即开始」
//   3) 脚本把当前屏幕压成 JPEG，base64 写回私有仓 shots/relay-shot-001.json
//   4) 我这边用 tools/read_shot.py 读回来解码，就能看到这张图
"use strict";

var TOKEN = "PASTE_YOUR_PAT_HERE";
var OWNER = "zjh1934";
var REPO  = "cyber-hand-scripts";
var BRANCH = "main";
var TID   = "relay-shot-001";
var OUT_PATH = "shots/" + TID + ".json";

function out(s) { try { log(s); } catch (e) {} try { toast(s); } catch (e) {} }

function readToken() {
  try {
    var p = files.path("./config.json");
    if (files.exists(p)) {
      var c = JSON.parse(files.read(p));
      if (c && c.token) return c.token;
    }
  } catch (e) {}
  return TOKEN;
}

function b64OfBytes(bytes) {
  return String(java.util.Base64.getEncoder().encodeToString(bytes));
}
function b64OfText(s) {
  return String(java.util.Base64.getEncoder().encodeToString(
    new java.lang.String(s).getBytes("UTF-8")));
}

function putJson(tok, obj) {
  var fileText = JSON.stringify(obj);
  var body = JSON.stringify({
    message: "shot: " + TID + " [skip ci]",
    content: b64OfText(fileText),
    branch: BRANCH
  });
  var url = "https://api.github.com/repos/" + OWNER + "/" + REPO +
            "/contents/" + OUT_PATH;
  var conn = new java.net.URL(url).openConnection();
  conn.setRequestMethod("PUT");
  conn.setDoOutput(true);
  conn.setConnectTimeout(20000);
  conn.setReadTimeout(45000);
  conn.setRequestProperty("Authorization", "Bearer " + tok);
  conn.setRequestProperty("Accept", "application/vnd.github+json");
  conn.setRequestProperty("Content-Type", "application/json");
  conn.setRequestProperty("User-Agent", "cyber-hand/1.3");
  var os = conn.getOutputStream();
  os.write(new java.lang.String(body).getBytes("UTF-8"));
  os.flush(); os.close();
  var code = conn.getResponseCode();
  if (code !== 200 && code !== 201) {
    var es = conn.getErrorStream();
    var msg = "";
    if (es) {
      var br = new java.io.BufferedReader(new java.io.InputStreamReader(es, "UTF-8"));
      var line; while ((line = br.readLine()) !== null) msg += line;
      br.close();
    }
    throw new Error("PUT -> HTTP " + code + " " + msg.slice(0, 300));
  }
  conn.disconnect();
}

function toJpegB64(img) {
  // Path A: Bitmap.compress（最省事）
  try {
    var bm = img.getBitmap();
    if (bm) {
      var bos = new java.io.ByteArrayOutputStream();
      bm.compress(android.graphics.Bitmap.CompressFormat.JPEG, 65, bos);
      var r = b64OfBytes(bos.toByteArray());
      bos.close();
      if (r) return r;
    }
  } catch (e) { out("[shot] bitmap path: " + e.message); }

  // Path B: 存文件再读字节
  var tmp = files.path("./_cyberhand_shot.jpg");
  images.save(img, tmp, "jpeg", 65);
  var bytes = null;
  try { bytes = files.readBytes(tmp); } catch (e) {}
  if (!bytes) {
    try { bytes = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(tmp)); }
    catch (e2) { out("[shot] nio: " + e2.message); }
  }
  if (!bytes) throw new Error("cannot read jpeg bytes");
  return b64OfBytes(bytes);
}

var tok = readToken();
if (!tok || tok === "PASTE_YOUR_PAT_HERE" || tok.indexOf("ghp_") !== 0) {
  out("[shot] 需要先填 TOKEN（私有仓 PAT）");
} else {
  try {
    out("[shot] 请求截屏权限…");
    try { if (typeof auto !== "undefined") auto.waitFor(); } catch (e) {}
    var granted = false;
    try {
      granted = (typeof requestScreenCapture !== "undefined")
        ? requestScreenCapture(false)
        : images.requestScreenCapture(false);
    } catch (e) { out("[shot] requestScreenCapture: " + e.message); }
    if (!granted) throw new Error("截屏未授权：请在系统弹窗点允许，再运行一次");

    var img = null;
    try {
      img = (typeof captureScreen !== "undefined") ? captureScreen() : images.captureScreen();
    } catch (e) { throw new Error("captureScreen: " + e.message); }
    if (!img) throw new Error("captureScreen 返回空");

    var w = img.getWidth(), h = img.getHeight();
    out("[shot] 已截 " + w + "x" + h);
    var tw = w, th = h;
    if (w > 800) {
      try {
        tw = 800; th = Math.round(h * 800 / w);
        var small = images.resize(img, [tw, th]);
        if (small) { try { img.recycle(); } catch (e) {} img = small; }
      } catch (e) { out("[shot] 缩放跳过: " + e.message); tw = w; th = h; }
    }

    var data = toJpegB64(img);
    try { img.recycle(); } catch (e) {}
    out("[shot] base64 " + data.length + " 字符，正在回传…");

    var model = "";
    try { if (typeof device !== "undefined") model = String(device.model || ""); } catch (e) {}
    putJson(tok, {
      task_id: TID, ok: true, at: new Date().toISOString(),
      mime: "image/jpeg", encoding: "base64",
      width: tw, height: th, chars: data.length, device: model,
      data: data
    });
    out("[shot] OK -> " + OUT_PATH + " （我这边可以读到了）");
  } catch (err) {
    out("[shot] FAIL: " + err.message);
    try {
      putJson(tok, { task_id: TID, ok: false, error: err.message,
        stack: String(err.stack || ""), at: new Date().toISOString() });
    } catch (e2) {}
  }
}
