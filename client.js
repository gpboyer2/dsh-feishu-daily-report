// dsh-feishu-daily-report — client half.
// 设置页里的一张紧凑卡片：Webhook / 提示词 / 仓库 / 定时，一屏搞定。
(function () {
  'use strict';

  var PLUGIN_ID = 'dsh-feishu-daily-report';
  var API = '/api/feishu-daily-report';
  var BUILD = '0.1.0';

  var DEFAULT_REPOS = [
    '/Users/peng/Desktop/Project/software-factory',
    '/Users/peng/Desktop/Project/software-factory-simba',
    '/Users/peng/Desktop/Project/software-factory_classification-management',
    '/Users/peng/Desktop/Project/software-factory_efficiency-UnitTestWeaver',
  ];

  var CSS = [
    '.fdr-page{display:flex;flex-direction:column;gap:12px;max-width:720px;color:var(--dsw-alias-label-primary,#1a1a1a);}',
    '.fdr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}',
    '.fdr-title{font-size:18px;font-weight:600;line-height:1.3;margin:0;}',
    '.fdr-sub{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);margin:4px 0 0;}',
    '.fdr-badge{font-size:11px;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
    '.fdr-badge-on{color:#17803d;border-color:#9bd4b2;background:rgba(23,128,61,.08);}',
    '.fdr-badge-off{color:#b54708;border-color:#e4b97c;background:rgba(229,137,22,.08);}',
    '.fdr-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px;display:flex;flex-direction:column;gap:12px;}',
    '.fdr-label{font-size:12px;font-weight:600;margin-bottom:5px;display:flex;align-items:center;gap:8px;}',
    '.fdr-hint{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary);}',
    '.fdr-input,.fdr-textarea{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px;padding:7px 10px;outline:none;font-family:inherit;}',
    '.fdr-input{height:32px;}',
    '.fdr-textarea{min-height:64px;resize:vertical;line-height:1.55;}',
    '.fdr-prompt{resize:none;overflow:hidden;}',
    '.fdr-input:focus,.fdr-textarea:focus{border-color:var(--dsw-alias-brand-primary,#2f7cf6);}',
    '.fdr-sep{height:1px;background:var(--dsw-alias-border-l1);}',
    '.fdr-repos{display:flex;flex-wrap:wrap;gap:6px;}',
    '.fdr-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:5px 8px;font-size:11.5px;cursor:pointer;background:var(--dsw-alias-bg-base);white-space:nowrap;}',
    '.fdr-chip input{width:13px;height:13px;margin:0;accent-color:#2f7cf6;cursor:pointer;}',
    '.fdr-chip-on{border-color:#9dc3fa;background:rgba(47,124,246,.08);}',
    '.fdr-add{display:flex;gap:6px;margin-top:7px;}',
    '.fdr-add .fdr-input{flex:1;}',
    '.fdr-sched{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}',
    '.fdr-switch{position:relative;width:38px;height:21px;border-radius:999px;border:1px solid #b9bec7;background:#e3e6eb;cursor:pointer;flex:none;padding:0;}',
    '.fdr-switch[aria-checked="true"]{background:#2f7cf6;border-color:#2f7cf6;}',
    '.fdr-switch-thumb{position:absolute;top:3px;left:3px;width:13px;height:13px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s ease;}',
    '.fdr-switch[aria-checked="true"] .fdr-switch-thumb{transform:translateX(17px);}',
    '.fdr-select{height:32px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px;padding:0 8px;font-family:inherit;}',
    '.fdr-time{width:92px;}',
    '.fdr-next{font-size:11px;color:var(--dsw-alias-label-secondary);}',
    '.fdr-actions{display:flex;gap:7px;flex-wrap:wrap;}',
    '.fdr-btn{appearance:none;-webkit-appearance:none;height:30px;padding:0 12px;border-radius:7px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;border:1px solid transparent;white-space:nowrap;}',
    '.fdr-btn:disabled{opacity:.5;cursor:default;}',
    '.fdr-btn-primary{background:#2f7cf6;color:#fff;-webkit-text-fill-color:#fff;border-color:#2f7cf6;}',
    '.fdr-btn-ghost{background:var(--dsw-alias-bg-base);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);-webkit-text-fill-color:var(--dsw-alias-label-primary);}',
    '.fdr-status{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);min-height:17px;}',
    '.fdr-status-ok{color:#17803d;}',
    '.fdr-status-err{color:#d92d20;}',
    '.fdr-pre{font-size:10.5px;line-height:1.45;white-space:pre-wrap;word-break:break-all;max-height:120px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:8px;background:var(--dsw-alias-bg-base);margin:0;}',
    '.fdr-draft{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;}',
    '.fdr-draft-text{min-height:120px;}',
    '.fdr-preview{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px 12px;background:var(--dsw-alias-bg-base);margin:0;color:var(--dsw-alias-label-primary);font-family:inherit;}',
  ].join('\n');

  async function api(path, options) {
    var opts = options || {};
    var init = { method: opts.method || 'GET', headers: {} };
    if (opts.body) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    var response = await fetch(API + path, init);
    var text = await response.text();
    var data = {};
    try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { raw: text.slice(0, 300) }; }
    if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
    return data;
  }

  function formatTime(ms) {
    if (!ms) return '未安排';
    var d = new Date(ms);
    return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function createComponents(React) {
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;

    function Field(props) {
      return h('div', null,
        h('div', { className: 'fdr-label' }, props.label, props.hint ? h('span', { className: 'fdr-hint' }, props.hint) : null),
        props.children
      );
    }

    function Page() {
      var state = useState({
        webhook: '', webhookMasked: '', prompt: '', repositories: [], authors: [],
        schedule: { enabled: false, mode: 'daily', deadline: '17:30', askAheadMinutes: 30 },
        nextRunAt: null, deadlineAt: null, draftReady: false, sentDate: null,
      });
      var data = state[0], setData = state[1];
      var busyState = useState(''); var busy = busyState[0], setBusy = busyState[1];
      var statusState = useState(''); var status = statusState[0], setStatus = statusState[1];
      var previewState = useState(''); var preview = previewState[0], setPreview = previewState[1];
      var newRepoState = useState(''); var newRepo = newRepoState[0], setNewRepo = newRepoState[1];
      var draftState = useState(''); var draftText = draftState[0], setDraftText = draftState[1];
      var promptRef = useRef ? useRef(null) : { current: null };

      useEffect(function () {
        api('/state').then(function (d) {
          setData(d);
          if (d.draftReady) return api('/draft').then(function (r) { setDraftText(r.text || ''); });
        }).catch(function (e) { setStatus('读取配置失败：' + e.message); });
      }, []);

      // 提示词框不滚动：内容有多少就撑多高，读配置和每次输入都重新量一次。
      useEffect(function () {
        var el = promptRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = el.scrollHeight + 'px';
      }, [data.prompt]);

      function reloadDraft() {
        api('/draft').then(function (r) {
          setDraftText(r.text || '');
          patch({ draftReady: Boolean(r.ready) });
        }).catch(function (e) { setStatus('读取草稿失败：' + e.message); });
      }

      function patch(next) {
        setData(function (prev) { return Object.assign({}, prev, next); });
      }

      async function run(key, fn, okText, busyText) {
        setBusy(key); setStatus(busyText || '');
        try {
          var result = await fn();
          setStatus(okText || '完成');
          if (result && result.webhookMasked) patch({ webhookMasked: result.webhookMasked });
          if (result && result.nextRunAt !== undefined) patch({ nextRunAt: result.nextRunAt });
          return result;
        } catch (e) {
          setStatus('失败：' + (e && e.message ? e.message : String(e)));
          return null;
        } finally {
          setBusy('');
        }
      }

      function save() {
        return run('save', function () {
          return api('/config', {
            method: 'POST',
            body: {
              webhook: data.webhook,
              prompt: data.prompt,
              repositories: data.repositories,
              authors: data.authors,
              schedule: data.schedule,
            },
          });
        }, '配置已保存');
      }

      function toggleRepo(repo) {
        var list = data.repositories.indexOf(repo) >= 0
          ? data.repositories.filter(function (r) { return r !== repo; })
          : data.repositories.concat([repo]);
        patch({ repositories: list });
      }

      function addRepo() {
        var value = newRepo.trim();
        if (!value || data.repositories.indexOf(value) >= 0) return;
        patch({ repositories: data.repositories.concat([value]) });
        setNewRepo('');
      }

      var allRepos = DEFAULT_REPOS.concat(data.repositories.filter(function (r) { return DEFAULT_REPOS.indexOf(r) < 0; }));
      var connected = Boolean(data.webhookSet || data.webhook);

      return h('div', { className: 'fdr-page' },
        h('div', { className: 'fdr-head' },
          h('div', null,
            h('h2', { className: 'fdr-title' }, '飞书日报机器人'),
            h('p', { className: 'fdr-sub' }, '填一次 Webhook 和提示词，勾选仓库、选好时间；到点自动收集提交、组织日报并发送。')
          ),
          h('span', { className: 'fdr-badge ' + (connected ? 'fdr-badge-on' : 'fdr-badge-off') },
            connected ? 'Webhook 已配置' : '未配置 Webhook')
        ),
        h('div', { className: 'fdr-card' },
          h(Field, { label: '机器人 Webhook', hint: '机器人配在哪就发到哪，无需选群' },
            h('input', {
              className: 'fdr-input', type: 'password', placeholder: data.webhookMasked || 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
              value: data.webhook, onChange: function (e) { patch({ webhook: e.target.value }); },
            })
          ),
          h(Field, { label: '日报提示词', hint: '决定日报怎么写' },
            h('textarea', {
              className: 'fdr-textarea fdr-prompt', ref: promptRef,
              placeholder: '例如：按项目分组，4 段以内，写清做了什么、解决了什么问题、带来什么价值',
              value: data.prompt, onChange: function (e) { patch({ prompt: e.target.value }); },
            })
          ),
          h('div', { className: 'fdr-sep' }),
          h('div', { className: 'fdr-label' }, '日报来源', h('span', { className: 'fdr-hint' }, '只统计你本人的提交')),
          h('div', { className: 'fdr-repos' }, allRepos.map(function (repo) {
            var on = data.repositories.indexOf(repo) >= 0;
            return h('label', { key: repo, className: 'fdr-chip ' + (on ? 'fdr-chip-on' : '') },
              h('input', { type: 'checkbox', checked: on, onChange: function () { toggleRepo(repo); } }),
              repo.split('/').pop()
            );
          })),
          h('div', { className: 'fdr-add' },
            h('input', {
              className: 'fdr-input', placeholder: '追加其它本地仓库绝对路径', value: newRepo,
              onChange: function (e) { setNewRepo(e.target.value); },
              onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); addRepo(); } },
            }),
            h('button', { type: 'button', className: 'fdr-btn fdr-btn-ghost', onClick: addRepo }, '添加')
          ),
          h('div', { className: 'fdr-sep' }),
          h('div', { className: 'fdr-sched' },
            h('button', {
              type: 'button', role: 'switch', className: 'fdr-switch',
              'aria-checked': data.schedule.enabled ? 'true' : 'false',
              onClick: function () {
                patch({ schedule: Object.assign({}, data.schedule, { enabled: !data.schedule.enabled }) });
              },
            }, h('span', { className: 'fdr-switch-thumb' })),
            h('span', { className: 'fdr-label', style: { margin: 0 } }, '定时发送'),
            h('select', {
              className: 'fdr-select', value: data.schedule.mode,
              onChange: function (e) { patch({ schedule: Object.assign({}, data.schedule, { mode: e.target.value }) }); },
            },
              h('option', { value: 'daily' }, '每天'),
              h('option', { value: 'once' }, '指定一次')
            ),
            h('input', {
              className: 'fdr-input fdr-time', type: 'time',
              value: data.schedule.deadline || data.schedule.time || '17:30',
              onChange: function (e) { patch({ schedule: Object.assign({}, data.schedule, { deadline: e.target.value }) }); },
            }),
            h('span', { className: 'fdr-hint' }, '前'),
            h('select', {
              className: 'fdr-select', value: String(data.schedule.askAheadMinutes || 30),
              onChange: function (e) { patch({ schedule: Object.assign({}, data.schedule, { askAheadMinutes: Number(e.target.value) }) }); },
            },
              h('option', { value: '15' }, '15 分钟'),
              h('option', { value: '30' }, '30 分钟'),
              h('option', { value: '60' }, '60 分钟'),
              h('option', { value: '120' }, '2 小时')
            ),
            h('span', { className: 'fdr-hint' }, '弹草稿给你改；不回复到点自动发'),
            h('span', { className: 'fdr-next' },
              '询问 ' + formatTime(data.nextRunAt) + ' · 兜底 ' + formatTime(data.deadlineAt) +
              (data.sentDate ? ' · 今日已发' : (data.draftReady ? ' · 草稿已就绪' : ''))
            )
          ),
          h('div', { className: 'fdr-actions' },
            h('button', { type: 'button', className: 'fdr-btn fdr-btn-primary', disabled: busy === 'save', onClick: save }, '保存配置'),
            h('button', {
              type: 'button', className: 'fdr-btn fdr-btn-ghost', disabled: busy === 'test',
              onClick: function () { run('test', function () { return api('/test', { method: 'POST', body: {} }); }, '测试消息已发出'); },
            }, '测试 Webhook'),
            h('button', {
              type: 'button', className: 'fdr-btn fdr-btn-ghost', disabled: busy === 'preview',
              onClick: function () {
                run('preview', function () { return api('/preview', { method: 'POST', body: {} }); },
                  '预览已生成（未发送）', '正在收集提交并生成日报文案，约 20–60 秒…').then(function (r) {
                  if (!r) return;
                  var repos = r.repositories || [];
                  var stats = repos.map(function (repo) {
                    return (repo.name || '?') + '：' + ((repo.commits || []).length) + ' 条' + (repo.error ? '（' + repo.error + '）' : '');
                  }).join('\n');
                  setPreview((r.text || '').trim() + (stats ? '\n\n——\n' + stats : ''));
                });
              },
            }, '预览提交'),
            h('button', {
              type: 'button', className: 'fdr-btn fdr-btn-primary', disabled: busy === 'now',
              onClick: function () { run('now', function () { return api('/now', { method: 'POST', body: {} }); }, '已在后台新会话中生成并发送'); },
            }, '立即生成并发送')
          ),
          (data.draftReady || draftText) ? h('div', { className: 'fdr-draft' },
            h('div', { className: 'fdr-label' }, '待确认草稿', h('span', { className: 'fdr-hint' }, '可直接改，改完点发送')),
            h('textarea', {
              className: 'fdr-textarea fdr-draft-text', value: draftText,
              onChange: function (e) { setDraftText(e.target.value); },
            }),
            h('div', { className: 'fdr-actions' },
              h('button', {
                type: 'button', className: 'fdr-btn fdr-btn-primary', disabled: busy === 'draft-send',
                onClick: function () {
                  run('draft-send', function () {
                    return api('/draft/send', { method: 'POST', body: { text: draftText } });
                  }, '草稿已发送');
                },
              }, '发送这份草稿'),
              h('button', { type: 'button', className: 'fdr-btn fdr-btn-ghost', onClick: reloadDraft }, '重新读取')
            )
          ) : null,
          status ? h('div', { className: 'fdr-hint', style: { color: status.indexOf('失败') === 0 ? '#d92d20' : 'var(--dsw-alias-state-success-primary,#17803d)' } }, status) : null,
          preview ? h('div', { className: 'fdr-draft' },
            h('div', { className: 'fdr-label' }, '日报预览',
              h('span', { className: 'fdr-hint' }, '这就是「立即生成并发送」会发出去的正文，现在还没有发送')),
            h('pre', { className: 'fdr-preview' }, preview)
          ) : null
        )
      );
    }

    return { Page: Page };
  }

  if (typeof globalThis !== 'undefined') {
    globalThis.__FEISHU_DAILY_REPORT_INTERNALS__ = { createComponents: createComponents, BUILD: BUILD };
  }

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: PLUGIN_ID,
      factory: function (require) {
        return {
          inject: ['slots'],
          apply: function (ctx) {
            var React = require('react');
            var components = createComponents(React);
            var app = ctx;

            app.effect(function () {
              var style = document.createElement('style');
              style.setAttribute('data-plugin', PLUGIN_ID);
              style.textContent = CSS;
              document.head.appendChild(style);
              return function () { if (style.parentNode) style.parentNode.removeChild(style); };
            }, 'feishu-daily-report: stylesheet');

            app.slots.inject('settings.section', function () {
              return app.slots.register({
                name: 'settings.section',
                id: 'feishu-daily-report',
                order: 19,
                label: function () { return '飞书日报'; },
              }, components.Page);
            });
          },
        };
      },
    });
  }
})();
