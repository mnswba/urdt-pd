// URDT-PD chat view (no frameworks, no inline handlers: strict-CSP friendly)
(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};

  const ui = {
    draft: saved.draft || "",
    popover: "", // "", "plus", "engineer", "mode", "project"
    modal: "", // "", "welcome1", "welcome2", "model"
    lightbox: null, // { uri, path } when an image is enlarged
    welcomeDismissed: false,
    openTools: new Set(saved.openTools || []),
    openSteps: new Set(saved.openSteps || []),
    connector: { provider: null, model: "", key: "", ollamaBaseUrl: "", models: [], detectMsg: "", test: null },
  };
  let S = null; // full state from the extension
  let built = false;

  function persistUi() {
    vscode.setState({ draft: ui.draft, openTools: Array.from(ui.openTools).slice(-200), openSteps: Array.from(ui.openSteps).slice(-200) });
  }
  function post(msg) {
    vscode.postMessage(msg);
  }

  // ---------------------------------------------------------------------------
  // Escaping & safe Markdown (all text is escaped before formatting)
  // ---------------------------------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function inline(raw) {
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
  const codeStore = [];
  function renderMarkdown(src) {
    const lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(/^\s*```\s*([\w.+-]*)\s*$/);
      if (fence) {
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        codeStore.push(buf.join("\n"));
        out.push('<pre><button type="button" class="copy-code" data-action="copyCode" data-idx="' + (codeStore.length - 1) + '">Copy</button><code>' + esc(buf.join("\n")) + "</code></pre>");
        continue;
      }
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
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        out.push("<blockquote>" + renderMarkdown(buf.join("\n")) + "</blockquote>");
        continue;
      }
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
      const h = line.match(/^\s*(#{1,4})\s+(.*)$/);
      if (h) {
        out.push("<h" + h[1].length + ">" + inline(h[2]) + "</h" + h[1].length + ">");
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
      const buf = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(```|>|#{1,4}\s|([-*+]|\d+[.)])\s+|\|.*\|\s*$)/.test(lines[i])) {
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
  // Helpers
  // ---------------------------------------------------------------------------
  const TOOL_ICON = {
    solver: "🧮", "memory-read": "🗂️", "memory-write": "💾", search: "🔎", "file-read": "📄", "file-write": "✏️",
    command: "⌨️", app: "🚀", screen: "🖥️", computer: "🖱️", handoff: "🔀", web: "🌐", image: "🎨", external: "🔌", ask: "❓", review: "🔎",
  };
  const MODES = {
    ask: { label: "🛡️ Ask first", sub: "Ask before changing files, running commands or using the screen, mouse and keyboard" },
    acceptEdits: { label: "✏️ Auto-edit", sub: "Edit files in the project folder without asking; ask for everything else" },
    bypass: { label: "⚡ Full access", sub: "Never ask: create and edit files anywhere, run commands and scripts, open apps, use screen, mouse and keyboard" },
  };
  function engineerByName(name) {
    return (S.engineers || []).find(function (e) { return e.name === name; });
  }
  function fmtMs(ms) {
    return ms >= 1000 ? (ms / 1000).toFixed(1) + " s" : Math.max(1, Math.round(ms)) + " ms";
  }
  function thumbsHtml(list, small) {
    if (!list || !list.length) return "";
    return '<div class="thumbs' + (small ? " small" : "") + '">' + list.map(function (im) {
      return '<img src="' + esc(im.uri) + '" alt="image" title="Click to enlarge" data-action="zoom" data-uri="' + esc(im.uri) + '" data-path="' + esc(im.path) + '"/>';
    }).join("") + "</div>";
  }

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------
  function questionHtml(q, turn) {
    const who = turn ? (turn.engineerIcon || "") + " " + (turn.engineerName || "") : "";
    return '<div class="question"><div class="q-title">' + esc(who) + " asks: " + esc(q.question) + "</div>" +
      '<div class="q-options">' + q.options.map(function (o, i) {
        return '<button type="button" class="' + (i === 0 ? "btn-primary" : "btn-secondary") + '" data-action="answerOption" data-id="' + esc(q.id) + '" data-text="' + esc(o) + '">' + esc(o) + "</button>";
      }).join("") + "</div>" +
      '<div class="row q-other"><input id="qother-' + esc(q.id) + '" class="input grow" type="text" placeholder="Or type your own answer…"/>' +
      '<button type="button" class="btn" data-action="answerOther" data-id="' + esc(q.id) + '">Send</button></div></div>';
  }

  function approvalHtml(ap, turn) {
    const who = turn ? (turn.engineerIcon || "") + " " + (turn.engineerName || "") : "The engineer";
    return '<div class="approval"><div class="ap-title">' + esc(who) + " wants to: " + esc(ap.title) + "</div>" +
      "<pre>" + esc(ap.detail) + "</pre>" +
      '<div class="ap-buttons">' +
      (ap.diffId ? '<button type="button" class="btn" data-action="openDiff" data-id="' + esc(ap.diffId) + '">View diff</button>' : "") +
      '<button type="button" class="btn-primary" data-action="approve" data-id="' + esc(ap.id) + '" data-decision="once">Allow</button>' +
      '<button type="button" class="btn-secondary" data-action="approve" data-id="' + esc(ap.id) + '" data-decision="session">Allow for this session</button>' +
      '<button type="button" class="btn-secondary" data-action="approve" data-id="' + esc(ap.id) + '" data-decision="always" title="Never ask again for this kind of action (undo it in the permission menu under the chat box)">Always allow</button>' +
      '<button type="button" class="btn" data-action="approve" data-id="' + esc(ap.id) + '" data-decision="deny">Deny</button>' +
      "</div></div>";
  }

  function toolHtml(t) {
    let state;
    if (t.running) state = '<span class="t-state">⏳</span>';
    else if (t.approval === "denied") state = '<span class="t-state warn">declined</span>';
    else if (t.approval === "blocked") state = '<span class="t-state warn">not run</span>';
    else state = '<span class="t-state ' + (t.ok ? "ok" : "err") + '">' + (t.ok ? "✓" : "✗") + (t.durationMs ? " " + fmtMs(t.durationMs) : "") + "</span>";
    const open = ui.openTools.has(t.id) ? " open" : "";
    const body = '<div class="t-body"><div class="t-label">Input</div><pre>' + esc(JSON.stringify(t.input, null, 2)) + "</pre>" +
      (t.running ? "" : '<div class="t-label">Result' + (t.approval && t.approval !== "auto" ? " · approval: " + esc(t.approval) : "") + "</div><pre>" + esc(t.output || "(empty)") + "</pre>") + "</div>";
    return '<details class="tool" data-tool="' + esc(t.id) + '"' + open + '><summary><span>' + (TOOL_ICON[t.category] || "🔧") + '</span><span class="t-title" title="' + esc(t.title) + '">' + esc(t.title) + "</span>" + state + "</summary>" + body + "</details>" +
      (t.imageUris && t.imageUris.length ? '<div class="tool-images">' + thumbsHtml(t.imageUris, true) + "</div>" : "");
  }

  function verificationHtml(t) {
    const solvers = (t.tools || []).filter(function (x) { return x.category === "solver" && x.ok; }).length;
    if (t.verification === "solver") return '<span class="badge ok" title="At least one number in this reply came from a deterministic calculator tool. Expand the 🧮 rows to check inputs and outputs.">✅ Solver-checked · ' + solvers + " calculation" + (solvers === 1 ? "" : "s") + "</span>";
    if (t.verification === "unverified-claim") return '<span class="badge warn" title="The reply claims something passes, is safe, meets a requirement or is done, but no calculator, verifier, test or review ran in this reply. Ask for the check.">⚠️ Claim not backed by a check</span>';
    if (t.verification === "unchecked-numbers") return '<span class="badge warn" title="This reply contains numbers with units, but no calculator tool ran. Treat them as the engineer\'s own estimate and check them.">⚠️ Numbers not solver-checked</span>';
    return "";
  }

  const NAME_LINE = /^\s*(?:[^\w\s*]{1,4}\s*)?\*{0,2}(ROBIN|NASH|ABDUL|LEO|ALAN|WADE|MANDY|Dr\.?\s*DU)\*{0,2}\s*[:\-\u2014]?\s*(\n|$)/i;
  /** The header already shows who answers, so drop a leading "🧭 **ROBIN**" line the model may still write. */
  function stripNameLine(text) {
    return String(text || "").replace(NAME_LINE, "").replace(/^\s+/, "");
  }

  /**
   * Splits a reply into what the user reads (the final message) and the work behind it
   * (text written between tool calls, plus the tools), which goes into the collapsed steps panel.
   */
  function splitTurn(t, isLive) {
    const segs = t.segments && t.segments.length ? t.segments : t.content ? [{ kind: "text", text: t.content }] : [];
    let lastTool = -1;
    segs.forEach(function (s, i) { if (s.kind === "tool") lastTool = i; });
    let finals = segs.filter(function (s, i) { return s.kind === "text" && i > lastTool; });
    let hidden = segs.filter(function (_s, i) { return i <= lastTool; });
    if (!finals.length && !isLive) {
      const lastText = segs.slice().reverse().find(function (s) { return s.kind === "text" && s.text.trim(); });
      if (lastText) {
        finals = [lastText];
        hidden = hidden.filter(function (s) { return s !== lastText; });
      }
    }
    return { finalText: finals.map(function (s) { return s.text; }).join(""), hidden: hidden };
  }

  /** The deliverable images: shown with show_image or made with generate_image (latest version of each). */
  function deliverableImages(t) {
    const byKey = {};
    const order = [];
    (t.tools || []).forEach(function (x) {
      if ((x.name === "show_image" || x.name === "generate_image") && x.ok && x.imageUris && x.imageUris.length) {
        const key = x.name === "show_image" ? String((x.input || {}).path || x.id).toLowerCase() : x.id;
        if (!(key in byKey)) order.push(key);
        byKey[key] = x.imageUris[x.imageUris.length - 1];
      }
    });
    return order.map(function (k) { return byKey[k]; });
  }

  function stepsHtml(t, hidden, isLive) {
    const toolsById = {};
    (t.tools || []).forEach(function (x) { toolsById[x.id] = x; });
    const toolSegs = hidden.filter(function (s) { return s.kind === "tool" && toolsById[s.toolId]; });
    if (!toolSegs.length && !hidden.some(function (s) { return s.kind === "text" && s.text.trim(); })) return "";
    const failed = toolSegs.filter(function (s) { const x = toolsById[s.toolId]; return !x.running && (!x.ok || x.approval === "denied"); }).length;
    const running = toolSegs.some(function (s) { return toolsById[s.toolId].running; });
    let body = "";
    hidden.forEach(function (s) {
      if (s.kind === "text" && s.text.trim()) body += '<div class="md step-note">' + renderMarkdown(stripNameLine(s.text)) + "</div>";
      else if (s.kind === "tool" && toolsById[s.toolId]) body += toolHtml(toolsById[s.toolId]);
    });
    const label = "⚙️ " + toolSegs.length + " step" + (toolSegs.length === 1 ? "" : "s") + (running ? " · working" : "") + (failed ? " · " + failed + " not completed" : "");
    const open = ui.openSteps.has(t.id) ? " open" : "";
    return '<details class="steps" data-steps="' + esc(t.id) + '"' + open + '><summary>' + esc(label) + '<span class="steps-hint">show work</span></summary><div class="steps-body">' + body + "</div></details>";
  }

  function assistantHtml(t, isLive, status, approvals) {
    const eng = engineerByName(t.engineerName) || {};
    const route = t.route || {};
    const handoff = route.handoffFrom
      ? '<div class="handoff">' + esc((engineerByName(route.handoffFrom) || {}).icon || "") + " " + esc(route.handoffFrom) + " → " + esc(t.engineerIcon || "") + " " + esc(t.engineerName) + (route.handoffReason ? ": " + esc(route.handoffReason) : "") + "</div>"
      : "";
    const parts = splitTurn(t, isLive);
    const images = deliverableImages(t);
    const imgs = images.length ? '<div class="deliverables">' + images.map(function (im) {
      return '<img src="' + esc(im.uri) + '" alt="image" title="Click to enlarge" data-action="zoom" data-uri="' + esc(im.uri) + '" data-path="' + esc(im.path) + '"/>';
    }).join("") + "</div>" : "";
    const aps = (approvals || []).map(function (a) { return approvalHtml(a, t); }).join("") +
      (isLive ? (S.questions || []).map(function (q) { return questionHtml(q, t); }).join("") : "");
    const text = parts.finalText.trim() ? '<div class="md">' + renderMarkdown(stripNameLine(parts.finalText)) + "</div>" : "";
    let legacy = "";
    (t.edits || []).forEach(function (ed) {
      legacy += '<div class="small">📄 Earlier proposal: ' + esc(ed.relPath) + " (" + esc(ed.status) + ")</div>";
    });
    let foot = "";
    if (isLive) {
      foot = '<div class="status-line"><span class="spinner"></span><span id="live-status">' + esc(status || "Working…") + '</span><span class="spacer"></span><span class="small">Esc to stop</span></div>';
    } else {
      foot = '<div class="reply-foot">' + verificationHtml(t) + (t.model ? "<span>" + esc(t.model) + "</span>" : "") +
        '<button type="button" class="link-btn" data-action="copyTurn" data-id="' + esc(t.id) + '">Copy</button>' +
        (t.corrected
          ? '<span class="small">📝 correction saved</span>'
          : '<button type="button" class="link-btn" data-action="correctTurn" data-id="' + esc(t.id) + '" title="Tell the team what was wrong; it is saved as a lesson for future answers">Correct</button>') +
        "</div>" +
        (t.stopped ? '<div class="stopped-tag">⏹ Stopped before finishing</div>' : "");
    }
    const why = route.reason ? ' title="Routed: ' + esc(route.reason) + '"' : "";
    return '<div class="msg assistant" ' + (isLive ? 'id="live"' : "") + '><div class="msg-head"><span class="who"' + why + ">" + esc((t.engineerIcon || eng.icon || "") + " " + (t.engineerName || "")) + "</span></div>" +
      handoff + stepsHtml(t, parts.hidden, isLive) + aps + imgs + text + legacy + foot + "</div>";
  }

  function messageHtml(t) {
    if (t.role === "user") {
      const att = t.attachments && t.attachments.length ? '<div class="att-line">📎 ' + t.attachments.map(esc).join(" · ") + "</div>" : "";
      return '<div class="msg user"><div class="bubble">' + esc(t.content) + thumbsHtml(t.imageUris, true) + "</div>" + att + "</div>";
    }
    if (t.role === "alert") {
      return '<div class="msg alert"><div class="bubble md">' + renderMarkdown(t.content) + "</div></div>";
    }
    return assistantHtml(t, false, "", []);
  }

  function emptyHtml() {
    const p = S.project;
    const roster = S.engineers.map(function (e) {
      return '<span class="chip-eng" title="' + esc(e.role + " · " + e.tagline) + '">' + esc(e.icon + " " + e.name) + "</span>";
    }).join("");
    const starters = [
      "Help me scope a small quadruped robot: requirements and a budget.",
      "Check a 6061 aluminium bracket: 40 N at the end of an 80 mm arm, 12 × 6 mm section.",
      "Make a PowerPoint concept deck for my robot and save it in my Downloads folder.",
      "Find FreeCAD on my PC and open it.",
    ];
    let notice = "";
    if (!p.hasFolder) notice = '<div class="notice">Open a folder for your project (File → Open Folder) so the team can keep project memory and files there.</div>';
    else if (!p.initialized) notice = '<div class="notice">This folder is not a URDT-PD project yet. <button type="button" class="link-btn" data-action="initWorkspace">Set it up</button> to add project memory, decision log and verifiers.</div>';
    if (!S.trusted) notice += '<div class="notice trust-warn">Restricted Mode: the team can read and answer, but cannot write files, run commands or control the PC until you trust this folder.</div>';
    return '<div class="hero"><h2>URDT-PD</h2><div class="muted">United Research Design Team · Product Development. Ask anything about your hardware project; the engineer who owns the question answers.</div>' +
      '<div class="roster">' + roster + "</div>" +
      '<div class="starters">' + starters.map(function (s) { return '<button type="button" class="starter" data-action="starter" data-text="' + esc(s) + '">' + esc(s) + "</button>"; }).join("") + "</div>" +
      notice + "</div>";
  }

  function threadHtml() {
    codeStore.length = 0;
    if (!S.turns.length && !S.live) return emptyHtml();
    let html = S.turns.map(messageHtml).join("");
    if (S.live) html += assistantHtml(S.live.turn, true, S.live.status, S.approvals);
    return html;
  }

  // ---------------------------------------------------------------------------
  // Composer
  // ---------------------------------------------------------------------------
  function chipsHtml() {
    if (!S.attachments.length) return "";
    return '<div class="chips">' + S.attachments.map(function (a) {
      const icon = a.kind === "image" ? (a.uri ? '<img src="' + esc(a.uri) + '" alt=""/>' : "🖼️") : a.kind === "folder" ? "📁" : a.kind === "active" ? "📝" : "📄";
      return '<span class="chip" title="' + esc(a.detail) + '">' + icon + "<span>" + esc(a.label) + '</span><button type="button" data-action="removeAttachment" data-id="' + esc(a.id) + '" aria-label="Remove">✕</button></span>';
    }).join("") + "</div>";
  }

  function engineerPill() {
    const e = S.pinned ? engineerByName(S.pinned) : null;
    return e ? e.icon + " " + e.name : "👥 Auto";
  }
  function modelPill() {
    const P = S.providers[S.connection.provider];
    const m = S.connection.model || P.defaultModel || "auto";
    return P.icon + " " + (m.length > 22 ? m.slice(0, 21) + "…" : m);
  }

  function popoverHtml() {
    if (!ui.popover) return "";
    let inner = "";
    if (ui.popover === "plus") {
      inner = '<div class="pop-title">Add context</div>' +
        item("attach", "📄 Files…", "Attach text or code files", { kind: "file" }) +
        item("attach", "📁 Folder…", "Up to 25 text files from a folder", { kind: "folder" }) +
        item("attach", "📝 Current editor", "The open file or your selection", { kind: "active" }) +
        item("attach", "🖼️ Image…", "Photos, sketches, screenshots (you can also paste or drop them)", { kind: "image" });
    } else if (ui.popover === "engineer") {
      inner = '<div class="pop-title">Who answers</div>' +
        item("pickEngineer", "👥 Auto (recommended)", "The engineer who owns each question answers it", { name: "" }, !S.pinned) +
        '<div class="menu-sep"></div>' +
        S.engineers.map(function (e) { return item("pickEngineer", e.icon + " " + e.name, e.role, { name: e.name }, S.pinned === e.name); }).join("");
    } else if (ui.popover === "mode") {
      inner = '<div class="pop-title">Before acting on your PC</div>' + Object.keys(MODES).map(function (k) {
        return item("setMode", MODES[k].label, MODES[k].sub, { mode: k }, S.permissionMode === k);
      }).join("") +
        (S.alwaysAllowed && S.alwaysAllowed.length
          ? '<div class="menu-sep"></div>' + item("clearAlwaysAllowed", "↺ Ask again for everything", "Always allowed now: " + S.alwaysAllowed.join(", "), {})
          : "");
    } else if (ui.popover === "project") {
      const p = S.project;
      inner = '<div class="pop-title">' + esc(p.initialized ? p.name : "Project") + "</div>" +
        (p.initialized
          ? item("openProjectFile", "🗂️ Project memory", "project_state.json", { kind: "state" }) +
            item("openProjectFile", "📜 Decision log", (p.decisions || 0) + " recent decisions", { kind: "decisions" }) +
            item("openProjectFile", "🎫 Tickets", (p.openTickets || 0) + " open", { kind: "comms" }) +
            item("openProjectFile", "🔀 Team workflow chart", "How the departments hand work over", { kind: "flowchart" }) +
            item("runEvals", "🧪 Run verifiers", "Check tickets, budgets and interfaces", {})
          : item("initWorkspace", "🚀 Set up this folder", "Adds project memory, decision log and verifiers", {})) +
        '<div class="menu-sep"></div>' +
        item("runCommand", "🎓 Learned lessons" + (S.learning ? " (" + S.learning.count + ")" : ""), S.learning && !S.learning.on ? "Learning is off (setting urdt-pd.learning)" : "What the team learned from corrections and mistakes", { cmd: "urdt-pd.reviewLessons" }) +
        item("runCommand", "📊 Accuracy benchmark", "Test the connected model on known-answer engineering problems", { cmd: "urdt-pd.runBenchmark" }) +
        item("runCommand", "🧪 Skill tests", "Check that the team's rules change what the model does (live)", { cmd: "urdt-pd.runSkillTests" }) +
        '<div class="menu-sep"></div>' +
        item("runCommand", "🔌 Tool servers" + (S.toolServers ? " (" + S.toolServers.configured + ")" : ""), S.toolServers && S.toolServers.failed.length ? "Not starting: " + S.toolServers.failed.join(", ") : "Connect KiCad, build123d, FreeCAD, parts search or any MCP server", { cmd: "urdt-pd.manageToolServers" }) +
        item("runCommand", "🧰 Set up for AI tools", "Use this team in Claude Code, Cursor, Copilot, Codex, Gemini CLI, Antigravity", { cmd: "urdt-pd.setupAiTools" }) +
        item("runCommand", "🟧 Open in Claude Code", "Work with the team in Claude Code using your own Claude Code login", { cmd: "urdt-pd.openInClaudeCode" }) +
        item("showWelcome", "👥 Meet the team", "", {});
    }
    return '<div class="popover" role="menu">' + inner + "</div>";
  }
  function item(action, label, sub, data, selected) {
    let attrs = "";
    Object.keys(data || {}).forEach(function (k) { attrs += " data-" + k + '="' + esc(data[k]) + '"'; });
    return '<button type="button" class="menu-item' + (selected ? " selected" : "") + '" data-action="' + action + '"' + attrs + '><span>' + esc(label) +
      (sub ? '<span class="mi-sub">' + esc(sub) + "</span>" : "") + "</span></button>";
  }

  function projectLineHtml() {
    const p = S.project;
    let left;
    if (!p.hasFolder) left = "📁 No folder open";
    else if (!p.initialized) left = '📁 Not a URDT-PD project · <button type="button" class="link-btn" data-action="initWorkspace">Set up</button>';
    else {
      const budget = p.costCap ? " · $" + Math.round(p.costAlloc || 0) + " / $" + Math.round(p.costCap) : "";
      left = '<button type="button" class="link-btn" data-action="popover" data-name="project">📁 ' + esc(p.name) + "</button> · " + esc(p.phase || "P1") + " · " + (p.gate2 ? "Gate 2 ✓" : "🔒 before Gate 2") + esc(budget);
    }
    const trust = S.trusted ? "" : ' · <span class="trust-warn">Restricted Mode</span>';
    const sess = S.session.bookmarked ? " · ★ bookmarked" : "";
    return '<div class="project-line">' + left + trust + sess + "</div>";
  }

  function composerHtml() {
    const mode = MODES[S.permissionMode] || MODES.ask;
    const placeholder = S.busy ? "Working… press Esc or ■ to stop" : "Ask the team…  (Enter to send, Shift+Enter for a new line, paste images)";
    return '<div class="composer" id="composer">' + popoverHtml() + chipsHtml() +
      '<div class="box" id="box"><textarea id="input" rows="1" placeholder="' + esc(placeholder) + '">' + esc(ui.draft) + "</textarea>" +
      '<div class="toolbar">' +
      '<button type="button" class="pill plus' + (ui.popover === "plus" ? " open" : "") + '" data-action="popover" data-name="plus" title="Add files, folders or images">+</button>' +
      '<button type="button" class="pill' + (ui.popover === "engineer" ? " open" : "") + '" data-action="popover" data-name="engineer" title="Who answers">' + esc(engineerPill()) + "</button>" +
      '<button type="button" class="pill" data-action="openModel" title="AI model">' + esc(modelPill()) + "</button>" +
      '<button type="button" class="pill' + (S.permissionMode === "bypass" ? " warn" : "") + (ui.popover === "mode" ? " open" : "") + '" data-action="popover" data-name="mode" title="Permissions">' + esc(mode.label) + "</button>" +
      '<span class="spacer"></span>' +
      (S.busy
        ? '<button type="button" class="send stop" data-action="stop" title="Stop (Esc)">■</button>'
        : '<button type="button" class="send" data-action="send" title="Send (Enter)">↑</button>') +
      "</div></div>" + projectLineHtml() + "</div>";
  }

  // ---------------------------------------------------------------------------
  // Model connector & welcome dialogs
  // ---------------------------------------------------------------------------
  function connProvider() {
    return ui.connector.provider || S.connection.provider || "vscode-lm";
  }
  function syncConnector() {
    ui.connector.provider = S.connection.provider;
    ui.connector.model = S.connection.model || "";
    ui.connector.ollamaBaseUrl = S.connection.ollamaBaseUrl;
    ui.connector.models = [];
    ui.connector.detectMsg = "";
    ui.connector.test = null;
    ui.connector.key = "";
  }
  function connectorHtml() {
    const pid = connProvider();
    const P = S.providers;
    const meta = P[pid];
    const st = S.statuses[pid] || {};
    const btns = Object.keys(P).map(function (id) {
      const m = P[id];
      const s = S.statuses[id] || {};
      let state = m.authKind === "apikey" ? (s.hasKey ? "🔑 key saved" : "needs API key") : m.authKind === "local" ? "offline · local" : "sign-in, no key";
      if (S.connection.provider === id) state = "✅ in use · " + state;
      return '<button type="button" class="provider-btn ' + (id === pid ? "selected" : "") + '" data-action="pickProvider" data-provider="' + esc(id) + '"><div>' + esc(m.icon + " " + m.shortLabel) + '</div><div class="pstate">' + esc(state) + "</div></button>";
    }).join("");
    const modelOpts = (ui.connector.models.length ? ui.connector.models : meta.modelSuggestions).map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join("");
    let keyBlock = "";
    if (meta.authKind === "apikey") {
      keyBlock = '<label class="field-label" for="cKey">API key <span class="small">(stored encrypted in VS Code SecretStorage)</span></label>' +
        '<div class="row"><input id="cKey" class="input grow" type="password" autocomplete="off" value="' + esc(ui.connector.key) + '" placeholder="' + esc(st.hasKey ? "Saved: " + st.maskedKey + " (paste to replace)" : meta.keyPlaceholder) + '" />' +
        (st.hasKey ? '<button type="button" class="btn" data-action="clearKey" title="Remove saved key">✕</button>' : "") +
        '</div><button type="button" class="link-btn" data-action="openUrl" data-url="' + esc(meta.keyUrl) + '">Get a ' + esc(meta.shortLabel) + " key →</button>";
    }
    if (pid === "anthropic") {
      keyBlock += S.anthropicConsole
        ? '<div class="small">✅ Using Anthropic Console sign-in when no key is saved. <button type="button" class="link-btn" data-action="runCommand" data-cmd="urdt-pd.anthropicConsoleLogin">Sign in again</button></div>'
        : '<div class="small muted">No key? <button type="button" class="link-btn" data-action="runCommand" data-cmd="urdt-pd.anthropicConsoleLogin">Sign in with an Anthropic Console account</button> (browser sign-in, API billing).</div>';
    }
    const ollama = pid === "ollama" ? '<label class="field-label" for="cOllama">Ollama address</label><input id="cOllama" class="input" type="text" value="' + esc(ui.connector.ollamaBaseUrl || S.connection.ollamaBaseUrl) + '" />' : "";
    const test = ui.connector.test;
    return '<div class="provider-grid">' + btns + "</div>" + '<div class="muted small">' + esc(meta.blurb) + "</div>" + ollama +
      '<label class="field-label" for="cModel">Model</label><div class="row"><input id="cModel" class="input grow" list="cModelList" type="text" value="' + esc(ui.connector.model) + '" placeholder="' + esc(meta.defaultModel || "auto (first available)") + '" />' +
      '<datalist id="cModelList">' + modelOpts + '</datalist><button type="button" class="btn-secondary" data-action="detectModels">Detect models</button></div>' +
      (ui.connector.detectMsg ? '<div class="small muted">' + esc(ui.connector.detectMsg) + "</div>" : "") + keyBlock +
      '<div class="row save-row"><button type="button" class="btn-primary grow" data-action="saveAndTest">Save &amp; test connection</button></div>' +
      (test ? '<div class="test-result ' + (test.pending ? "" : test.ok ? "ok" : "err") + '">' + esc((test.pending ? "⏳ " : test.ok ? "✅ " : "⚠️ ") + test.message) + "</div>" : "");
  }
  function readConnectorInputs() {
    const m = document.getElementById("cModel");
    const k = document.getElementById("cKey");
    const o = document.getElementById("cOllama");
    if (m) ui.connector.model = m.value.trim();
    if (k) ui.connector.key = k.value;
    if (o) ui.connector.ollamaBaseUrl = o.value.trim();
  }
  function lightboxHtml() {
    if (!ui.lightbox) return "";
    const name = String(ui.lightbox.path || "").split(/[\\/]/).pop();
    return '<div class="lightbox" data-action="closeLightbox"><div class="lb-bar"><span class="lb-name">' + esc(name) + '</span><span class="spacer"></span>' +
      '<button type="button" class="btn-secondary" data-action="saveImageAs">Save as…</button>' +
      '<button type="button" class="btn-secondary" data-action="openPath" data-path="' + esc(ui.lightbox.path) + '">Open in editor</button>' +
      '<button type="button" class="btn-secondary" data-action="closeLightbox" title="Back to chat (Esc)">✕</button></div>' +
      '<img class="lb-img" src="' + esc(ui.lightbox.uri) + '" alt="image"/></div>';
  }

  function toolsSectionHtml() {
    const tc = S.toolsConfig || {};
    const st = S.statuses || {};
    const opt = function (v, label, cur) { return '<option value="' + v + '"' + (cur === v ? " selected" : "") + ">" + esc(label) + "</option>"; };
    const keyRow = function (provider, label) {
      const has = st[provider] && st[provider].hasKey;
      return '<div class="row tool-key"><span class="tk-label">' + esc(label) + '</span><input id="tk-' + provider + '" class="input grow" type="password" autocomplete="off" placeholder="' + (has ? "saved ✓ (paste to replace)" : "paste API key") + '"/>' +
        '<button type="button" class="btn" data-action="saveProviderKey" data-provider="' + provider + '">Save</button></div>';
    };
    return '<div class="tools-section"><div class="section-title">Tools</div>' +
      '<label class="field-label" for="tWeb">🌐 Web search</label><div class="row"><select id="tWeb" class="input grow">' + opt("on", "On", tc.webSearch) + opt("off", "Off", tc.webSearch) + "</select></div>" +
      '<div class="small muted">Claude uses Anthropic\'s built-in search. Other models use DuckDuckGo (no key), or Brave Search if you add a key.</div>' +
      '<div class="row tool-key"><span class="tk-label">Brave key</span><input id="tk-brave" class="input grow" type="password" autocomplete="off" placeholder="' + (tc.braveKey ? "saved ✓ (paste to replace, or leave empty)" : "optional") + '"/><button type="button" class="btn" data-action="saveBraveKey">Save</button></div>' +
      '<label class="field-label" for="tImage">🎨 Image generation</label><div class="row"><select id="tImage" class="input grow">' +
      opt("auto", "Auto (OpenAI, else Gemini)", tc.imageProvider) + opt("openai", "OpenAI", tc.imageProvider) + opt("gemini", "Google Gemini", tc.imageProvider) + opt("off", "Off", tc.imageProvider) + "</select></div>" +
      '<div class="small muted">Uses the OpenAI or Gemini key saved here, even when another model runs the chat.</div>' +
      keyRow("openai", "OpenAI key") + keyRow("gemini", "Gemini key") + "</div>";
  }

  function modalHtml() {
    if (!ui.modal) return "";
    if (ui.modal === "welcome1") {
      const roster = S.engineers.map(function (e) {
        return '<div class="roster-row"><div class="ricon">' + esc(e.icon) + '</div><div><div><strong>' + esc(e.name) + '</strong> <span class="small muted">· ' + esc(e.persona) + '</span></div><div class="small">' + esc(e.role) + '</div></div><div class="rphase">Dept ' + esc(e.deptNumber) + "<br/>" + esc(e.phase) + "</div></div>";
      }).join("");
      return '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><div class="kicker">Step 1 of 2 · Meet your team</div><h2>United Research Design Team · Product Development</h2>' +
        '<p class="muted">Eight engineers take your idea from concept to shipped hardware. Ask in plain words; the one who owns the question answers. They can read your files, run scripts and open your installed software, always asking you first, and every tool they use is shown in the chat.</p>' +
        '<div>' + roster + '</div><div class="modal-actions"><button type="button" class="btn" data-action="closeWelcome">Skip</button><button type="button" class="btn-primary" data-action="welcomeNext">Connect an AI model →</button></div></div></div>';
    }
    const title = ui.modal === "welcome2" ? '<div class="kicker">Step 2 of 2 · Connect an AI model</div><h2>Who powers the team?</h2>' : '<div class="kicker">AI model</div><h2>Choose the model</h2>';
    const actions = ui.modal === "welcome2"
      ? '<button type="button" class="btn" data-action="welcomeBack">← Back</button><button type="button" class="btn-primary" data-action="closeWelcome">Start chatting</button>'
      : '<button type="button" class="btn" data-action="closeModal">Close</button>';
    return '<div class="modal-backdrop" data-action="backdrop"><div class="modal" role="dialog" aria-modal="true">' + title + connectorHtml() + toolsSectionHtml() + '<div class="modal-actions">' + actions + "</div></div></div>";
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  function nearBottom(el) {
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }
  function render() {
    if (!S) return;
    const prevThread = document.getElementById("thread");
    const stick = nearBottom(prevThread);
    const prevScroll = prevThread ? prevThread.scrollTop : 0;
    const input = document.getElementById("input");
    const hadFocus = document.activeElement === input || !built;
    if (input) ui.draft = input.value;
    app.innerHTML = '<div class="thread" id="thread">' + threadHtml() + "</div>" + composerHtml() + modalHtml() + lightboxHtml();
    built = true;
    const thread = document.getElementById("thread");
    thread.scrollTop = stick ? thread.scrollHeight : prevScroll;
    const ta = document.getElementById("input");
    autoGrow(ta);
    if (hadFocus && !ui.modal && !ui.lightbox) {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = ta.value.length;
    }
  }
  /** Live updates replace only the streaming message, so typing in the composer is never interrupted. */
  function renderLive() {
    const thread = document.getElementById("thread");
    if (!thread) return render();
    const stick = nearBottom(thread);
    const el = document.getElementById("live");
    const html = S.live ? assistantHtml(S.live.turn, true, S.live.status, S.approvals) : "";
    if (el) {
      el.outerHTML = html;
    } else if (html) {
      thread.insertAdjacentHTML("beforeend", html);
    }
    if (stick) thread.scrollTop = thread.scrollHeight;
  }
  function autoGrow(ta) {
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 220) + "px";
  }

  function send() {
    const ta = document.getElementById("input");
    const text = ta ? ta.value.trim() : "";
    if (S.busy || (!text && !S.attachments.some(function (a) { return a.kind === "image"; }))) return;
    ta.value = "";
    ui.draft = "";
    persistUi();
    post({ type: "send", text: text });
  }

  function readImageFile(file) {
    const r = new FileReader();
    r.onload = function () {
      const s = String(r.result || "");
      const comma = s.indexOf(",");
      post({ type: "pasteImage", name: file.name || "pasted image", mime: file.type, data: comma >= 0 ? s.slice(comma + 1) : "" });
    };
    r.readAsDataURL(file);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  const actions = {
    send: send,
    stop: function () { post({ type: "stop" }); },
    starter: function (b) {
      const ta = document.getElementById("input");
      ta.value = b.getAttribute("data-text") || "";
      ui.draft = ta.value;
      persistUi();
      ta.focus();
      autoGrow(ta);
    },
    popover: function (b) {
      const name = b.getAttribute("data-name");
      ui.popover = ui.popover === name ? "" : name;
      render();
    },
    attach: function (b) { ui.popover = ""; render(); post({ type: "attach", kind: b.getAttribute("data-kind") }); },
    removeAttachment: function (b) { post({ type: "removeAttachment", id: b.getAttribute("data-id") }); },
    pickEngineer: function (b) { ui.popover = ""; render(); post({ type: "pickEngineer", name: b.getAttribute("data-name") || null }); },
    setMode: function (b) { ui.popover = ""; render(); post({ type: "setMode", mode: b.getAttribute("data-mode") }); },
    openProjectFile: function (b) { ui.popover = ""; render(); post({ type: "openProjectFile", kind: b.getAttribute("data-kind") }); },
    runEvals: function () { ui.popover = ""; render(); post({ type: "runEvals" }); },
    initWorkspace: function () { ui.popover = ""; render(); post({ type: "initWorkspace" }); },
    clearAlwaysAllowed: function () { ui.popover = ""; render(); post({ type: "clearAlwaysAllowed" }); },
    showWelcome: function () { ui.popover = ""; ui.modal = "welcome1"; render(); },
    answerOption: function (b) {
      b.disabled = true;
      post({ type: "answer", id: b.getAttribute("data-id"), text: b.getAttribute("data-text") });
    },
    answerOther: function (b) {
      const el = document.getElementById("qother-" + b.getAttribute("data-id"));
      if (el && el.value.trim()) post({ type: "answer", id: b.getAttribute("data-id"), text: el.value.trim() });
    },
    approve: function (b) {
      b.disabled = true;
      post({ type: "approval", id: b.getAttribute("data-id"), decision: b.getAttribute("data-decision") });
    },
    openDiff: function (b) { post({ type: "openDiff", diffId: b.getAttribute("data-id") }); },
    openPath: function (b) { post({ type: "openPath", path: b.getAttribute("data-path") }); },
    zoom: function (b) { ui.lightbox = { uri: b.getAttribute("data-uri"), path: b.getAttribute("data-path") }; render(); },
    closeLightbox: function () { ui.lightbox = null; render(); },
    saveImageAs: function () { if (ui.lightbox) post({ type: "saveImageAs", path: ui.lightbox.path }); },
    saveProviderKey: function (b) {
      const pid = b.getAttribute("data-provider");
      const el = document.getElementById("tk-" + pid);
      if (el && el.value.trim()) post({ type: "saveProviderKey", provider: pid, apiKey: el.value.trim() });
      if (el) el.value = "";
    },
    saveBraveKey: function () {
      const el = document.getElementById("tk-brave");
      post({ type: "saveToolKey", name: "brave", apiKey: el ? el.value.trim() : "" });
      if (el) el.value = "";
    },
    copyCode: function (b) { post({ type: "copy", text: codeStore[Number(b.getAttribute("data-idx"))] || "" }); },
    correctTurn: function (b) { post({ type: "correctTurn", id: b.getAttribute("data-id") }); },
    runCommand: function (b) { ui.popover = ""; render(); post({ type: "runCommand", command: b.getAttribute("data-cmd") }); },
    copyTurn: function (b) {
      const t = S.turns.find(function (x) { return x.id === b.getAttribute("data-id"); });
      if (t) post({ type: "copy", text: t.content });
    },
    openModel: function () { ui.popover = ""; syncConnector(); ui.modal = "model"; render(); },
    closeModal: function () { ui.modal = ""; render(); },
    backdrop: function () {},
    welcomeNext: function () { syncConnector(); ui.modal = "welcome2"; render(); },
    welcomeBack: function () { readConnectorInputs(); ui.modal = "welcome1"; render(); },
    closeWelcome: function () { ui.modal = ""; ui.welcomeDismissed = true; post({ type: "finishOnboarding" }); render(); },
    pickProvider: function (b) {
      readConnectorInputs();
      ui.connector.provider = b.getAttribute("data-provider");
      ui.connector.model = ui.connector.provider === S.connection.provider ? S.connection.model : "";
      ui.connector.models = [];
      ui.connector.detectMsg = "";
      ui.connector.key = "";
      ui.connector.test = null;
      render();
    },
    detectModels: function () {
      readConnectorInputs();
      ui.connector.detectMsg = "Looking for models…";
      post({ type: "detectModels", provider: connProvider(), ollamaBaseUrl: ui.connector.ollamaBaseUrl, apiKey: ui.connector.key });
      render();
    },
    saveAndTest: function () {
      readConnectorInputs();
      ui.connector.test = { pending: true, ok: false, message: "Saving and testing…" };
      post({ type: "saveConnection", provider: connProvider(), model: ui.connector.model, apiKey: ui.connector.key, ollamaBaseUrl: ui.connector.ollamaBaseUrl, test: true });
      ui.connector.key = "";
      render();
    },
    clearKey: function () { post({ type: "clearKey", provider: connProvider() }); },
    openUrl: function (b) { post({ type: "openUrl", url: b.getAttribute("data-url") }); },
  };

  document.addEventListener("click", function (ev) {
    const el = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!el) {
      if (ui.popover && !(ev.target.closest && ev.target.closest(".popover"))) {
        ui.popover = "";
        render();
      }
      return;
    }
    if (el.disabled || !S) return;
    const name = el.getAttribute("data-action");
    if ((name === "backdrop" || name === "closeLightbox") && el.classList.contains("lightbox") && ev.target !== el) return;
    if (name === "backdrop" && ev.target !== el) return;
    if (name !== "popover" && ui.popover && !el.closest(".popover")) ui.popover = "";
    const fn = actions[name];
    if (fn) {
      ev.preventDefault();
      fn(el);
    }
  });

  document.addEventListener("toggle", function (ev) {
    const d = ev.target;
    if (d && d.classList && d.classList.contains("steps")) {
      const sid = d.getAttribute("data-steps");
      if (d.open) ui.openSteps.add(sid);
      else ui.openSteps.delete(sid);
      persistUi();
    } else if (d && d.classList && d.classList.contains("tool")) {
      const id = d.getAttribute("data-tool");
      if (d.open) ui.openTools.add(id);
      else ui.openTools.delete(id);
      persistUi();
    }
  }, true);

  document.addEventListener("change", function (ev) {
    const t = ev.target;
    if (t && t.id === "tWeb") post({ type: "setToolSetting", key: "webSearch", value: t.value });
    else if (t && t.id === "tImage") post({ type: "setToolSetting", key: "imageProvider", value: t.value });
  });

  document.addEventListener("input", function (ev) {
    const t = ev.target;
    if (t && t.id === "input") {
      ui.draft = t.value;
      autoGrow(t);
      persistUi();
    } else if (t && t.id === "cModel") ui.connector.model = t.value.trim();
    else if (t && t.id === "cKey") ui.connector.key = t.value;
    else if (t && t.id === "cOllama") ui.connector.ollamaBaseUrl = t.value.trim();
  });

  document.addEventListener("keydown", function (ev) {
    const t = ev.target;
    if (ev.key === "Escape") {
      if (ui.lightbox) {
        ui.lightbox = null;
        render();
      } else if (ui.popover || ui.modal === "model") {
        ui.popover = "";
        if (ui.modal === "model") ui.modal = "";
        render();
      } else if (S && S.busy) {
        post({ type: "stop" });
      }
      return;
    }
    if (t && t.id && t.id.indexOf("qother-") === 0 && ev.key === "Enter" && t.value.trim()) {
      ev.preventDefault();
      post({ type: "answer", id: t.id.slice(7), text: t.value.trim() });
      return;
    }
    if (t && t.id === "input" && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      send();
    }
  });

  document.addEventListener("paste", function (ev) {
    const items = (ev.clipboardData && ev.clipboardData.items) || [];
    let found = false;
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === "file" && /^image\//.test(items[i].type)) {
        const f = items[i].getAsFile();
        if (f) {
          readImageFile(f);
          found = true;
        }
      }
    }
    if (found) ev.preventDefault();
  });
  document.addEventListener("dragover", function (ev) {
    const box = document.getElementById("box");
    if (box) box.classList.add("drag");
    ev.preventDefault();
  });
  document.addEventListener("dragleave", function () {
    const box = document.getElementById("box");
    if (box) box.classList.remove("drag");
  });
  document.addEventListener("drop", function (ev) {
    ev.preventDefault();
    const box = document.getElementById("box");
    if (box) box.classList.remove("drag");
    const files = (ev.dataTransfer && ev.dataTransfer.files) || [];
    for (let i = 0; i < files.length; i++) {
      if (/^image\//.test(files[i].type)) readImageFile(files[i]);
    }
  });

  window.addEventListener("message", function (ev) {
    const msg = ev.data || {};
    if (msg.type === "state") {
      const first = !S;
      S = msg.state;
      if (S.forceWelcome) ui.modal = "welcome1";
      else if (S.openModel) {
        syncConnector();
        ui.modal = "model";
      } else if (first && !S.onboardingDone && !ui.welcomeDismissed) ui.modal = "welcome1";
      if (first) syncConnector();
      render();
    } else if (msg.type === "live") {
      if (!S) return;
      S.live = msg.live;
      S.approvals = msg.approvals || [];
      S.questions = msg.questions || [];
      renderLive();
    } else if (msg.type === "models") {
      if (msg.provider === connProvider()) {
        ui.connector.models = msg.models || [];
        ui.connector.detectMsg = msg.error ? msg.error : "Found " + ui.connector.models.length + " model(s). Pick one in the Model field.";
        if (!ui.connector.model && ui.connector.models.length) ui.connector.model = ui.connector.models[0];
        render();
      }
    } else if (msg.type === "connectionTest") {
      ui.connector.test = { pending: !!msg.pending, ok: !!msg.ok, message: msg.message || "" };
      render();
    }
  });

  post({ type: "ready" });
})();
