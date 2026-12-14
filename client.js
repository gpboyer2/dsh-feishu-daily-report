(() => {
  // utils/array.js
  function toggleItem(items, item) {
    return items.includes(item) ? items.filter((value) => value !== item) : items.concat([item]);
  }
  function mergeUnique(items, extra) {
    return [.../* @__PURE__ */ new Set([...items, ...extra])];
  }

  // utils/json.js
  function parseJsonResponse(text, rawLimit = 300) {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { raw: text.slice(0, rawLimit) };
    }
  }

  // utils/http.js
  async function fetchJson(url, options = {}) {
    const init = { method: options.method || "GET", headers: {} };
    if (options.body) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const response = await fetch(url, init);
    const data = parseJsonResponse(await response.text());
    if (!response.ok) throw new Error(data.error || "HTTP " + response.status);
    return data;
  }

  // src/client/api.js
  var API = "/api/feishu-daily-report";
  function api(path, options) {
    return fetchJson(API + path, options);
  }

  // src/client/model.js
  var DEFAULT_REPOS = [
    "/Users/peng/Desktop/Project/software-factory",
    "/Users/peng/Desktop/Project/software-factory-simba",
    "/Users/peng/Desktop/Project/software-factory_classification-management",
    "/Users/peng/Desktop/Project/software-factory_efficiency-UnitTestWeaver"
  ];
  function initialData() {
    return {
      webhook: "",
      webhookMasked: "",
      prompt: "",
      repositories: [],
      authors: [],
      schedule: { enabled: true, mode: "daily", deadline: "17:00", askAheadMinutes: 30 },
      nextRunAt: null,
      deadlineAt: null,
      draftReady: false,
      sentDate: null
    };
  }
  function configBody(data) {
    const { webhook, prompt, repositories, authors, schedule } = data;
    return { webhook, prompt, repositories, authors, schedule };
  }
  function formatPreview(result) {
    return (result.text || "").trim();
  }

  // utils/dom.js
  function resizeTextarea(element) {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = element.scrollHeight + "px";
  }

  // src/client/hooks.js
  function createUseAutoSizeTextarea(React) {
    return function useAutoSizeTextarea(value) {
      const ref = React.useRef ? React.useRef(null) : { current: null };
      React.useEffect(() => resizeTextarea(ref.current), [value]);
      return ref;
    };
  }
  function createUseAction(React) {
    return function useAction(patch) {
      const [busy, setBusy] = React.useState("");
      const [status, setStatus] = React.useState("");
      async function run(key, fn, okText, busyText) {
        setBusy(key);
        setStatus(busyText || "");
        try {
          const result = await fn();
          setStatus(okText || "完成");
          if (result && result.webhookMasked) patch({ webhookMasked: result.webhookMasked });
          if (result && result.nextRunAt !== void 0) patch({ nextRunAt: result.nextRunAt });
          return result;
        } catch (error) {
          setStatus("失败：" + (error && error.message ? error.message : String(error)));
          return null;
        } finally {
          setBusy("");
        }
      }
      return { busy, status, setStatus, run };
    };
  }

  // utils/time.js
  function formatTime(ms) {
    if (!ms) return "未安排";
    return new Date(ms).toLocaleString("zh-CN", {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  // src/client/components.js
  function createFields(React) {
    const h = React.createElement;
    function Field(props) {
      return h(
        "div",
        null,
        h("div", { className: "fdr-label" }, props.label, props.hint ? h("span", { className: "fdr-hint" }, props.hint) : null),
        props.children
      );
    }
    function Button(props) {
      return h("button", {
        type: "button",
        className: "fdr-btn " + (props.primary ? "fdr-btn-primary" : "fdr-btn-ghost"),
        disabled: props.disabled,
        onClick: props.onClick
      }, props.children);
    }
    function RepositoryFields({ repositories, onToggle, onPick, picking }) {
      return h(
        React.Fragment,
        null,
        h("div", { className: "fdr-label" }, "日报来源", h("span", { className: "fdr-hint" }, "只统计你本人的提交")),
        h("div", { className: "fdr-repos" }, mergeUnique(DEFAULT_REPOS, repositories).map((repo) => {
          const on = repositories.includes(repo);
          return h(
            "label",
            { key: repo, className: "fdr-chip " + (on ? "fdr-chip-on" : "") },
            h("input", { type: "checkbox", checked: on, onChange: () => onToggle(repo) }),
            repo.split("/").pop()
          );
        })),
        h(
          "div",
          { className: "fdr-add" },
          h(Button, { onClick: onPick, disabled: picking }, picking ? "正在选择目录…" : "选择目录…")
        )
      );
    }
    function ScheduleFields({ data, onChange }) {
      const schedule = data.schedule;
      return h(
        "div",
        { className: "fdr-sched" },
        h("button", {
          type: "button",
          role: "switch",
          className: "fdr-switch",
          "aria-checked": schedule.enabled ? "true" : "false",
          onClick: () => onChange({ enabled: !schedule.enabled })
        }, h("span", { className: "fdr-switch-thumb" })),
        h("span", { className: "fdr-label", style: { margin: 0 } }, "定时发送"),
        h(
          "select",
          { className: "fdr-select", value: schedule.mode, onChange: (event) => onChange({ mode: event.target.value }) },
          h("option", { value: "daily" }, "每天"),
          h("option", { value: "once" }, "指定一次")
        ),
        h("input", {
          className: "fdr-input fdr-time",
          type: "time",
          value: schedule.deadline || schedule.time || "17:30",
          onChange: (event) => onChange({ deadline: event.target.value })
        }),
        h("span", { className: "fdr-hint" }, "前"),
        h(
          "select",
          {
            className: "fdr-select",
            value: String(schedule.askAheadMinutes || 30),
            onChange: (event) => onChange({ askAheadMinutes: Number(event.target.value) })
          },
          h("option", { value: "15" }, "15 分钟"),
          h("option", { value: "30" }, "30 分钟"),
          h("option", { value: "60" }, "60 分钟"),
          h("option", { value: "120" }, "2 小时")
        ),
        h("span", { className: "fdr-hint" }, "弹草稿给你改；不回复到点自动发"),
        h(
          "span",
          { className: "fdr-next" },
          "询问 " + formatTime(data.nextRunAt) + " · 兜底 " + formatTime(data.deadlineAt) + (data.sentDate ? " · 今日已发" : data.draftReady ? " · 草稿已就绪" : "")
        )
      );
    }
    function DraftEditor({ text, onChange, onSend, onReload, busy }) {
      return h(
        "div",
        { className: "fdr-draft" },
        h("div", { className: "fdr-label" }, "待确认草稿", h("span", { className: "fdr-hint" }, "可直接改，改完点发送")),
        h("textarea", { className: "fdr-textarea fdr-draft-text", value: text, onChange: (event) => onChange(event.target.value) }),
        h(
          "div",
          { className: "fdr-actions" },
          h(Button, { primary: true, disabled: busy === "draft-send", onClick: onSend }, "发送这份草稿"),
          h(Button, { onClick: onReload }, "重新读取")
        )
      );
    }
    function PreviewPanel({ text, onChange, onSend, onSave, busy }) {
      return h(
        "div",
        { className: "fdr-draft" },
        h(
          "div",
          { className: "fdr-label" },
          "日报预览",
          h("span", { className: "fdr-hint" }, "不满意可以直接改，改完点发送；不改就是这份发出去")
        ),
        h("textarea", { className: "fdr-textarea fdr-draft-text", value: text, onChange: (event) => onChange(event.target.value) }),
        h(
          "div",
          { className: "fdr-actions" },
          h(Button, { primary: true, disabled: busy === "preview-send", onClick: onSend }, "发送这份预览"),
          h(Button, { disabled: busy === "preview-save", onClick: onSave }, "存为待确认草稿")
        )
      );
    }
    return { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel };
  }

  // src/client/page.js
  function createComponents(React, options = {}) {
    const h = React.createElement;
    const pickDirectory = typeof options.pickDirectory === "function" ? options.pickDirectory : null;
    const { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel } = createFields(React);
    const useAction = createUseAction(React);
    const useAutoSizeTextarea = createUseAutoSizeTextarea(React);
    function Page() {
      const [data, setData] = React.useState(initialData());
      const [preview, setPreview] = React.useState("");
      const [draftText, setDraftText] = React.useState("");
      function patch(next) {
        setData((prev) => ({ ...prev, ...next }));
      }
      const { busy, status, setStatus, run } = useAction(patch);
      const promptRef = useAutoSizeTextarea(data.prompt);
      React.useEffect(() => {
        api("/state").then((result) => {
          setData(result);
          if (result.draftReady) return api("/draft").then((draft) => setDraftText(draft.text || ""));
        }).catch((error) => setStatus("读取配置失败：" + error.message));
      }, []);
      function reloadDraft() {
        return api("/draft").then((result) => {
          setDraftText(result.text || "");
          patch({ draftReady: Boolean(result.ready) });
        }).catch((error) => setStatus("读取草稿失败：" + error.message));
      }
      function save() {
        return run("save", () => api("/config", { method: "POST", body: configBody(data) }), "配置已保存");
      }
      function pickRepo() {
        if (!pickDirectory) {
          setStatus("当前环境不支持目录选择，请在 DSH 桌面端使用");
          return;
        }
        return run("pick", () => pickDirectory(), "", "正在打开目录选择…").then((picked) => {
          if (!picked) {
            setStatus("已取消选择");
            return;
          }
          if (data.repositories.includes(picked)) {
            setStatus("这个目录已经在列表里了：" + picked);
            return;
          }
          patch({ repositories: data.repositories.concat([picked]) });
          setStatus("已添加：" + picked + "（记得点「保存配置」）");
        });
      }
      function previewReport() {
        return run(
          "preview",
          () => api("/preview", { method: "POST", body: {} }),
          "预览已生成（未发送），可以直接改",
          "正在收集提交并生成日报文案，约 20–60 秒…"
        ).then((result) => {
          if (result) setPreview(formatPreview(result));
        });
      }
      function sendPreview() {
        return run("preview-send", () => api("/draft/send", { method: "POST", body: { text: preview } }), "预览已发送");
      }
      function savePreviewAsDraft() {
        return run("preview-save", () => api("/draft", { method: "POST", body: { text: preview } }), "已存为待确认草稿");
      }
      const connected = Boolean(data.webhookSet || data.webhook);
      return h(
        "div",
        { className: "fdr-page" },
        h(
          "div",
          { className: "fdr-head" },
          h(
            "div",
            null,
            h("h2", { className: "fdr-title" }, "飞书日报机器人"),
            h("p", { className: "fdr-sub" }, "填一次 Webhook 和提示词，勾选仓库、选好时间；到点自动收集提交、组织日报并发送。")
          ),
          h("span", { className: "fdr-badge " + (connected ? "fdr-badge-on" : "fdr-badge-off") }, connected ? "Webhook 已配置" : "未配置 Webhook")
        ),
        h(
          "div",
          { className: "fdr-card" },
          h(
            Field,
            { label: "机器人 Webhook", hint: "机器人配在哪就发到哪，无需选群" },
            h("input", {
              className: "fdr-input",
              type: "password",
              placeholder: data.webhookMasked || "https://open.feishu.cn/open-apis/bot/v2/hook/…",
              value: data.webhook,
              onChange: (event) => patch({ webhook: event.target.value })
            })
          ),
          h(
            Field,
            { label: "日报提示词", hint: "决定日报怎么写" },
            h("textarea", {
              className: "fdr-textarea fdr-prompt",
              ref: promptRef,
              placeholder: "例如：按项目分组，4 段以内，写清做了什么、解决了什么问题、带来什么价值",
              value: data.prompt,
              onChange: (event) => patch({ prompt: event.target.value })
            })
          ),
          h("div", { className: "fdr-sep" }),
          h(RepositoryFields, {
            repositories: data.repositories,
            onPick: pickRepo,
            picking: busy === "pick",
            onToggle: (repo) => patch({ repositories: toggleItem(data.repositories, repo) })
          }),
          h("div", { className: "fdr-sep" }),
          h(ScheduleFields, { data, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
          h(
            "div",
            { className: "fdr-actions" },
            h(Button, { primary: true, disabled: busy === "save", onClick: save }, "保存配置"),
            h(Button, { disabled: busy === "test", onClick: () => run("test", () => api("/test", { method: "POST", body: {} }), "测试消息已发出") }, "测试 Webhook"),
            h(Button, { disabled: busy === "preview", onClick: previewReport }, "预览提交"),
            h(Button, { primary: true, disabled: busy === "now", onClick: () => run("now", () => api("/now", { method: "POST", body: {} }), "已在后台新会话中生成并发送") }, "立即生成并发送")
          ),
          data.draftReady || draftText ? h(DraftEditor, {
            text: draftText,
            busy,
            onChange: setDraftText,
            onReload: reloadDraft,
            onSend: () => run("draft-send", () => api("/draft/send", { method: "POST", body: { text: draftText } }), "草稿已发送")
          }) : null,
          status ? h("div", { className: "fdr-hint", style: { color: status.indexOf("失败") === 0 ? "#d92d20" : "var(--dsw-alias-state-success-primary,#17803d)" } }, status) : null,
          preview ? h(PreviewPanel, {
            text: preview,
            onChange: setPreview,
            onSend: sendPreview,
            onSave: savePreviewAsDraft,
            busy
          }) : null
        )
      );
    }
    return { Page };
  }

  // src/client/styles.js
  var CSS = [
    ".fdr-page{display:flex;flex-direction:column;gap:12px;max-width:720px;color:var(--dsw-alias-label-primary,#1a1a1a);}",
    ".fdr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}",
    ".fdr-title{font-size:18px;font-weight:600;line-height:1.3;margin:0;}",
    ".fdr-sub{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);margin:4px 0 0;}",
    ".fdr-badge{font-size:11px;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:nowrap;}",
    ".fdr-badge-on{color:#17803d;border-color:#9bd4b2;background:rgba(23,128,61,.08);}",
    ".fdr-badge-off{color:#b54708;border-color:#e4b97c;background:rgba(229,137,22,.08);}",
    ".fdr-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px;display:flex;flex-direction:column;gap:12px;}",
    ".fdr-label{font-size:12px;font-weight:600;margin-bottom:5px;display:flex;align-items:center;gap:8px;}",
    ".fdr-hint{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary);}",
    ".fdr-input,.fdr-textarea{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px;padding:7px 10px;outline:none;font-family:inherit;}",
    ".fdr-input{height:32px;}",
    ".fdr-textarea{min-height:64px;resize:vertical;line-height:1.55;}",
    ".fdr-prompt{resize:none;overflow:hidden;}",
    ".fdr-input:focus,.fdr-textarea:focus{border-color:var(--dsw-alias-brand-primary,#2f7cf6);}",
    ".fdr-sep{height:1px;background:var(--dsw-alias-border-l1);}",
    ".fdr-repos{display:flex;flex-wrap:wrap;gap:6px;}",
    ".fdr-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:5px 8px;font-size:11.5px;cursor:pointer;background:var(--dsw-alias-bg-base);white-space:nowrap;}",
    ".fdr-chip input{width:13px;height:13px;margin:0;accent-color:#2f7cf6;cursor:pointer;}",
    ".fdr-chip-on{border-color:#9dc3fa;background:rgba(47,124,246,.08);}",
    ".fdr-add{display:flex;gap:6px;margin-top:7px;}",
    ".fdr-add .fdr-input{flex:1;}",
    ".fdr-sched{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}",
    ".fdr-switch{position:relative;width:38px;height:21px;border-radius:999px;border:1px solid #b9bec7;background:#e3e6eb;cursor:pointer;flex:none;padding:0;}",
    '.fdr-switch[aria-checked="true"]{background:#2f7cf6;border-color:#2f7cf6;}',
    ".fdr-switch-thumb{position:absolute;top:3px;left:3px;width:13px;height:13px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s ease;}",
    '.fdr-switch[aria-checked="true"] .fdr-switch-thumb{transform:translateX(17px);}',
    ".fdr-select{height:32px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px;padding:0 8px;font-family:inherit;}",
    ".fdr-time{width:92px;}",
    ".fdr-next{font-size:11px;color:var(--dsw-alias-label-secondary);}",
    ".fdr-actions{display:flex;gap:7px;flex-wrap:wrap;}",
    ".fdr-btn{appearance:none;-webkit-appearance:none;height:30px;padding:0 12px;border-radius:7px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;border:1px solid transparent;white-space:nowrap;}",
    ".fdr-btn:disabled{opacity:.5;cursor:default;}",
    ".fdr-btn-primary{background:#2f7cf6;color:#fff;-webkit-text-fill-color:#fff;border-color:#2f7cf6;}",
    ".fdr-btn-ghost{background:var(--dsw-alias-bg-base);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);-webkit-text-fill-color:var(--dsw-alias-label-primary);}",
    ".fdr-status{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);min-height:17px;}",
    ".fdr-status-ok{color:#17803d;}",
    ".fdr-status-err{color:#d92d20;}",
    ".fdr-pre{font-size:10.5px;line-height:1.45;white-space:pre-wrap;word-break:break-all;max-height:120px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:8px;background:var(--dsw-alias-bg-base);margin:0;}",
    ".fdr-draft{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;}",
    ".fdr-draft-text{min-height:120px;}",
    ".fdr-preview{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px 12px;background:var(--dsw-alias-bg-base);margin:0;color:var(--dsw-alias-label-primary);font-family:inherit;}"
  ].join("\n");

  // src/client/index.js
  var PLUGIN_ID = "dsh-feishu-daily-report";
  var BUILD = "0.1.0";
  if (typeof globalThis !== "undefined") {
    globalThis.__FEISHU_DAILY_REPORT_INTERNALS__ = { createComponents, BUILD };
  }
  if (typeof window !== "undefined" && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === "function") {
    window.__ModuleLoader__.load({
      id: PLUGIN_ID,
      factory: function(require2) {
        return {
          inject: ["slots"],
          apply: function(ctx) {
            const pickDirectory = function() {
              const workspace = typeof ctx.get === "function" ? ctx.get("uiWorkspace") : void 0;
              if (!workspace || typeof workspace.pickDirectory !== "function") {
                return Promise.reject(new Error("当前环境不支持目录选择，请在 DSH 桌面端使用"));
              }
              return workspace.pickDirectory();
            };
            const components = createComponents(require2("react"), { pickDirectory });
            ctx.effect(() => {
              const style = document.createElement("style");
              style.setAttribute("data-plugin", PLUGIN_ID);
              style.textContent = CSS;
              document.head.appendChild(style);
              return () => {
                if (style.parentNode) style.parentNode.removeChild(style);
              };
            }, "feishu-daily-report: stylesheet");
            ctx.slots.inject("settings.section", () => ctx.slots.register({
              name: "settings.section",
              id: "feishu-daily-report",
              order: 19,
              label: () => "飞书日报"
            }, components.Page));
          }
        };
      }
    });
  }
})();
