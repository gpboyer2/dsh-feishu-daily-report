(() => {
  // utils/array.js
  function toggleItem(items, item) {
    return items.includes(item) ? items.filter((value) => value !== item) : items.concat([item]);
  }
  function mergeUnique(items, extra) {
    return [.../* @__PURE__ */ new Set([...items, ...extra])];
  }
  function firstValid(values, check, fallback) {
    for (const value of values) {
      if (value === void 0 || value === null) continue;
      try {
        check(value);
        return value;
      } catch {
      }
    }
    return fallback;
  }

  // utils/json.js
  function isJsonObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function parseJsonObject(text, label = "响应") {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(`${label}不是合法的 JSON`);
    }
    if (!isJsonObject(value)) throw new Error(`${label}必须是 JSON 对象`);
    return value;
  }
  function parseJsonResponse(text, rawLimit = 300) {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { raw: text.slice(0, rawLimit) };
    }
  }

  // utils/http.js
  async function requestText(url, options = {}) {
    const { timeoutMs, ...requestOptions } = options;
    const init = { ...requestOptions, method: options.method || "GET", headers: new Headers(options.headers) };
    if (timeoutMs !== void 0) {
      const timeout = AbortSignal.timeout(timeoutMs);
      init.signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    }
    if (options.body !== void 0) {
      const body = JSON.stringify(options.body);
      if (body === void 0) throw new Error("请求体不能序列化为 JSON");
      if (!init.headers.has("content-type")) init.headers.set("content-type", "application/json");
      init.body = body;
    } else {
      delete init.body;
    }
    const response = await fetch(url, init);
    return { response, text: await response.text() };
  }
  async function fetchJson(url, options = {}) {
    const { response, text } = await requestText(url, options);
    if (!response.ok) {
      const data = parseJsonResponse(text);
      const message = isJsonObject(data) && typeof data.error === "string" && data.error.trim();
      throw new Error(message || "HTTP " + response.status);
    }
    return parseJsonObject(text);
  }
  function assertResponseField(valid, field) {
    if (!valid) throw new Error(`接口响应格式错误：${field}`);
  }

  // utils/time.js
  var DEFAULT_TIMEZONE = "Asia/Shanghai";
  function parseTime(hhmm) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw new Error("时间格式应为 HH:mm（00:00–23:59）");
    return { hour: Number(match[1]), minute: Number(match[2]) };
  }
  function validateTimezone(timeZone) {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  }
  function isBusinessDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = /* @__PURE__ */ new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  function formatTime(ms, timeZone) {
    if (ms == null) return "未安排";
    return new Date(ms).toLocaleString("zh-CN", {
      ...timeZone ? { timeZone } : {},
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  // src/schedule.js
  var SCHEDULE_MODES = ["daily", "once"];
  var DEFAULT_DEADLINE = "17:30";
  var isBoolean = (value) => {
    if (typeof value !== "boolean") throw new Error("需要布尔值");
  };
  function normalizeSchedule(raw) {
    const source = isJsonObject(raw) ? raw : {};
    return {
      enabled: firstValid([source.enabled], isBoolean, false),
      mode: firstValid([source.mode], (value) => {
        if (!SCHEDULE_MODES.includes(value)) throw new Error("未知模式");
      }, "daily"),
      deadline: firstValid([source.deadline, source.time], parseTime, DEFAULT_DEADLINE),
      timezone: firstValid([source.timezone], validateTimezone, DEFAULT_TIMEZONE)
    };
  }

  // utils/object.js
  function pickOwn(source, keys) {
    return Object.fromEntries(keys.filter((key) => Object.hasOwn(source, key)).map((key) => [key, source[key]]));
  }

  // src/client/model.js
  function initialData() {
    return {
      date: null,
      webhook: "",
      webhookSet: false,
      webhookMasked: "",
      prompt: "",
      repositories: [],
      authors: [],
      defaultRepositories: [],
      schedule: normalizeSchedule({}),
      savedTimezone: normalizeSchedule({}).timezone,
      nextRunAt: null,
      deadlineAt: null,
      draftReady: false,
      sentDate: null,
      sentToday: false
    };
  }
  var RUNTIME_FIELDS = ["date", "webhookSet", "webhookMasked", "nextRunAt", "deadlineAt", "draftReady", "sentDate", "sentToday", "lastRunAt", "lastResult", "defaultRepositories", "savedTimezone"];
  function runtimePatch(result) {
    return pickOwn(result, RUNTIME_FIELDS);
  }
  function validateRuntime(result) {
    for (const key of ["webhookSet", "draftReady", "sentToday"]) {
      if (Object.hasOwn(result, key)) assertResponseField(typeof result[key] === "boolean", key);
    }
    for (const key of ["nextRunAt", "deadlineAt", "lastRunAt"]) {
      if (Object.hasOwn(result, key)) assertResponseField(result[key] === null || typeof result[key] === "number" && Number.isFinite(result[key]), key);
    }
    for (const key of ["webhookMasked", "sentDate", "lastResult"]) {
      if (Object.hasOwn(result, key)) assertResponseField(typeof result[key] === "string" || key !== "webhookMasked" && result[key] === null, key);
    }
    if (Object.hasOwn(result, "webhook")) assertResponseField(typeof result.webhook === "string", "webhook");
    if (Object.hasOwn(result, "date")) assertResponseField(result.date === null || isBusinessDate(result.date), "date");
    if (Object.hasOwn(result, "defaultRepositories")) {
      assertResponseField(Array.isArray(result.defaultRepositories) && result.defaultRepositories.every((item) => typeof item === "string"), "defaultRepositories");
    }
    if (Object.hasOwn(result, "savedTimezone")) assertResponseField(typeof result.savedTimezone === "string", "savedTimezone");
    return result;
  }
  function stateData(result) {
    validateRuntime(result);
    for (const key of ["repositories", "authors"]) {
      assertResponseField(Array.isArray(result[key]) && result[key].every((item) => typeof item === "string"), key);
    }
    assertResponseField(typeof result.prompt === "string", "prompt");
    assertResponseField(typeof result.webhookMasked === "string" && typeof result.webhookSet === "boolean", "webhook");
    assertResponseField(typeof result.draftReady === "boolean", "draftReady");
    const schedule = result.schedule;
    assertResponseField(isJsonObject(schedule), "schedule");
    assertResponseField(typeof schedule.enabled === "boolean", "schedule.enabled");
    assertResponseField(SCHEDULE_MODES.includes(schedule.mode), "schedule.mode");
    for (const key of ["time", "deadline", "timezone"]) {
      if (Object.hasOwn(schedule, key)) assertResponseField(typeof schedule[key] === "string", `schedule.${key}`);
    }
    for (const key of ["time", "deadline"]) {
      if (Object.hasOwn(schedule, key)) {
        try {
          parseTime(schedule[key]);
        } catch {
          assertResponseField(false, `schedule.${key}`);
        }
      }
    }
    if (Object.hasOwn(schedule, "timezone")) {
      try {
        validateTimezone(schedule.timezone);
      } catch {
        assertResponseField(false, "schedule.timezone");
      }
    }
    const defaults = initialData();
    return {
      ...defaults,
      ...runtimePatch(result),
      prompt: result.prompt,
      webhook: result.webhook ?? "",
      repositories: result.repositories,
      authors: result.authors,
      schedule: normalizeSchedule(schedule)
    };
  }
  function configBody(data) {
    const { webhook, prompt, repositories, authors, schedule } = data;
    return { webhook, prompt, repositories, authors, schedule };
  }
  function formatPreview(result) {
    return (result.text || "").trim();
  }
  function hasReportText(text) {
    return typeof text === "string" && text.trim().length > 0;
  }

  // src/client/api.js
  var API = "/api/feishu-daily-report";
  async function api(path, options = {}) {
    const result = await fetchJson(API + path, { ...options, timeoutMs: path === "/preview" ? 18e4 : 3e4 }).catch((error) => {
      if (error?.name === "TimeoutError") throw new Error("请求超时，服务器可能已完成操作；请刷新页面确认，不要重复提交");
      throw error;
    });
    if (path === "/state") return stateData(result);
    assertResponseField(result.ok === true, `${path}.ok`);
    validateRuntime(result);
    const method = options.method || "GET";
    if (path === "/preview" || path === "/draft" && method === "GET") {
      assertResponseField(typeof result.text === "string", `${path}.text`);
      assertResponseField(isBusinessDate(result.date), `${path}.date`);
      if (path === "/draft") assertResponseField(typeof result.ready === "boolean", "draft.ready");
    }
    if (path === "/config") {
      assertResponseField(typeof result.webhookMasked === "string", "config.webhookMasked");
      assertResponseField(Object.hasOwn(result, "nextRunAt") && Object.hasOwn(result, "deadlineAt"), "config.schedule");
    }
    if (path === "/draft" && method === "POST") assertResponseField(Number.isInteger(result.chars) && result.chars >= 0, "draft.chars");
    if (path === "/now") assertResponseField(typeof result.sessionId === "string" && result.sessionId.length > 0, "now.sessionId");
    if (path === "/test") assertResponseField(isJsonObject(result.result) && result.result.code === 0, "test.result");
    if (path === "/draft/send") {
      assertResponseField(isJsonObject(result.result) && typeof result.result.ok === "boolean", "draft/send.result");
      if (!result.result.ok && result.result.reason !== "already-sent") {
        throw new Error(result.result.reason === "busy" ? "另一份日报正在发送，请稍后重读状态" : "日报未发送：" + (result.result.reason || "未知原因"));
      }
    }
    return result;
  }

  // utils/dom.js
  function resizeTextarea(element) {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = element.scrollHeight + "px";
  }

  // utils/error.js
  function errorMessage(error) {
    return String(error?.message || error);
  }

  // utils/react.js
  function createUseAutoSizeTextarea(React) {
    return function useAutoSizeTextarea(value) {
      const ref = React.useRef(null);
      React.useEffect(() => resizeTextarea(ref.current), [value]);
      return ref;
    };
  }
  function createUseDialog(React) {
    return function useDialog() {
      const [open, setOpen] = React.useState(false);
      return { open, show: () => setOpen(true), hide: () => setOpen(false) };
    };
  }
  function createUseDatedValue(React) {
    return function useDatedValue(currentDate) {
      const [entry, setEntry] = React.useState({ value: null, date: null });
      React.useEffect(() => {
        if (entry.date && currentDate && entry.date !== currentDate) setEntry({ value: null, date: null });
      }, [currentDate, entry.date]);
      function set(value, date) {
        setEntry({ value, date });
      }
      return { value: entry.value, date: entry.date, set };
    };
  }
  function createUseAutoRefresh(React) {
    return function useAutoRefresh(refresh, { enabled = true, intervalMs = 0, onError } = {}) {
      const errorRef = React.useRef(onError);
      React.useEffect(() => {
        errorRef.current = onError;
      }, [onError]);
      React.useEffect(() => {
        if (!enabled) return void 0;
        const controller = new AbortController();
        const update = () => refresh({ signal: controller.signal }).catch((failure) => {
          if (!controller.signal.aborted) errorRef.current?.(failure);
        });
        const timer = intervalMs ? setInterval(update, intervalMs) : null;
        if (typeof window !== "undefined") window.addEventListener("focus", update);
        return () => {
          if (timer) clearInterval(timer);
          controller.abort();
          if (typeof window !== "undefined") window.removeEventListener("focus", update);
        };
      }, [enabled, intervalMs, refresh]);
    };
  }
  function createUseAction(React) {
    return function useAction() {
      const [busy, setBusy] = React.useState("");
      const [status, setStatus] = React.useState("");
      const active = React.useRef(null);
      const mounted = React.useRef(false);
      React.useEffect(() => {
        mounted.current = true;
        return () => {
          mounted.current = false;
          active.current = null;
        };
      }, []);
      async function run(key, fn, okText, busyText, onSuccess) {
        if (!mounted.current || active.current) return null;
        const token = {};
        active.current = token;
        const current = () => mounted.current && active.current === token;
        setBusy(key);
        setStatus(busyText || "");
        try {
          const result = await fn();
          if (!current()) return null;
          const message = typeof okText === "function" ? okText(result) : okText || "完成";
          try {
            if (onSuccess) await onSuccess(result);
          } catch (error) {
            if (current()) setStatus(message + "；状态刷新失败：" + errorMessage(error) + "。请刷新页面确认，不要重复提交");
            return result;
          }
          if (current()) setStatus(message);
          return result;
        } catch (error) {
          if (current()) setStatus("失败：" + errorMessage(error));
          return null;
        } finally {
          if (current()) {
            active.current = null;
            setBusy("");
          }
        }
      }
      return { busy, status, setStatus, run };
    };
  }

  // src/client/state.js
  function createUseReportState(React) {
    const useAutoRefresh = createUseAutoRefresh(React);
    return function useReportState(busy) {
      const [data, setData] = React.useState(initialData);
      const [draftText, setDraftText] = React.useState("");
      const [draftDate, setDraftDateState] = React.useState(null);
      const [loaded, setLoaded] = React.useState(false);
      const [error, setError] = React.useState("");
      const [notice, setNotice] = React.useState("");
      const mounted = React.useRef(false);
      const initialized = React.useRef(false);
      const requestId = React.useRef(0);
      const configDirty = React.useRef(false);
      const draftDirty = React.useRef(false);
      const draftRevision = React.useRef(0);
      const draftDateRef = React.useRef(null);
      function setDraftDate(value) {
        draftDateRef.current = value;
        setDraftDateState(value);
      }
      const refresh = React.useCallback(async ({ draft = false, signal } = {}) => {
        const id = ++requestId.current;
        let revision = draftRevision.current;
        const current = () => mounted.current && requestId.current === id;
        const result = await api("/state", { signal }).catch((failure) => {
          if (!current() || signal?.aborted) return null;
          throw failure;
        });
        if (!result || !current()) return;
        const hydrate = !initialized.current || !configDirty.current;
        initialized.current = true;
        setData((prev) => hydrate ? result : { ...prev, ...runtimePatch(result) });
        setLoaded(true);
        setError("");
        const stale = draftDateRef.current !== null && result.date !== draftDateRef.current;
        if (stale) {
          if (draftDirty.current) setNotice(`日期已变为 ${result.date}，之前未发送的草稿编辑已作废`);
          draftDirty.current = false;
          ++draftRevision.current;
          revision = draftRevision.current;
          setDraftText("");
          setDraftDate(null);
        }
        if (draft || stale || result.draftReady && !draftDirty.current) {
          const content = await api("/draft", { signal }).catch((failure) => {
            if (!current() || signal?.aborted) return null;
            throw failure;
          });
          if (!content || !current() || revision !== draftRevision.current) return;
          setDraftText(content.text);
          draftDirty.current = false;
          setDraftDate(content.date);
          setData((prev) => ({ ...prev, draftReady: content.ready }));
        } else if (!draftDirty.current) {
          setDraftText("");
          setDraftDate(result.date ?? null);
        }
      }, []);
      React.useEffect(() => {
        mounted.current = true;
        const controller = new AbortController();
        refresh({ signal: controller.signal }).catch((failure) => {
          if (mounted.current && !controller.signal.aborted) setError("读取配置失败：" + errorMessage(failure));
        });
        return () => {
          mounted.current = false;
          ++requestId.current;
          controller.abort();
        };
      }, [refresh]);
      useAutoRefresh(refresh, {
        enabled: !busy,
        intervalMs: loaded ? 15e3 : 0,
        onError: (failure) => {
          if (mounted.current) setError("状态刷新失败：" + errorMessage(failure));
        }
      });
      function patch(next) {
        configDirty.current = true;
        setData((prev) => ({ ...prev, ...next }));
      }
      function editDraft(text) {
        draftDirty.current = true;
        ++draftRevision.current;
        setNotice("");
        setDraftText(text);
      }
      function applyRuntime(result) {
        if (!mounted.current) return;
        ++requestId.current;
        setData((prev) => ({ ...prev, ...runtimePatch(result) }));
      }
      function saved() {
        if (!mounted.current) return;
        configDirty.current = false;
      }
      return { data, patch, draftText, draftDate, editDraft, loaded, error, notice, refresh, applyRuntime, saved };
    };
  }

  // src/client/components.js
  var HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));
  var MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"));
  var MODE_LABELS = { daily: "每天", once: "指定一次" };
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
    function RepositoryFields({ repositories, candidates, onToggle, onPick, picking, disabled }) {
      return h(
        React.Fragment,
        null,
        h("div", { className: "fdr-label" }, "日报来源", h("span", { className: "fdr-hint" }, "只统计你本人的提交")),
        h("div", { className: "fdr-repos" }, mergeUnique(candidates, repositories).map((repo) => {
          const on = repositories.includes(repo);
          return h(
            "label",
            { key: repo, className: "fdr-chip " + (on ? "fdr-chip-on" : "") },
            h("input", { type: "checkbox", checked: on, disabled, onChange: () => onToggle(repo) }),
            repo.split("/").pop()
          );
        })),
        h(
          "div",
          { className: "fdr-add" },
          h(Button, { onClick: onPick, disabled: disabled || picking }, picking ? "正在选择目录…" : "选择目录…")
        )
      );
    }
    function ScheduleFields({ data, onChange, disabled }) {
      const schedule = data.schedule;
      const current = String(schedule.deadline || DEFAULT_DEADLINE);
      let clock;
      try {
        clock = parseTime(current);
      } catch {
        clock = parseTime(DEFAULT_DEADLINE);
      }
      const hour = String(clock.hour).padStart(2, "0");
      const minute = String(clock.minute).padStart(2, "0");
      const pick = (nextHour, nextMinute) => onChange({ deadline: `${nextHour}:${nextMinute}` });
      return h(
        "div",
        { className: "fdr-sched" },
        h("button", {
          type: "button",
          role: "switch",
          className: "fdr-switch",
          disabled,
          "aria-label": "定时发送",
          "aria-checked": schedule.enabled ? "true" : "false",
          onClick: () => onChange({ enabled: !schedule.enabled })
        }, h("span", { className: "fdr-switch-thumb" })),
        h("span", { className: "fdr-label", style: { margin: 0 } }, "定时发送"),
        h(
          "select",
          { className: "fdr-select", value: schedule.mode, disabled, "aria-label": "定时模式", onChange: (event) => onChange({ mode: event.target.value }) },
          SCHEDULE_MODES.map((value) => h("option", { key: value, value }, MODE_LABELS[value] || value))
        ),
        // 浏览器原生时间框按系统区域显示，12 小时制下 17:00 会看成凌晨 5 点；改用 24 小时制下拉。
        h("select", {
          className: "fdr-select fdr-time",
          "aria-label": "发送小时",
          value: hour,
          disabled,
          onChange: (event) => pick(event.target.value, minute)
        }, HOURS.map((value) => h("option", { key: value, value }, value))),
        h("span", { className: "fdr-hint" }, ":"),
        h("select", {
          className: "fdr-select fdr-time",
          "aria-label": "发送分钟",
          value: minute,
          disabled,
          onChange: (event) => pick(hour, event.target.value)
        }, MINUTES.map((value) => h("option", { key: value, value }, value))),
        h("span", { className: "fdr-hint" }, "到点自动发送"),
        h(
          "span",
          { className: "fdr-next" },
          "下次发送 " + formatTime(data.deadlineAt, data.savedTimezone) + (data.sentToday ? " · 今日已发" : data.draftReady ? " · 草稿已就绪" : "")
        )
      );
    }
    function ReportTextEditor({ label, hint, text, onChange, disabled, children }) {
      return h(
        "div",
        { className: "fdr-draft" },
        h("div", { className: "fdr-label" }, label, h("span", { className: "fdr-hint" }, hint)),
        h("textarea", { className: "fdr-textarea fdr-draft-text", "aria-label": label, value: text, disabled, onChange: (event) => onChange(event.target.value) }),
        h("div", { className: "fdr-actions" }, children)
      );
    }
    function DraftEditor({ text, onChange, onSend, onReload, disabled, sent, ready }) {
      return h(
        ReportTextEditor,
        { label: "待确认草稿", hint: "可直接改，改完点发送", text, onChange, disabled },
        h(Button, { primary: true, disabled: disabled || sent || !ready || !hasReportText(text), onClick: onSend }, "发送这份草稿"),
        h(Button, { disabled, onClick: onReload }, "重新读取")
      );
    }
    function PreviewPanel({ text, onChange, onSend, onSave, disabled, sent, ready }) {
      return h(
        ReportTextEditor,
        { label: "日报预览", hint: "不满意可以直接改，改完点发送；不改就是这份发出去", text, onChange, disabled },
        h(Button, { primary: true, disabled: disabled || sent || !ready || !hasReportText(text), onClick: onSend }, "发送这份预览"),
        h(Button, { disabled: disabled || !ready || !hasReportText(text), onClick: onSave }, "存为待确认草稿")
      );
    }
    function Dialog({ label, title, text, onCancel, children }) {
      return h(
        "div",
        { className: "fdr-modal-backdrop", role: "presentation", onClick: onCancel },
        h(
          "div",
          {
            className: "fdr-modal",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": label,
            onClick: (event) => event.stopPropagation()
          },
          h("div", { className: "fdr-modal-title" }, title),
          text ? h("p", { className: "fdr-modal-text" }, text) : null,
          h("div", { className: "fdr-actions" }, children)
        )
      );
    }
    function DraftChoiceDialog({ onViewDraft, onRegenerate, onCancel }) {
      return h(
        Dialog,
        {
          label: "今天已有草稿",
          title: "今天已经有草稿了",
          text: "要看当天草稿，还是重新收集提交生成一份新的？",
          onCancel
        },
        h(Button, { primary: true, onClick: onViewDraft }, "看草稿"),
        h(Button, { onClick: onRegenerate }, "重新生成新的"),
        h(Button, { onClick: onCancel }, "取消")
      );
    }
    return { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel, DraftChoiceDialog };
  }

  // src/client/page.js
  function createComponents(React, options = {}) {
    const h = React.createElement;
    const pickDirectory = typeof options.pickDirectory === "function" ? options.pickDirectory : null;
    const { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel, DraftChoiceDialog } = createFields(React);
    const useAction = createUseAction(React);
    const useAutoSizeTextarea = createUseAutoSizeTextarea(React);
    const useDatedValue = createUseDatedValue(React);
    const useDialog = createUseDialog(React);
    const useReportState = createUseReportState(React);
    function Page() {
      const { busy, status, setStatus, run } = useAction();
      const { data, patch, draftText, draftDate, editDraft, loaded, error, notice, refresh, applyRuntime, saved } = useReportState(busy);
      const preview = useDatedValue(data.date);
      const draftChoice = useDialog();
      const delivered = useDatedValue(data.date);
      const promptRef = useAutoSizeTextarea(data.prompt);
      const blocked = Boolean(busy) || !loaded;
      const sent = Boolean(data.sentToday) || Boolean(delivered.value) && delivered.date === data.date;
      function mutate(key, path, body, message, { draft = false, config = false } = {}) {
        return run(key, async () => {
          try {
            return await api(path, { method: "POST", body });
          } catch (error2) {
            await refresh().catch(() => {
            });
            throw error2;
          }
        }, message, "正在处理…", async (result) => {
          applyRuntime(result);
          if (result?.result?.delivered && data.date) delivered.set(true, data.date);
          if (config) saved();
          await refresh({ draft });
        });
      }
      function reloadDraft() {
        return run("draft-load", () => refresh({ draft: true }), "草稿已重新读取", "正在读取草稿…");
      }
      function save() {
        return mutate("save", "/config", configBody(data), "配置已保存", { config: true });
      }
      function pickRepo() {
        if (!pickDirectory) {
          setStatus("当前环境不支持目录选择，请在 DSH 桌面端使用");
          return null;
        }
        return run(
          "pick",
          pickDirectory,
          (picked) => !picked ? "已取消选择" : data.repositories.includes(picked) ? "这个目录已经在列表里了：" + picked : "",
          "正在打开目录选择…"
        ).then((picked) => {
          if (!picked || data.repositories.includes(picked)) return null;
          const next = data.repositories.concat([picked]);
          patch({ repositories: next });
          return mutate("save", "/config", configBody({ ...data, repositories: next }), "已添加并保存：" + picked, { config: true });
        });
      }
      function showPreview(result) {
        preview.set(formatPreview(result), result.date ?? null);
      }
      function generatePreview() {
        return run(
          "preview",
          () => api("/preview", { method: "POST", body: {} }),
          "预览已生成（未发送），可以直接改",
          "正在收集提交并生成日报文案，约 20–60 秒…",
          showPreview
        );
      }
      function loadDraftPreview() {
        return run("preview-draft", async () => {
          if (hasReportText(draftText)) return { text: draftText, date: draftDate };
          const draft = await api("/draft");
          if (!draft.ready) throw new Error("今天还没有草稿");
          return { text: draft.text, date: draft.date };
        }, "已显示当天草稿（未发送），可以直接改", "正在读取当天草稿…", showPreview);
      }
      function previewContent() {
        if (data.draftReady) {
          draftChoice.show();
          return null;
        }
        return generatePreview();
      }
      const sendMessage = (label) => (result) => {
        const outcome = result.result || {};
        if (outcome.reason === "already-sent") return "今日日报已经发送，无需重复发送";
        if (outcome.delivered) return "今日日报已发送，不会重复投递";
        return label;
      };
      function sendPreview() {
        return mutate("preview-send", "/draft/send", { text: preview.value, date: preview.date }, sendMessage("预览已发送"));
      }
      function savePreviewAsDraft() {
        return mutate("preview-save", "/draft", { text: preview.value, date: preview.date }, "已存为待确认草稿", { draft: true });
      }
      const connected = data.webhookSet;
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
              type: "text",
              placeholder: data.webhookMasked || "https://open.feishu.cn/open-apis/bot/v2/hook/…",
              value: data.webhook,
              disabled: blocked,
              "aria-label": "机器人 Webhook",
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
              disabled: blocked,
              "aria-label": "日报提示词",
              onChange: (event) => patch({ prompt: event.target.value })
            })
          ),
          h("div", { className: "fdr-sep" }),
          h(RepositoryFields, {
            repositories: data.repositories,
            candidates: data.defaultRepositories,
            onPick: pickRepo,
            picking: busy === "pick",
            disabled: blocked,
            onToggle: (repo) => patch({ repositories: toggleItem(data.repositories, repo) })
          }),
          h("div", { className: "fdr-sep" }),
          h(ScheduleFields, { data, disabled: blocked, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
          h(
            "div",
            { className: "fdr-actions" },
            h(Button, { primary: true, disabled: blocked, onClick: save }, "保存配置"),
            h(Button, { disabled: blocked || !connected, onClick: () => run("test", () => api("/test", { method: "POST", body: {} }), "测试消息已发出") }, "测试 Webhook"),
            h(Button, { disabled: blocked, onClick: previewContent }, "预览发送内容"),
            h(Button, { primary: true, disabled: blocked || !connected || sent || !preview.date || !hasReportText(preview.value), onClick: sendPreview }, "立即发送")
          ),
          data.draftReady || draftText ? h(DraftEditor, {
            text: draftText,
            disabled: blocked,
            sent,
            ready: Boolean(draftDate),
            onChange: editDraft,
            onReload: reloadDraft,
            onSend: () => mutate("draft-send", "/draft/send", { text: draftText, date: draftDate }, sendMessage("草稿已发送"))
          }) : null,
          error || status || notice || !loaded ? h("div", {
            className: "fdr-hint",
            role: "status",
            style: { color: error || /失败|作废/.test(status + notice) ? "#d92d20" : "var(--dsw-alias-state-success-primary,#17803d)" }
          }, error || [status, notice].filter(Boolean).join("；") || "正在读取配置…") : null,
          preview.value !== null ? h(PreviewPanel, {
            text: preview.value,
            onChange: (text) => preview.set(text, preview.date),
            onSend: sendPreview,
            onSave: savePreviewAsDraft,
            disabled: blocked,
            sent,
            ready: Boolean(preview.date)
          }) : null,
          draftChoice.open ? h(DraftChoiceDialog, {
            onViewDraft: () => {
              draftChoice.hide();
              loadDraftPreview();
            },
            onRegenerate: () => {
              draftChoice.hide();
              generatePreview();
            },
            onCancel: draftChoice.hide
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
    ".fdr-time{width:62px;}",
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
    ".fdr-preview{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px 12px;background:var(--dsw-alias-bg-base);margin:0;color:var(--dsw-alias-label-primary);font-family:inherit;}",
    ".fdr-modal-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);}",
    ".fdr-modal{width:min(420px,calc(100vw - 32px));border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1,#fff);padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 12px 32px rgba(0,0,0,.18);}",
    ".fdr-modal-title{font-size:14px;font-weight:600;}",
    ".fdr-modal-text{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:0;}"
  ].join("\n");

  // src/client/index.js
  var PLUGIN_ID = "dsh-feishu-daily-report";
  var BUILD = true ? "0.1.0" : "dev";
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
              const desktop = globalThis.__DSH_DIRECTORY_PICKER__;
              if (desktop && typeof desktop.pick === "function") return desktop.pick();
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
