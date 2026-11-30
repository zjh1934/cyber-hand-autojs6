// scripts/hello.js — 示例：新脚本被自动抓到后执行，输出进日志
"use strict";
log("hello from cyber-hand @ " + new Date().toISOString());
if (typeof toast !== "undefined") toast("赛博助手：新脚本已执行");
var cfg = { "title": "赛博助手", "text": "到点啦" };
log("cfg=" + JSON.stringify(cfg));
