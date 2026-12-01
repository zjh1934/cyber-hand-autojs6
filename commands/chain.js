// chain.js — 第二轮接力：读「上一轮设备回写的结果」，据此产出新结果。
// 证明链路不是一次性的：我发 → 它回 → 我读 → 我再发 → 它再回，可以一直转。
"use strict";

(function () {
    var TID = task.task_id || "relay-chain-001";
    var PREV = "results/relay-echo-001.json";

    // 边界要点：commands/ 必须按任务下发的 commit SHA 钉版本（防篡改）；
    // 但读「上行结果」要拿当前 HEAD，因为 result 是在那个 commit 之后才写回来的。
    var head = Relay.latestCommit(cfg);
    var prev = {};
    try { prev = JSON.parse(Relay.getFile(cfg, head, PREV)); }
    catch (e) { out("[chain] 读上一轮结果失败: " + e.message); }

    var hop = 1;
    var origin = "none";
    if (prev && prev.data) {
        hop = 2;
        origin = prev.data.received_task_id || "?";
    }

    var payload = {
        task_id: TID, ok: true, at: new Date().toISOString(),
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        hop: hop,
        proof: "本条是读了上一轮 results/ 之后才生成的，不是预先写死的",
        data: {
            from_task: origin,
            previous_suggestion: (prev && prev.next_suggestion) || "",
            derived_priority: (task.priority || 0) + 1,
            head_commit: head,
            note: "脚本能 Relay.getFile 读任意上行文件、Relay.putFile 写任意路径；上行字段完全自定义"
        },
        next_suggestion: "继续按 results/ 派生第三条，或换成截图/控件树/OCR 等任意任务"
    };

    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    // 再演示一次：写到我预设之外的路径，我照样能读到
    Relay.putFile(cfg, "assistant/inbox/" + TID + ".md",
        "# " + TID + "\n\n- hop: " + hop + "\n- from: " + origin +
        "\n- head: " + head + "\n- 来源: " + PREV + "\n",
        "inbox: " + TID);

    out("[chain] hop=" + hop + " | from=" + origin + " | 结果已写 results/" + TID + ".json");
    out("[chain] 同时写了 assistant/inbox/（不在预设分区里，照样回流）");
})();
