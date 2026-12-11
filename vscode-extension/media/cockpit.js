// URDT-PD v0.4.0 — Sidebar Webview client (no frameworks, no inline handlers; strict CSP friendly)
(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};

  /** UI-local state (survives webview hide/show via vscode.setState). */
  const ui = {
    tab: saved.tab || "chat",
    draft: saved.draft || "",
    welcomeStep: 0, // 0 = closed, 1 = team intro, 2 = model connector
    welcomeDismissed: false,
    connector: { provider: null, model: "", key: "", ollamaBaseUrl: "", models: [], detectMsg: "", test: null },
  };
  let S = null; // latest extension state
  let liveStatus = "";

  function persistUi() {
    vscode.setState({ tab: ui.tab, draft: ui.draft });
  }

  // ---------------------------------------------------------------------------
  // Escaping & safe Markdown renderer (all text is HTML-escaped BEFORE formatting)
  // ---------------------------------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function inline(raw) {
    // Protect inline code first so formatting never touches its contents.
    const codes = [];
    let s = String(raw).replace(/`([^`\n]+)`/g, function (_m, c) {
      codes.push(c);
      return "\u0000" + (codes.length - 1) + "\u0000";
    });
    s = esc(s);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    s = s.replace(/\u0000(\d+)\u0000/g, function (_m, i) {
      return "<code>" + esc(codes[Number(i)]) + "</code>";
    });
    return s;
  }

  function splitRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (c) { return c.trim(); });
  }

  function renderMarkdown(src) {
    const lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      // fenced code
      const fence = line.match(/^\s*```\s*([\w.+-]*)\s*$/);
      if (fence) {
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push('<pre><code class="lang-' + esc(fence[1] || "text") + '">' + esc(buf.join("\n")) + "</code></pre>");
        continue;
      }
      // table
      if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        let t = "<table><thead><tr>" + head.map(function (h) { return "<th>" + inline(h) + "</th>"; }).join("") + "</tr></thead><tbody>";
        rows.forEach(function (r) {
          t += "<tr>" + r.map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>";
        });
        out.push(t + "</tbody></table>");
        continue;
      }
      // blockquote
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        out.push("<blockquote>" + renderMarkdown(buf.join("\n")) + "</blockquote>");
        continue;
      }
      // lists
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
          i++;
        }
        const tag = ordered ? "ol" : "ul";
        out.push("<" + tag + ">" + items.map(function (it) { return "<li>" + inline(it) + "</li>"; }).join("") + "</" + tag + ">");
        continue;
      }
      // headings / hr
      const h = line.match(/^\s*(#{1,4})\s+(.*)$/);
      if (h) {
        const lvl = h[1].length;
        out.push("<h" + lvl + ">" + inline(h[2]) + "</h" + lvl + ">");
        i++;
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
        out.push("<hr/>");
        i++;
        continue;
      }
      if (!line.trim()) {
        i++;
        continue;
      }
      // paragraph
      const buf = [];
      while (
        i < lines.length && lines[i].trim() &&
        !/^\s*(```|>|#{1,4}\s|([-*+]|\d+[.)])\s+|\|.*\|\s*$)/.test(lines[i])
      ) {
        buf.push(inline(lines[i]));
        i++;
      }
      if (buf.length === 0) {
        out.push("<p>" + inline(line) + "</p>");
        i++;
      } else {
        out.push("<p>" + buf.join("<br/>") + "</p>");
      }
    }
    return out.join("");
  }

  // ---------------------------------------------------------------------------
  // Model connector (shared by Welcome Step 2 and the ⚙️ AI Model tab)
  // ---------------------------------------------------------------------------
  function connProvider() {
    return ui.connector.provider || (S && S.connection.provider) || "vscode-lm";
  }

  function syncConnectorFromState(force) {
    if (!S) return;
    if (force || !ui.connector.provider) {
      ui.connector.provider = S.connection.provider;
      ui.connector.model = S.connection.model || "";
      ui.connector.ollamaBaseUrl = S.connection.ollamaBaseUrl;
    }
  }

  function connectorHtml(context) {
    const pid = connProvider();
    const P = S.providers;
    const meta = P[pid];
    const st = S.statuses[pid] || {};
    const btns = Object.keys(P).map(function (id) {
      const m = P[id];
      const s = S.statuses[id] || {};
      let state = m.authKind === "apikey" ? (s.hasKey ? "🔑 key saved" : "needs API key") : m.authKind === "local" ? "offline · local" : "no key needed";
      if (S.connection.provider === id) state = "✅ active · " + state;
      return '<button type="button" class="provider-btn ' + (id === pid ? "selected" : "") + '" data-action="pickProvider" data-provider="' + esc(id) + '">' +
        '<div class="pname">' + esc(m.icon + " " + m.shortLabel) + '</div><div class="pstate">' + esc(state) + "</div></button>";
    }).join("");

    const modelOpts = (ui.connector.models.length ? ui.connector.models : meta.modelSuggestions)
      .map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join("");

    let keyBlock = "";
    if (meta.authKind === "apikey") {
      keyBlock =
        '<label class="field-label" for="cKey">API Key <span class="small">(stored encrypted in VS Code SecretStorage)</span></label>' +
        '<div class="row"><input id="cKey" class="input grow" type="password" autocomplete="off" value="' + esc(ui.connector.key) + '" placeholder="' +
        esc(st.hasKey ? "Saved: " + st.maskedKey + " — paste to replace" : meta.keyPlaceholder) + '" />' +
        (st.hasKey ? '<button type="button" class="btn-ghost" data-action="clearKey" title="Remove saved key">✕</button>' : "") +
        '</div><button type="button" class="link" data-action="openUrl" data-url="' + esc(meta.keyUrl) + '">Get a ' + esc(meta.shortLabel) + " key →</button>";
    }
    let ollamaBlock = "";
    if (pid === "ollama") {
      ollamaBlock =
        '<label class="field-label" for="cOllama">Ollama Base URL</label>' +
        '<input id="cOllama" class="input" type="text" value="' + esc(ui.connector.ollamaBaseUrl || S.connection.ollamaBaseUrl) + '" />';
    }
    const detectLabel = pid === "ollama" ? "Detect Models" : pid === "vscode-lm" ? "Detect VS Code Models" : "Show Suggestions";
    const test = ui.connector.test;
    const testHtml = test
      ? '<div class="test-result ' + (test.pending ? "" : test.ok ? "ok" : "err") + '">' + esc((test.pending ? "⏳ " : test.ok ? "✅ " : "⚠️ ") + test.message) + "</div>"
      : "";

    return '<div class="provider-grid">' + btns + "</div>" +
      '<p class="muted">' + esc(meta.blurb) + "</p>" +
      '<div class="form-grid">' + ollamaBlock +
      '<label class="field-label" for="cModel">Model</label>' +
      '<div class="row"><input id="cModel" class="input grow" list="cModelList" type="text" value="' + esc(ui.connector.model) +
      '" placeholder="' + esc(meta.defaultModel || (pid === "vscode-lm" ? "auto (first available)" : "pick after Detect")) + '" />' +
      '<datalist id="cModelList">' + modelOpts + "</datalist>" +
      '<button type="button" class="btn-secondary" data-action="detectModels">' + esc(detectLabel) + "</button></div>" +
      (ui.connector.detectMsg ? '<div class="small muted">' + esc(ui.connector.detectMsg) + "</div>" : "") +
      keyBlock + "</div>" +
      '<div class="row"><button type="button" class="btn-primary grow" data-action="saveAndTest" data-context="' + esc(context) + '">💾 Save & Test Connection</button></div>' +
      testHtml;
  }

  function readConnectorInputs() {
    const m = document.getElementById("cModel");
    const k = document.getElementById("cKey");
    const o = document.getElementById("cOllama");
    if (m) ui.connector.model = m.value.trim();
    if (k) ui.connector.key = k.value;
    if (o) ui.connector.ollamaBaseUrl = o.value.trim();
  }

  // ---------------------------------------------------------------------------
  // Welcome modal (2 steps)
  // ---------------------------------------------------------------------------
  function welcomeHtml() {
    if (!ui.welcomeStep) return "";
    const steps = '<div class="steps"><span class="on"></span><span class="' + (ui.welcomeStep === 2 ? "on" : "") + '"></span></div>';
    if (ui.welcomeStep === 1) {
      const roster = S.engineers.map(function (e) {
        return '<div class="roster-row"><div class="ricon">' + esc(e.icon) + '</div><div><div class="rname">' + esc(e.name) +
          ' <span class="small muted">· ' + esc(e.persona) + '</span></div><div class="rrole">' + esc(e.role) + "</div></div>" +
          '<div class="rphase">Dept ' + esc(e.deptNumber) + "<br/>" + esc(e.phase) + "</div></div>";
      }).join("");
      return '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-label="Welcome to URDT-PD">' + steps +
        '<div class="kicker">Step 1 of 2 · Meet your team</div>' +
        "<h2>United Research Design Team · Product Development</h2>" +
        '<p class="muted">Eight veteran engineers take your idea from concept to shipped hardware (P1 → P6). Pick who leads in the chat — they verify numbers backstage with 15 deterministic MCP tools and only discuss your engineering work.</p>' +
        '<div class="roster">' + roster + "</div>" +
        '<p class="small muted">Roleplay tip: talk to them like real colleagues — "ALAN, can a 6S LiPo feed my Jetson?" 🔒 LEO &amp; ALAN stay locked from fabrication/wiring files until NASH signs Gate 2.</p>' +
        '<div class="modal-actions"><button type="button" class="btn-ghost" data-action="skipWelcome">Skip for now</button>' +
        '<button type="button" class="btn-primary" data-action="welcomeNext">Connect AI Model to Start →</button></div></div></div>';
    }
    return '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-label="Connect AI model">' + steps +
      '<div class="kicker">Step 2 of 2 · Connect an AI model</div><h2>Who powers the team?</h2>' +
      '<p class="muted">Choose any provider — you can switch later in ⚙️ AI Model.</p>' +
      connectorHtml("welcome") +
      '<div class="modal-actions"><button type="button" class="btn-ghost" data-action="welcomeBack">← Back</button>' +
      '<button type="button" class="btn-primary" data-action="finishWelcome">Start Chatting 💬</button></div></div></div>';
  }

  // ---------------------------------------------------------------------------
  // 💬 Team Chat pane
  // ---------------------------------------------------------------------------
  function activeEngineer() {
    const name = (S.snap.state.active_engineer || "ROBIN").toUpperCase();
    return S.engineers.find(function (e) { return e.name.toUpperCase() === name; }) || S.engineers[0];
  }

  function editCardHtml(ed) {
    const statusBadge = {
      pending: '<span class="badge badge-neutral">Awaiting review</span>',
      blocked: '<span class="badge badge-danger">⛔ Blocked</span>',
      applied: '<span class="badge badge-ok">✓ Applied</span>',
      failed: '<span class="badge badge-danger">Write failed</span>',
    }[ed.status] || "";
    const meta = ed.status === "blocked" || ed.status === "failed"
      ? esc(ed.reason || "")
      : (ed.isNewFile ? "New file" : "Modifies existing file") + " · proposed by " + esc(ed.engineer) + (ed.verifyNote ? " · " + esc(ed.verifyNote) : "");
    const actions = ed.status === "blocked"
      ? ""
      : '<div class="edit-actions"><button type="button" class="btn-secondary" data-action="previewEdit" data-id="' + esc(ed.id) + '">🔍 Preview Diff</button>' +
        (ed.status === "pending" ? '<button type="button" class="btn-primary" data-action="applyEdit" data-id="' + esc(ed.id) + '">✅ Apply to Workspace</button>' : "") + "</div>";
    return '<div class="edit-card ' + esc(ed.status) + '"><div class="row"><div class="edit-path grow">📄 ' + esc(ed.relPath) + "</div>" + statusBadge + "</div>" +
      '<div class="edit-meta">' + meta + "</div>" + actions + "</div>";
  }

  function messageHtml(t) {
    if (t.role === "user") {
      const att = t.attachments && t.attachments.length ? '<div class="att-line">📎 ' + t.attachments.map(esc).join(" · ") + "</div>" : "";
      return '<div class="msg user"><div class="msg-head"><strong>You</strong></div><div class="bubble">' + esc(t.content) + "</div>" + att + "</div>";
    }
    const who = esc((t.engineerIcon || "🧭") + " " + (t.engineerName || "ROBIN"));
    const edits = (t.edits || []).map(editCardHtml).join("");
    return '<div class="msg ' + (t.role === "alert" ? "alert" : "assistant") + '"><div class="msg-head"><strong>' + who + "</strong>" +
      (t.role === "alert" ? '<span class="badge badge-danger">Alert</span>' : "") + '</div><div class="bubble md">' + renderMarkdown(t.content) + edits + "</div></div>";
  }

  function chatTopHtml(eng) {
    const options = S.engineers.map(function (e) {
      return '<option value="' + esc(e.name) + '"' + (e.name === eng.name ? " selected" : "") + ">" +
        esc(e.icon + " " + e.name + " — " + e.shortRole + " (Dept " + e.deptNumber + ", " + e.phase + ")") + "</option>";
    }).join("");
    const locked = (eng.name === "LEO" || eng.name === "ALAN") && !S.gate2Passed;
    const lock = locked
      ? '<div class="lock-banner">🔒 <strong>Gate 2 Lock</strong> — ' + esc(eng.name) + " can advise, but fabrication &amp; wiring file writes stay blocked until 🏗️ NASH signs Gate 2.</div>"
      : "";
    const P = S.providers[S.connection.provider];
    const modelLabel = P.icon + " " + P.shortLabel + (S.connection.model ? " · " + S.connection.model : "");
    return '<div class="chat-top"><div class="row"><label class="small muted" for="engSel">Lead</label>' +
      '<select id="engSel" class="input grow" ' + (S.busy ? "disabled" : "") + ">" + options + "</select>" +
      '<button type="button" class="btn-ghost" data-action="resetChat" title="New chat session">＋</button></div>' + lock +
      '<div class="model-chip"><span>' + esc(modelLabel) + (S.firewall ? " · 🛡️ scope firewall on" : "") +
      '</span><button type="button" class="link" data-action="tab" data-tab="model">change</button></div></div>';
  }

  function chatHtml() {
    const eng = activeEngineer();
    let thread;
    if (!S.history.length) {
      const starters = [
        eng.name + ", here's my idea — help me scope it into requirements.",
        "Check if my BOM fits a $1200 cap with 25% contingency.",
        "Size a heatsink for a 15 W board in a 40 °C enclosure.",
      ];
      thread = '<div class="empty-thread">' + esc(eng.icon + " " + eng.name) + " (" + esc(eng.persona) + ") is ready. Try:" +
        starters.map(function (s) { return '<button type="button" class="starter" data-action="starter" data-text="' + esc(s) + '">' + esc(s) + "</button>"; }).join("") +
        "</div>";
    } else {
      thread = S.history.map(messageHtml).join("");
    }

    const statusText = liveStatus || S.status || eng.icon + " " + eng.name + " is checking numbers backstage with the team...";
    const status = S.busy
      ? '<div class="status-bar"><span class="grow">' + esc(statusText) + '</span><button type="button" class="btn-ghost" data-action="stop">Stop</button></div>'
      : "";
    const chips = S.attachments.length
      ? '<div class="chips">' + S.attachments.map(function (a) {
          const ic = a.kind === "folder" ? "📁" : a.kind === "active" ? "📝" : "📄";
          return '<span class="chip" title="' + esc(a.detail) + '"><span>' + ic + " " + esc(a.label) +
            '</span><button type="button" data-action="removeAttachment" data-id="' + esc(a.id) + '" aria-label="Remove attachment">✕</button></span>';
        }).join("") + "</div>"
      : "";
    const composer = '<div class="composer"><div class="attach-bar">' +
      '<button type="button" class="btn-secondary" data-action="attach" data-kind="file" title="Attach one or more files">+ File</button>' +
      '<button type="button" class="btn-secondary" data-action="attach" data-kind="folder" title="Attach up to 25 text/code files from a folder">+ Folder</button>' +
      '<button type="button" class="btn-secondary" data-action="attach" data-kind="active" title="Attach the active editor file or selection">+ Active</button></div>' +
      chips + '<textarea id="chatInput" placeholder="Message ' + esc(eng.name) + '… (Enter to send, Shift+Enter for a new line)" ' + (S.busy ? "disabled" : "") + ">" + esc(ui.draft) + "</textarea>" +
      '<div class="row"><span class="small muted">Numbers verified backstage · you review every file change</span>' +
      '<button type="button" class="btn-primary" data-action="send" ' + (S.busy ? "disabled" : "") + ">Send ➤</button></div></div>";

    return chatTopHtml(eng) + '<div class="thread" id="thread">' + thread + "</div>" + status + composer;
  }

  // ---------------------------------------------------------------------------
  // 🧭 Cockpit pane (all v0.3.0 features retained)
  // ---------------------------------------------------------------------------
  function meterHtml(label, alloc, cap, unit, money) {
    const a = Number(alloc || 0);
    const c = Number(cap || 0);
    const pct = c > 0 ? Math.round((a / c) * 100) : 0;
    const txt = c > 0 ? (money ? "$" + a.toFixed(0) + " / $" + c.toFixed(0) : a.toFixed(2) + " / " + c.toFixed(2) + " " + unit) : "Unset";
    return '<div class="meter-row"><div class="meter-head"><span>' + esc(label) + "</span><span>" + esc(txt) + "</span></div>" +
      '<div class="meter-track"><div class="meter-fill' + (pct > 100 ? " over" : "") + '" data-pct="' + Math.min(100, pct) + '"></div></div></div>';
  }

  function intakeFieldsHtml(prefix, st) {
    const init = prefix === "init";
    const packOpts = S.domainPacks.map(function (d) {
      return '<option value="' + esc(d.id) + '"' + (d.id === st.domain_pack ? " selected" : "") + ">" + esc(d.label) + "</option>";
    }).join("");
    const budget = init || st.budgets.cost_cap_usd == null ? "" : st.budgets.cost_cap_usd;
    const mass = init || st.budgets.mass_max_kg == null ? "" : st.budgets.mass_max_kg;
    return '<div class="form-grid"><div><label class="field-label" for="' + prefix + 'Name">Project Name</label>' +
      '<input id="' + prefix + 'Name" class="input" type="text" value="' + esc(init ? "my-hardware-product" : st.project_name) + '" /></div>' +
      '<div><label class="field-label" for="' + prefix + 'Pack">Domain Pack</label><select id="' + prefix + 'Pack" class="input">' + packOpts + "</select></div>" +
      '<div class="two-col"><div><label class="field-label" for="' + prefix + 'Budget">Budget Cap ($)</label><input id="' + prefix +
      'Budget" class="input" type="number" min="0" step="10" placeholder="1200" value="' + esc(budget) + '" /></div>' +
      '<div><label class="field-label" for="' + prefix + 'Mass">Mass Cap (kg)</label><input id="' + prefix +
      'Mass" class="input" type="number" min="0" step="0.1" placeholder="2.8" value="' + esc(mass) + '" /></div></div></div>';
  }

  function listsHtml(snap) {
    const tickets = snap.openTickets.length
      ? snap.openTickets.map(function (t) {
          const danger = t.iter >= 3 || t.status === "ESCALATED";
          return '<button type="button" class="list-item" data-action="openFile" data-target="comms"><div class="list-head"><span class="mono-id">' + esc(t.id) +
            '</span><span class="badge ' + (danger ? "badge-danger" : "badge-warn") + '">' + esc(t.type + " · Iter " + t.iter + "/3") + "</span></div>" +
            '<div class="list-sub">' + esc(t.from + " → " + t.to + ": " + t.summary) + "</div></button>";
        }).join("")
      : '<div class="empty-row">Zero open gate blockers in <code>comms_log.md</code>.</div>';
    const adrs = snap.recentDecisions.length
      ? snap.recentDecisions.map(function (d) {
          return '<button type="button" class="list-item" data-action="openFile" data-target="decisions"><div class="list-head"><span class="mono-id">' + esc(d.adr_id) +
            '</span><span class="badge badge-neutral">' + esc(d.dept) + '</span></div><div class="list-sub">' + esc(d.decision) + "</div></button>";
        }).join("")
      : '<div class="empty-row">No ADR records logged yet.</div>';
    return '<section class="card"><div class="card-title"><span>Open V&amp;V Tickets</span><span>' + snap.openTickets.length + "</span></div>" + tickets + "</section>" +
      '<section class="card"><div class="card-title"><span>Recent Decisions (ADRs)</span><span>' + snap.recentDecisions.length + "</span></div>" + adrs + "</section>";
  }

  function cockpitHtml() {
    const snap = S.snap;
    const st = snap.state;
    const phases = ["P1", "P2", "P3", "P4", "P5", "P6"];
    const ap = String(st.active_phase || "P1").toUpperCase();
    const activePhase = ap.indexOf("P3") === 0 ? "P3" : ap;
    const passed = {};
    (st.gates_passed || []).forEach(function (g) {
      const n = String(g).toUpperCase().replace(/[^0-9]/g, "");
      if (n) passed["P" + n] = true;
    });
    const stepper = phases.map(function (ph) {
      const cls = passed[ph] ? "pill passed" : ph === activePhase ? "pill active" : "pill";
      return '<span class="' + cls + '" title="Stage ' + ph + '">' + (passed[ph] ? "✓ " : "") + ph + "</span>";
    }).join("");

    const cards = S.engineers.map(function (e) {
      const sel = String(st.active_engineer || "").toUpperCase() === e.name.toUpperCase();
      return '<button type="button" class="eng-card ' + (sel ? "selected" : "") + '" data-action="chatWith" data-engineer="' + esc(e.name) + '" title="' +
        esc(e.role + " — " + e.tagline) + '"><div class="eng-top"><span class="eng-icon">' + esc(e.icon) + '</span><span class="eng-phase">' + esc(e.phase) +
        '</span></div><div class="eng-name">' + esc(e.name) + '</div><div class="eng-role">' + esc(e.shortRole + " · Dept " + e.deptNumber) + "</div></button>";
    }).join("");

    const onboarding = !snap.initialized
      ? '<section class="card"><div class="card-title">Initialize URDT-PD Workspace</div><p class="muted">' +
        (snap.hasWorkspaceFolder ? "Add the 8 engineering skills, 4 domain packs, verifiers and project memory to this folder." : "Open or pick a folder for your hardware project.") +
        "</p>" + intakeFieldsHtml("init", st) + '<button type="button" class="btn-primary full-width" data-action="initWorkspace">Initialize URDT-PD Workspace</button></section>'
      : "";

    const pack = st.domain_pack && st.domain_pack !== "none" ? st.domain_pack.replace(/^pack-/, "") : "general";
    const gateBadge = S.gate2Passed ? '<span class="badge badge-ok">Gate 2 ✓</span>' : '<span class="badge badge-warn">🔒 Pre-Gate 2</span>';
    return '<header class="header-bar"><div class="grow-min"><div class="proj-title" title="' + esc(st.project_name) + '">' + esc(st.project_name) + "</div>" +
      '<div class="sub-row"><span class="badge badge-pack">' + esc(pack) + '</span><span class="badge badge-neutral">15 MCP Tools</span>' + gateBadge + "</div></div>" +
      '<button type="button" class="btn-ghost" data-action="refresh" title="Refresh">↻</button></header>' + onboarding +
      '<section class="card"><div class="card-title"><span>Stage Gates (P1 → P6)</span><span>Active: ' + esc(st.active_phase) + '</span></div><div class="stepper">' + stepper + "</div>" +
      meterHtml("BOM Budget", st.budgets.cost_allocated_usd, st.budgets.cost_cap_usd, "", true) +
      meterHtml("Mass Envelope", st.budgets.mass_allocated_kg, st.budgets.mass_max_kg, "kg", false) + "</section>" +
      '<section class="card"><div class="card-title"><span>8-Engineer Team</span><span>Lead: ' + esc(st.active_engineer) + '</span></div><div class="eng-grid">' + cards + "</div>" +
      '<p class="small muted hint">Click an engineer to lead the 💬 Team Chat.</p></section>' +
      '<section class="card"><details class="intake"><summary>▸ Quick Intake &amp; Constraints</summary>' + intakeFieldsHtml("q", st) +
      '<button type="button" class="btn-primary full-width" data-action="saveIntakeAndAskRobin">Save &amp; Ask 🧭 ROBIN</button></details></section>' +
      listsHtml(snap) +
      '<footer class="footer-actions"><button type="button" class="btn-secondary" data-action="runEvals">Run Golden Evals</button>' +
      '<button type="button" class="btn-secondary" data-action="openFile" data-target="flowchart">Comms Flowchart</button>' +
      '<button type="button" class="btn-secondary" data-action="openFile" data-target="state">project_state.json</button>' +
      '<button type="button" class="btn-secondary" data-action="handoffNativeChat">Hand off to VS Code Chat</button></footer>';
  }

  // ---------------------------------------------------------------------------
  // ⚙️ AI Model pane
  // ---------------------------------------------------------------------------
  function modelHtml() {
    return '<section class="card"><div class="card-title"><span>AI Model Connection</span><span>' + esc(S.providers[S.connection.provider].shortLabel) + "</span></div>" +
      connectorHtml("tab") + "</section>" +
      '<section class="card"><div class="card-title">Guardrails</div>' +
      '<p class="muted">🛡️ Scope firewall: <strong>' + (S.firewall ? "ON" : "OFF") + "</strong> — off-topic requests are answered by ROBIN without calling the model. " +
      "Toggle with the <code>urdt-pd.strictScopeFirewall</code> setting.</p>" +
      '<p class="muted">🔒 Code-locked writes: no <code>..</code> paths · LEO/ALAN fabrication &amp; wiring files locked until Gate 2 · <code>architecture/robot_icd.*</code> needs an ECO · every applied file runs <code>auto_verify_hook.py</code>.</p>' +
      '<button type="button" class="btn-secondary full-width" data-action="replayWelcome">Replay Team Introduction</button></section>';
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  function render() {
    if (!S) return;
    const prevThread = document.getElementById("thread");
    const nearBottom = !prevThread || prevThread.scrollHeight - prevThread.scrollTop - prevThread.clientHeight < 80;
    const focusedId = document.activeElement && document.activeElement.id;
    const inputDraft = document.getElementById("chatInput");
    if (inputDraft) ui.draft = inputDraft.value;

    const tabs = [
      ["chat", "💬 Team Chat"],
      ["cockpit", "🧭 Cockpit"],
      ["model", "⚙️ AI Model"],
    ];
    app.innerHTML =
      '<nav class="tabs" role="tablist">' + tabs.map(function (t) {
        return '<button type="button" role="tab" class="tab ' + (ui.tab === t[0] ? "active" : "") + '" data-action="tab" data-tab="' + t[0] + '" aria-selected="' + (ui.tab === t[0]) + '">' + t[1] + "</button>";
      }).join("") + "</nav>" +
      '<section class="pane chat-pane ' + (ui.tab === "chat" ? "active" : "") + '">' + chatHtml() + "</section>" +
      '<section class="pane ' + (ui.tab === "cockpit" ? "active" : "") + '">' + cockpitHtml() + "</section>" +
      '<section class="pane ' + (ui.tab === "model" ? "active" : "") + '">' + (ui.welcomeStep === 2 ? '<p class="muted">Finish the connection in the welcome dialog.</p>' : modelHtml()) + "</section>" +
      welcomeHtml();

    document.querySelectorAll(".meter-fill[data-pct]").forEach(function (el) {
      el.style.width = (Number(el.getAttribute("data-pct")) || 0) + "%";
    });
    const thread = document.getElementById("thread");
    if (thread && (nearBottom || S.busy)) thread.scrollTop = thread.scrollHeight;
    if (focusedId) {
      const el = document.getElementById(focusedId);
      if (el && typeof el.focus === "function") {
        el.focus();
        if (el.tagName === "TEXTAREA") el.selectionStart = el.selectionEnd = el.value.length;
      }
    }
  }

  function val(id) {
    const el = document.getElementById(id);
    return el ? el.value : "";
  }

  function sendDraft() {
    const input = document.getElementById("chatInput");
    const text = input ? input.value.trim() : "";
    if (!text || (S && S.busy)) return;
    input.value = "";
    ui.draft = "";
    persistUi();
    vscode.postMessage({ type: "send", text: text });
  }

  function saveConnection() {
    readConnectorInputs();
    ui.connector.test = { pending: true, ok: false, message: "Saving and testing connection..." };
    vscode.postMessage({
      type: "saveConnection",
      provider: connProvider(),
      model: ui.connector.model,
      apiKey: ui.connector.key,
      ollamaBaseUrl: ui.connector.ollamaBaseUrl,
      test: true,
    });
    const keyInput = document.getElementById("cKey");
    if (keyInput) keyInput.value = ""; // never keep the raw key in the webview after hand-off
    ui.connector.key = "";
    render();
  }

  // ---------------------------------------------------------------------------
  // Events (single delegated listener — no inline handlers under CSP)
  // ---------------------------------------------------------------------------
  const actions = {
    tab: function (btn) {
      ui.tab = btn.getAttribute("data-tab") || "chat";
      if (ui.tab === "model") syncConnectorFromState(true);
      persistUi();
      render();
    },
    welcomeNext: function () {
      ui.welcomeStep = 2;
      syncConnectorFromState(true);
      render();
    },
    welcomeBack: function () {
      readConnectorInputs();
      ui.welcomeStep = 1;
      render();
    },
    skipWelcome: function () { actions.finishWelcome(); },
    finishWelcome: function () {
      ui.welcomeStep = 0;
      ui.welcomeDismissed = true;
      ui.tab = "chat";
      persistUi();
      vscode.postMessage({ type: "finishOnboarding" });
      render();
    },
    replayWelcome: function () {
      ui.welcomeStep = 1;
      render();
    },
    pickProvider: function (btn) {
      ui.connector.provider = btn.getAttribute("data-provider");
      ui.connector.model = ui.connector.provider === S.connection.provider ? S.connection.model : "";
      ui.connector.models = [];
      ui.connector.detectMsg = "";
      ui.connector.key = "";
      ui.connector.test = null;
      render();
    },
    detectModels: function () {
      readConnectorInputs();
      ui.connector.detectMsg = "Detecting models...";
      vscode.postMessage({ type: "detectModels", provider: connProvider(), ollamaBaseUrl: ui.connector.ollamaBaseUrl });
      render();
    },
    saveAndTest: function () { saveConnection(); },
    clearKey: function () { vscode.postMessage({ type: "clearKey", provider: connProvider() }); },
    openUrl: function (btn) { vscode.postMessage({ type: "openUrl", url: btn.getAttribute("data-url") }); },
    send: function () { sendDraft(); },
    starter: function (btn) {
      const input = document.getElementById("chatInput");
      if (input) {
        input.value = btn.getAttribute("data-text") || "";
        input.focus();
        ui.draft = input.value;
        persistUi();
      }
    },
    stop: function () { vscode.postMessage({ type: "stop" }); },
    resetChat: function () { vscode.postMessage({ type: "resetChat" }); },
    attach: function (btn) { vscode.postMessage({ type: "attach", kind: btn.getAttribute("data-kind") }); },
    removeAttachment: function (btn) { vscode.postMessage({ type: "removeAttachment", id: btn.getAttribute("data-id") }); },
    previewEdit: function (btn) { vscode.postMessage({ type: "previewEdit", id: btn.getAttribute("data-id") }); },
    applyEdit: function (btn) {
      btn.disabled = true;
      btn.textContent = "Applying…";
      vscode.postMessage({ type: "applyEdit", id: btn.getAttribute("data-id") });
    },
    chatWith: function (btn) {
      ui.tab = "chat";
      persistUi();
      vscode.postMessage({ type: "selectEngineer", engineer: btn.getAttribute("data-engineer") });
    },
    refresh: function () { vscode.postMessage({ type: "ready" }); },
    initWorkspace: function () {
      vscode.postMessage({ type: "initWorkspace", projectName: val("initName"), domainPack: val("initPack"), costCapUsd: val("initBudget"), massMaxKg: val("initMass") });
    },
    saveIntakeAndAskRobin: function () {
      ui.tab = "chat";
      persistUi();
      vscode.postMessage({ type: "saveIntakeAndAskRobin", projectName: val("qName"), domainPack: val("qPack"), costCapUsd: val("qBudget"), massMaxKg: val("qMass") });
    },
    handoffNativeChat: function () { vscode.postMessage({ type: "handoffNativeChat", engineer: S.snap.state.active_engineer }); },
    runEvals: function () { vscode.postMessage({ type: "runEvals" }); },
    openFile: function (btn) { vscode.postMessage({ type: "openFile", target: btn.getAttribute("data-target") }); },
  };

  document.addEventListener("click", function (ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!btn || btn.disabled || !S) return;
    const fn = actions[btn.getAttribute("data-action")];
    if (fn) fn(btn);
  });

  document.addEventListener("change", function (ev) {
    const t = ev.target;
    if (t && t.id === "engSel") {
      vscode.postMessage({ type: "selectEngineer", engineer: t.value });
    }
  });

  document.addEventListener("input", function (ev) {
    const t = ev.target;
    if (!t) return;
    if (t.id === "chatInput") {
      ui.draft = t.value;
      persistUi();
    } else if (t.id === "cModel") {
      ui.connector.model = t.value.trim();
    } else if (t.id === "cKey") {
      ui.connector.key = t.value;
    } else if (t.id === "cOllama") {
      ui.connector.ollamaBaseUrl = t.value.trim();
    }
  });

  document.addEventListener("keydown", function (ev) {
    const t = ev.target;
    if (t && t.id === "chatInput" && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      sendDraft();
    }
  });

  // ---------------------------------------------------------------------------
  // Extension → webview messages
  // ---------------------------------------------------------------------------
  window.addEventListener("message", function (ev) {
    const msg = ev.data || {};
    if (msg.type === "state") {
      const first = !S;
      S = msg.state;
      if (!S.busy) liveStatus = "";
      if (S.focusTab) {
        ui.tab = S.focusTab;
        persistUi();
      }
      syncConnectorFromState(S.focusTab === "model");
      if (S.forceWelcome) {
        ui.welcomeStep = 1;
      } else if (first && !S.onboardingDone && !ui.welcomeDismissed) {
        ui.welcomeStep = 1; // first sidebar open → 2-step welcome pops automatically
      }
      render();
    } else if (msg.type === "status") {
      liveStatus = msg.status || "";
      const bar = document.querySelector(".status-bar .grow");
      if (bar) bar.textContent = liveStatus;
    } else if (msg.type === "models") {
      if (msg.provider === connProvider()) {
        ui.connector.models = msg.models || [];
        ui.connector.detectMsg = msg.error ? msg.error : "Found " + ui.connector.models.length + " model(s) — pick one in the Model field.";
        if (!ui.connector.model && ui.connector.models.length) ui.connector.model = ui.connector.models[0];
        render();
      }
    } else if (msg.type === "connectionTest") {
      ui.connector.test = { pending: !!msg.pending, ok: !!msg.ok, message: msg.message || "" };
      render();
    } else if (msg.type === "focusTab") {
      ui.tab = msg.tab || "chat";
      persistUi();
      render();
    }
  });

  vscode.postMessage({ type: "ready" });
})();
