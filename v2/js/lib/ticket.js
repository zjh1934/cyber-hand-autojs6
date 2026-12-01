// ticket.js — 单 Executor 任务队列（借鉴 大肥鱼 2.0 的 Ticket/排队/失败重试/重启恢复）
// 规则：同一时刻只跑一个；按 priority 升序；同优先级按 manifest 顺序；
//       跑过的 sha256 不重跑；失败按 max_retries 重试；重启从本地 state 恢复。
"use strict";

(function (root) {
    var STATE = "/sdcard/CyberHand/state/executed.json";

    function load() {
        try {
            if (files.exists(STATE)) return JSON.parse(files.read(STATE));
        } catch (e) {}
        return { schema: 1, hashes: [], history: [] };
    }

    function save(s) {
        try {
            var d = "/sdcard/CyberHand/state";
            if (!files.exists(d)) files.mkdir(d);
            files.write(STATE, JSON.stringify(s, null, 2));
        } catch (e) {}
    }

    function build(manifest, state) {
        var done = {};
        for (var i = 0; i < (state.hashes || []).length; i++) done[state.hashes[i]] = true;
        var out = [], list = (manifest && manifest.scripts) || [];
        for (var j = 0; j < list.length; j++) {
            var s = list[j];
            if (!s.path || !s.sha256) continue;             // 未验签不进队
            if (done[s.sha256]) continue;                   // 跑过不重跑
            out.push({
                task_id: s.task_id || s.sha256.slice(0, 12),
                path: s.path, sha256: s.sha256,
                priority: typeof s.priority === "number" ? s.priority : 10,
                timeout_ms: s.timeout_ms || 120000,
                max_retries: typeof s.max_retries === "number" ? s.max_retries : 2,
                depends_on: s.depends_on || [],
                desc: s.desc || ""
            });
        }
        out.sort(function (a, b) { return a.priority - b.priority; });
        return out;
    }

    /** 同一 task_id 只留一条 */
    function dedup(q) {
        var seen = {}, out = [];
        for (var i = 0; i < q.length; i++) {
            if (seen[q[i].task_id]) continue;
            seen[q[i].task_id] = true;
            out.push(q[i]);
        }
        return out;
    }

    function markDone(state, task, result) {
        if (state.hashes.indexOf(task.sha256) < 0) state.hashes.push(task.sha256);
        state.history.push({ task_id: task.task_id, at: new Date().toISOString(),
                             ok: true, ms: result.ms || 0 });
        if (state.history.length > 300) state.history.shift();
        save(state);
        return state;
    }

    function markFailed(state, task, error, abandoned) {
        state.history.push({ task_id: task.task_id, at: new Date().toISOString(),
                             ok: false, error: String(error).slice(0, 500) });
        if (abandoned && state.hashes.indexOf(task.sha256) < 0)
            state.hashes.push(task.sha256);   // 到重试上限才放弃
        save(state);
        return state;
    }

    var mod = {
        STATE: STATE, load: load, save: save, build: build, dedup: dedup,
        markDone: markDone, markFailed: markFailed
    };
    if (typeof module !== "undefined" && module.exports) module.exports = mod;
    if (root) root.Ticket = mod;
    return mod;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));
