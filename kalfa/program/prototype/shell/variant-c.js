// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// variant-c.js: "Line plus a live graph". The text is the truth and the graph is a view of it: while you type, a hand-drawn
// SVG graph above the line draws Flow.preview, with each mistake on the arrow or box that has it; on run the line's pane
// becomes the flow's pane in place, and you steer the run by clicking its boxes. Every word goes through window.Flow.
(function () {
  'use strict';

  const ME = '@owner';
  const AGENTS = ['@scout'];
  const PEOPLE = ['@owner', '@scout'];
  const SVGNS = 'http://www.w3.org/2000/svg';

  const STYLE = `
  .vc { --bg:#111113; --pane:#18191b; --sunk:#0c0d0e; --ink:#edeef0; --faint:#b0b4ba; --dim:#80838d; --line:#2b2d31;
    --accent:#9eb1ff; --run:#ffca16; --done:#71d083; --back:#ff9592; --warn:#ffca16; --wash:rgba(158,177,255,.055);
    --c-program:#b494ff; --c-step:#e08cf0; --c-input:#ffa359; --c-answer:#5ecc71; --c-flag:#ffb77a; --c-value:#4cccb9;
    --c-keyword:#ff678d; --c-op:#08c0ef; --c-punct:#8b8d98; --c-comment:#6f7177; --c-field:#ffcf8a; --c-type:#e08cf0;
    --c-job:#ffca16; --c-verb:#ff678d; --c-agent:#4cccb9; --c-text:#edeef0; --c-unknown:#ff9592;
    display:grid; grid-template-rows:44px minmax(0,1fr); background:var(--bg); color:var(--ink); font:14px/1.5 var(--sans); }
  .vc code, .vc .mono { font-family:var(--mono); font-variant-ligatures:none; font-size:12.5px; }
  .vc button, .vc select, .vc input[type=number], .vc input[type=text] { font:13px var(--sans); color:var(--ink); background:var(--pane); border:1px solid var(--line); border-radius:6px; padding:2px 9px; min-height:28px; cursor:pointer; }
  .vc input[type=text], .vc input[type=number] { cursor:text; }
  .vc button:hover:not(:disabled) { border-color:var(--dim); }
  .vc button:disabled { opacity:.4; cursor:default; }
  .vc button.primary { background:#26305a; border-color:#3d4a86; }
  .vc button.word { font:12.5px var(--mono); }
  .vc :focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .vc [hidden] { display:none !important; }
  .vc-top { display:flex; align-items:center; gap:8px; padding:0 14px; border-bottom:1px solid var(--line); background:var(--pane); }
  .vc-title { font-weight:600; }
  .vc-crumb { color:var(--faint); font-size:13px; margin-right:auto; display:flex; gap:8px; align-items:center; }
  .vc-crumb b { color:var(--ink); font-family:var(--mono); font-weight:500; }
  .vc-lbl { color:var(--faint); font-size:13px; }
  .vc-top label { display:flex; gap:6px; align-items:center; color:var(--faint); font-size:13px; }
  .vc-top input[type=number] { width:62px; }
  .vc-body { display:grid; grid-template-columns:minmax(0,1fr) 284px; min-height:0; }
  .vc-main { display:grid; grid-template-rows:auto minmax(0,1fr) auto; min-height:0; position:relative; }
  .vc-echo { grid-row:1; } .vc-graph { grid-row:2; } .vc-linepane, .vc-trace { grid-row:3; }
  .vc-echo { display:flex; align-items:center; gap:10px; padding:6px 14px; border-bottom:1px solid #2f3550; background:rgba(158,177,255,.09); }
  .vc-echo pre { margin:0; font:13px/1.5 var(--mono); white-space:pre; overflow:hidden; text-overflow:ellipsis; flex:1; font-variant-ligatures:none; }
  .vc-echo .ps { color:var(--dim); font:13px var(--mono); }
  .vc-echo .note { color:var(--faint); font-size:12.5px; white-space:nowrap; }
  .vc-graph { position:relative; overflow:hidden; min-height:0; background:radial-gradient(circle, #1d1f23 1px, transparent 1.2px) 0 0/22px 22px; }
  .vc.running .vc-graph { background-color:var(--wash); box-shadow:inset 0 0 0 1px #2f3550; }
  .vc.opening .vc-graph svg { animation:vc-open .45s ease-out; }
  @keyframes vc-open { from { opacity:.2; transform:translateY(40px) scale(.97); } to { opacity:1; transform:none; } }
  .vc-scroll { position:absolute; inset:0; overflow:auto; }
  .vc-graph svg { width:100%; height:100%; display:block; }
  .vc-empty { position:absolute; inset:0; display:grid; place-items:center; color:var(--faint); text-align:center; padding:40px; pointer-events:none; }
  .vc-empty div { max-width:470px; }
  .vc-loose { position:absolute; left:12px; top:10px; max-width:440px; background:rgba(24,25,27,.95); border:1px solid var(--line); border-left:3px solid var(--back); border-radius:8px; padding:6px 10px; font-size:12.5px; }
  .vc-loose.warning { border-left-color:var(--warn); }
  .vc-banner { position:absolute; left:50%; top:10px; transform:translateX(-50%); background:rgba(24,25,27,.95); border:1px solid #2f3550; border-radius:999px; padding:3px 14px; font-size:13px; white-space:nowrap; max-width:92%; overflow:hidden; text-overflow:ellipsis; }
  .vc-toasts { position:absolute; right:12px; top:46px; width:310px; display:flex; flex-direction:column; gap:6px; pointer-events:none; }
  .vc-toast { background:rgba(24,25,27,.96); border:1px solid var(--line); border-left:3px solid var(--accent); border-radius:6px; padding:4px 9px; font-size:12.5px; animation:vc-toast 6s forwards; }
  .vc-toast.awkward { border-left-color:var(--warn); }
  @keyframes vc-toast { 0% { opacity:0; transform:translateY(-6px); } 6% { opacity:1; transform:none; } 80% { opacity:1; } 100% { opacity:0; } }
  .vc-badge { display:inline-block; font:600 11px/1.4 var(--sans); text-transform:lowercase; border:1px solid currentColor; border-radius:4px; padding:0 5px; margin-right:6px; vertical-align:1px; }
  .vc-badge.error, .vc-badge.unrouted, .vc-badge.stopped, .vc-badge.crashed, .vc-badge.refused { color:var(--back); }
  .vc-badge.warning, .vc-badge.late, .vc-badge.awkward, .vc-badge.held { color:var(--warn); }
  .vc-badge.note, .vc-badge.dropped, .vc-badge.idle { color:var(--faint); }
  .vc-badge.routed, .vc-badge.done, .vc-badge.ok, .vc-badge.answered, .vc-badge.saved { color:var(--done); }
  .vc-badge.running, .vc-badge.working { color:var(--run); }
  .vc-badge.waiting { color:var(--accent); }

  /* the graph, drawn by hand */
  .vc svg text { font:12px var(--sans); fill:var(--ink); }
  .vc svg .mono { font-family:var(--mono); font-size:12px; }
  .vc svg .small { font-size:11px; fill:var(--faint); }
  .vc svg .small.mono { font-size:11px; }
  .vc svg .nm { font:600 13px var(--mono); fill:var(--c-step); }
  .vc svg .pg { fill:var(--c-program); font-family:var(--mono); font-size:12px; }
  .vc svg .ver { fill:var(--dim); font-size:11px; }
  .vc svg .ans { fill:var(--c-answer); font-family:var(--mono); font-size:12px; font-weight:600; }
  .vc svg .err { fill:var(--back); }
  .vc svg .wrn { fill:var(--warn); }
  .vc svg .okc { fill:var(--done); }
  .vc svg .acc { fill:var(--accent); }
  .vc .nd { cursor:pointer; }
  .vc .nd .box { fill:var(--pane); stroke:#3a3d44; stroke-width:1.2; }
  .vc .nd.k-end .box { fill:#1d1f23; }
  .vc .nd.k-ghost .box { fill:transparent; stroke:var(--back); stroke-dasharray:5 4; }
  .vc .nd.has-error .box { stroke:var(--back); stroke-width:1.6; }
  .vc .nd.has-warning .box { stroke:var(--warn); stroke-dasharray:2 3; }
  .vc .nd.hot .box, .vc .nd:focus-visible .box { stroke:var(--accent); stroke-width:2.4; stroke-dasharray:none; }
  .vc .nd:focus-visible, .vc .ed:focus-visible, .vc .stub:focus-visible { outline:none; }
  .vc .nd.s-working .box { stroke:var(--run); stroke-width:2; animation:vc-pulse 1.1s ease-in-out infinite; }
  .vc .nd.s-waiting .box { stroke:var(--accent); stroke-width:2; stroke-dasharray:6 3; }
  .vc .nd.s-answered .box { stroke:var(--done); }
  .vc .nd.s-stopped .box { stroke:#4a4d55; fill:#141517; }
  .vc .nd.s-crashed .box { stroke:var(--back); stroke-width:2.2; fill:#2a1517; }
  .vc .nd.reached .box { fill:#1f3325; stroke:var(--done); stroke-width:2.4; }
  .vc .nd.reached.k-stopped .box { fill:#331f20; stroke:var(--back); }
  .vc .nd.picked .box { stroke:var(--accent); stroke-width:2.8; }
  .vc .nd.flash .box { animation:vc-flash .8s ease-out; }
  @keyframes vc-pulse { 50% { stroke-opacity:.35; } }
  @keyframes vc-flash { 0% { fill:#33406e; } 100% { fill:var(--pane); } }
  .vc .ed { cursor:pointer; }
  .vc .ed .hit { stroke:transparent; stroke-width:14; fill:none; }
  .vc .ed .ln { stroke:#6b6f79; stroke-width:1.6; fill:none; }
  .vc .ed.st-warn .ln { stroke:var(--warn); stroke-dasharray:2 4; }
  .vc .ed.st-error .ln { stroke:var(--back); stroke-dasharray:7 4; stroke-width:1.8; }
  .vc .ed.loop .ln { stroke:var(--back); stroke-dasharray:10 3 2 3; }
  .vc .ed.k-member .ln { stroke-dasharray:1 4; stroke-linecap:round; stroke-width:2; }
  .vc .ed.k-pipe .ln { stroke:var(--c-op); }
  .vc .ed.held .ln { stroke:var(--warn); stroke-dasharray:3 3; }
  .vc .ed.spent .ln { stroke-opacity:.45; }
  .vc .ed.hot .ln, .vc .ed:focus-visible .ln { stroke:var(--accent); stroke-width:2.6; }
  .vc .ed.fire .ln { stroke:var(--done); stroke-width:3.2; stroke-dasharray:none; stroke-opacity:1; }
  .vc .lbl .bg { fill:rgba(17,17,19,.92); stroke:#2b2d31; rx:4; }
  .vc .ed.hot .lbl .bg, .vc .ed:focus-visible .lbl .bg { stroke:var(--accent); }
  .vc .ed.fire .lbl .bg { stroke:var(--done); }
  .vc .stub { cursor:pointer; }
  .vc .stub line { stroke:var(--back); stroke-width:1.6; stroke-dasharray:3 3; }
  .vc .stub circle { fill:var(--bg); stroke:var(--back); stroke-width:1.6; }
  .vc .stub.hot line, .vc .stub:focus-visible line, .vc .stub.hot circle { stroke:var(--accent); }
  .vc .frame rect { fill:rgba(158,177,255,.03); stroke:#3d4a86; stroke-dasharray:6 4; }
  .vc .frame.hot rect { stroke:var(--accent); }
  .vc .dot { fill:var(--done); }
  .vc .pend circle { fill:var(--accent); stroke:var(--bg); stroke-width:2; }
  .vc .ghost { animation:vc-ghost 3.6s ease-in forwards; pointer-events:none; }
  @keyframes vc-ghost { 0% { opacity:0; transform:translateY(4px); } 10% { opacity:1; transform:none; } 65% { opacity:1; } 100% { opacity:0; transform:translate(10px,-16px); } }
  @media (prefers-reduced-motion: reduce) { .vc *, .vc { animation:none !important; transition:none !important; } }

  /* the card: what a thing is, on hover; a step's inputs as words, on click while running */
  .vc-card { position:absolute; z-index:5; width:400px; max-height:calc(100% - 16px); overflow:auto; background:#1a1b1e; border:1px solid #3a3d44; border-radius:10px; box-shadow:0 12px 32px rgba(0,0,0,.5); padding:9px 12px 10px; font-size:13px; }
  .vc-card .ch { display:flex; gap:8px; align-items:flex-start; }
  .vc-card h3 { margin:0 0 4px; font-size:13.5px; font-weight:600; display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; flex:1; }
  .vc-card .x { min-height:22px; padding:0 7px; font-size:12px; }
  .vc-card p { margin:3px 0; }
  .vc-card .dim { color:var(--faint); }
  .vc-card .sec { margin-top:8px; color:var(--faint); font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; }
  .vc-card .words { display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin:4px 0; }
  .vc-card .res { margin-top:6px; }
  .vc-card .res.bad { color:var(--back); }
  .vc-card .res.ok { color:var(--done); }
  .vc-card pre.src { margin:4px 0; font:12px/1.45 var(--mono); white-space:pre-wrap; color:var(--faint); background:var(--sunk); border-radius:5px; padding:3px 6px; }
  .vc-diag { border-left:2px solid var(--line); padding:1px 0 3px 9px; margin:5px 0; }
  .vc-diag.error { border-color:var(--back); }
  .vc-diag.warning { border-color:var(--warn); }
  .vc-diag .hint { color:var(--faint); }
  .vc-diag .code { color:var(--dim); font-size:11.5px; }
  .vc-diag button { margin-left:6px; min-height:22px; padding:0 7px; font-size:12px; }

  /* the line */
  .vc-linepane { border-top:1px solid var(--line); background:var(--pane); padding:8px 14px 8px; display:grid; gap:5px; position:relative; }
  .vc-linehead { display:flex; gap:10px; align-items:baseline; font-size:12.5px; color:var(--faint); }
  .vc-linehead b { color:var(--ink); font-weight:600; font-size:13px; }
  .vc-ed { display:flex; gap:10px; background:var(--sunk); border:1px solid var(--line); border-radius:8px; padding:6px 10px; max-height:150px; overflow:auto; }
  .vc-ed:focus-within { border-color:#3d4a86; }
  .vc-gutter { color:var(--accent); font:13px/1.55 var(--mono); white-space:pre; user-select:none; }
  .vc-editor { position:relative; flex:1; }
  .vc-editor pre, .vc-editor textarea { margin:0; padding:0; border:0; font:13px/1.55 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; font-variant-ligatures:none; tab-size:2; letter-spacing:0; }
  .vc-editor pre { min-height:1.55em; color:var(--ink); }
  .vc-editor textarea { position:absolute; inset:0; width:100%; height:100%; resize:none; overflow:hidden; background:transparent; color:transparent; caret-color:var(--ink); outline:none; }
  .vc-editor textarea::selection { background:rgba(158,177,255,.35); color:transparent; }
  .vc-editor .hot { background:rgba(158,177,255,.22); border-radius:2px; box-shadow:0 1px 0 var(--accent); }
  .vc-here { font-size:12.5px; color:var(--faint); min-height:1.4em; }
  .vc-status { display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:13px; }
  .vc-status .dim { color:var(--faint); }
  .vc-status input[type=text] { width:90px; font:12.5px var(--mono); }
  .vc-status .vc-diag { flex-basis:100%; }
  .vc-diags { max-height:84px; overflow:auto; font-size:12.5px; }
  .vc-diags .vc-diag { margin:2px 0; }
  .vc-diags .vc-diag:hover { background:#1f2125; }
  .vc-menu { position:absolute; left:14px; right:14px; bottom:calc(100% - 4px); z-index:6; border:1px solid #3a3d44; border-radius:8px; background:#1a1b1e; max-height:300px; overflow:auto; box-shadow:0 -8px 24px rgba(0,0,0,.45); }
  .vc-menu.inline { position:static; box-shadow:none; max-height:180px; margin-top:4px; }
  .vc-menu .head { padding:4px 10px; font-size:12px; color:var(--faint); border-bottom:1px solid var(--line); }
  .vc-mi { display:grid; grid-template-columns:minmax(110px,auto) minmax(0,1fr) auto; gap:2px 12px; padding:3px 10px; cursor:pointer; align-items:baseline; }
  .vc-mi[aria-selected=true] { background:#22252d; box-shadow:inset 2px 0 0 var(--accent); }
  .vc-mi .lab { font:12.5px var(--mono); }
  .vc-mi .det { font:11.5px var(--mono); color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .vc-mi .note { grid-column:1 / -1; font-size:12px; color:var(--faint); }
  .vc-mi .fit { font:600 11px var(--sans); border:1px solid currentColor; border-radius:4px; padding:0 5px; }
  .vc-mi .fit.fits { color:var(--done); } .vc-mi .fit.warn { color:var(--warn); } .vc-mi .fit.map { color:var(--accent); }
  .vc-mini { background:var(--sunk); border:1px solid var(--line); border-radius:6px; padding:4px 8px; margin-top:4px; }
  .vc-mini:focus-within { border-color:#3d4a86; }
  .r-program { color:var(--c-program); } .r-step { color:var(--c-step); } .r-input { color:var(--c-input); } .r-answer { color:var(--c-answer); }
  .r-flag { color:var(--c-flag); } .r-value { color:var(--c-value); } .r-keyword { color:var(--c-keyword); } .r-op { color:var(--c-op); }
  .r-punct { color:var(--c-punct); } .r-comment { color:var(--c-comment); font-style:italic; } .r-field { color:var(--c-field); } .r-type { color:var(--c-type); }
  .r-job { color:var(--c-job); } .r-verb { color:var(--c-verb); font-weight:600; } .r-agent { color:var(--c-agent); } .r-text { color:var(--c-text); }
  .r-unknown { color:var(--c-unknown); text-decoration:underline wavy var(--c-unknown); text-underline-offset:3px; }
  .e-error { text-decoration:underline wavy var(--back); text-underline-offset:3px; }
  .e-warning { text-decoration:underline dotted var(--warn); text-underline-offset:3px; }

  /* the trace under a run */
  .vc-trace { border-top:1px solid #2f3550; background:var(--pane); height:140px; display:grid; grid-template-rows:auto minmax(0,1fr); }
  .vc-trace .head { display:flex; gap:10px; align-items:center; padding:4px 14px; font-size:12.5px; color:var(--faint); border-bottom:1px solid var(--line); }
  .vc-trace .head b { color:var(--ink); font-weight:600; }
  .vc-trace ol { list-style:none; margin:0; padding:2px 14px 6px; overflow:auto; font-size:12.5px; }
  .vc-trace li { display:grid; grid-template-columns:30px 1fr; gap:8px; padding:1px 0; }
  .vc-trace li .t { color:var(--dim); font:11.5px var(--mono); text-align:right; }
  .vc-trace li.dim { color:var(--dim); }
  .vc-trace li.fresh { background:rgba(158,177,255,.08); }

  /* the side rail */
  .vc-rail { border-left:1px solid var(--line); background:var(--pane); overflow-y:auto; overflow-x:hidden; padding:10px 12px 70px; font-size:13px; min-height:0; }
  .vc-rail h4 { margin:14px 0 5px; font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--faint); font-weight:600; }
  .vc-rail > div > h4:first-child { margin-top:0; }
  .vc-rail .btns { display:flex; flex-direction:column; gap:5px; }
  .vc-rail .btns button { text-align:left; }
  .vc-rail .btns button small { display:block; color:var(--faint); font:11.5px/1.35 var(--sans); }
  .vc-rail .note { color:var(--faint); font-size:12.5px; margin:3px 0; }
  .vc-rail .row { display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; margin:2px 0; }
  .vc-rail table { border-collapse:collapse; width:100%; font-size:12px; }
  .vc-rail th { text-align:left; font-weight:600; color:var(--faint); padding:1px 6px 1px 0; border-bottom:1px solid var(--line); }
  .vc-rail td { padding:1px 6px 1px 0; vertical-align:top; }
  .vc-rail details { margin-top:12px; }
  .vc-rail details pre { font:11px/1.4 var(--mono); white-space:pre-wrap; color:var(--faint); }
  .vc-rail .legend div { display:grid; grid-template-columns:54px 1fr; gap:8px; align-items:center; margin:3px 0; font-size:12.5px; }
  .vc-rail .legend svg { width:54px; height:18px; }
  `;

  const TEMPLATE = `
  <div class="vc-top">
    <span class="vc-title">fabsh</span>
    <span class="vc-crumb" data-crumb></span>
    <span class="vc-lbl">clock</span>
    <button type="button" data-act="play" aria-pressed="true">pause</button>
    <button type="button" data-act="step" title="one tick for every run">step</button>
    <select data-act="speed" aria-label="clock speed"><option value="1100">slow</option><option value="550" selected>normal</option><option value="180">fast</option></select>
    <label>seed <input type="number" data-act="seed" value="42" aria-label="seed for new runs"></label>
  </div>
  <div class="vc-body">
    <div class="vc-main">
      <div class="vc-echo" hidden>
        <span class="ps" aria-hidden="true">fabsh$</span><pre data-echo></pre>
        <span class="note">opened in place of the line; fabsh is under it</span>
        <button type="button" data-act="stop" class="word"></button>
        <button type="button" data-act="back">back to the line</button>
      </div>
      <div class="vc-graph">
        <div class="vc-scroll" data-scroll><svg data-svg role="group" aria-label="the graph of the line"></svg></div>
        <div class="vc-empty" data-empty></div>
        <div class="vc-loose" data-loose hidden></div>
        <div class="vc-banner" data-banner hidden></div>
        <div class="vc-toasts" data-toasts aria-live="polite"></div>
        <div class="vc-card" data-card hidden></div>
      </div>
      <section class="vc-linepane" aria-label="the line">
        <div class="vc-menu" role="listbox" aria-label="completions" hidden></div>
        <div class="vc-linehead"><b>the line</b><span>Tab completes. Enter runs a clean line, or starts a new line while a <code>{</code> is open. Hover the line or the graph to find one in the other.</span></div>
        <div class="vc-ed">
          <div class="vc-gutter" aria-hidden="true">fabsh$</div>
          <div class="vc-editor">
            <pre class="vc-hl" aria-hidden="true"></pre>
            <textarea class="vc-input" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="fabsh line" aria-describedby="vc-status"></textarea>
          </div>
        </div>
        <div class="vc-here" data-here></div>
        <div class="vc-status" id="vc-status" aria-live="polite"></div>
        <div class="vc-diags" data-diags></div>
      </section>
      <section class="vc-trace" aria-label="trace" hidden>
        <div class="head"><b data-tracehead>trace</b><span>every event of the run, newest at the bottom</span></div>
        <ol data-trace></ol>
      </section>
    </div>
    <aside class="vc-rail" aria-label="side rail"><div data-rail-static></div><div data-rail-state></div></aside>
  </div>`;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** fabsh's sentences are sans; a `name` inside one is mono. */
  const prose = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];

  /** A diagnostic code in a few plain words, for the label on the graph. The full message is in the card. */
  const SHORT = {
    'route-does-not-fit': 'does not fit', 'brand-unchecked': 'brand not checked', 'answer-not-routed': 'no route',
    'cycle-without-cap': 'loop with no max', 'unknown-program': 'no such program', 'unknown-input': 'no such input',
    'unknown-answer': 'no such answer', 'unknown-step': 'no such step', 'unknown-flag': 'no such flag',
    'unknown-field': 'no such field', 'unknown-arg': 'no such arg', 'unknown-type': 'no such type',
    'reply-not-routable': 'only the asked person sends this', 'gate-member-routed': 'the gate takes this answer',
    'pipe-ambiguous': 'the pipe is unclear', 'arg-does-not-fit': 'value does not fit', 'arg-unchecked': 'checked when it arrives',
    'missing-arg': 'missing a value', 'answer-routed-twice': 'routed twice', 'duplicate-step': 'name used twice',
    'by-twice': 'by twice', 'key-unbranded': 'key has no brand', 'within-on-end': 'within on an end',
    'gate-field-clash': 'fields clash', 'map-twice': 'mapped twice', 'map-list-kinds': 'list kinds differ', syntax: 'cannot read this',
  };

  const SLOT_SAYS = {
    start: 'a program, a word of the shell, or a run', statement: 'a program, or a word that starts a line', program: 'programs',
    target: 'inputs this answer fits, best first', 'target-input': 'inputs of that step this answer fits, best first',
    answer: 'answers with no route yet', flag: 'flags this program takes', 'flag-value': 'values that fit this flag',
    'map-field': 'fields the input needs', 'map-value': 'fields of the answer that fit, best first',
    'key-field': 'fields of the answer to key rounds by', 'job-step': 'steps of this run', 'job-input': 'inputs you can send by hand',
    'send-field': 'fields of this input', reply: 'your answer', job: 'runs', type: 'types', 'route-mod': 'what comes after an answer',
  };

  const INJECT_SAYS = {
    'ci-rerun': 'CI reruns', 'repeat-push': 'the same push twice', 'late-approval': 'a late approval',
    'person-away': 'the person is away', 'host-restart': 'the host restarts', 'step-crash': 'a step crashes',
  };

  // ── layout: a layered graph drawn top to bottom, loops up the right side, long jumps down the left ──
  const SIZE = { step: [184, 60], gate: [184, 60], end: [104, 34], ghost: [138, 46] };
  const RUN_H = { step: 78, gate: 78 };
  const GAPX = 54;
  const GAPY = 62;
  const MIN_SCALE = 0.76; // below this the graph scrolls instead of shrinking further

  /** About how wide an edge's label is drawn, to keep lanes clear of it. The drawing measures the real one. */
  const labelWidth = (e) => {
    const details = [e.kind === 'member' ? `into gate ${e.to}` : '', e.targets ? `to ${e.targets.join(' & ')}` : e.input ? `to ${e.to}.${e.input}` : '', e.by ? `by ${e.by}` : '', e.max != null ? `max ${e.max}` : '', e.within ? `within ${e.within}` : ''].filter(Boolean).join(', ');
    const chars = Math.max(e.answer.length + (e.kind === 'pipe' ? 10 : 0), Math.min(36, details.length), e.map ? Math.min(36, e.map.length + 5) : 0, e.loop ? 28 : 0, (e.diags || []).length ? 30 : 0, e.max != null ? 24 : 0);
    return chars * 6.6 + 8;
  };

  function layout(model, running) {
    const nodes = model.nodes.map((n, order) => {
      const [w, h0] = SIZE[n.kind] || SIZE.step;
      return { ...n, w, h: running && RUN_H[n.kind] ? RUN_H[n.kind] : h0, x: 0, y: 0, rank: 0, order, stubs: [] };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges = model.edges.map((e) => ({ ...e }));
    const outs = new Map(nodes.map((n) => [n.id, []]));
    const ins = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) { outs.get(e.from).push(e); ins.get(e.to).push(e); }

    // Back edges: a depth-first walk from the steps that start (they name no input), then the rest in line order.
    const mark = new Map();
    const dfs = (id) => {
      mark.set(id, 1);
      for (const e of outs.get(id)) {
        const m = mark.get(e.to);
        if (m === 1) e.back = true;
        else if (!m) dfs(e.to);
      }
      mark.set(id, 2);
    };
    const startsFirst = (n) => (n.kind === 'step' && !n.input ? 0 : 1);
    for (const n of [...nodes].sort((a, b) => startsFirst(a) - startsFirst(b) || a.order - b.order)) if (!mark.get(n.id) && n.kind !== 'end') dfs(n.id);
    for (const n of nodes) if (!mark.get(n.id)) dfs(n.id);

    for (let k = 0; k < nodes.length; k++) {
      for (const e of edges) {
        if (e.back || e.from === e.to) continue;
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (b.rank < a.rank + 1) b.rank = a.rank + 1;
      }
    }
    const top = Math.max(0, ...nodes.filter((n) => n.kind !== 'end').map((n) => n.rank));
    for (const n of nodes) if (n.kind === 'end') n.rank = top + 1;

    const layers = [];
    for (const n of nodes) (layers[n.rank] = layers[n.rank] || []).push(n);
    let y = 0;
    for (let r = 0; r < layers.length; r++) {
      const L = layers[r] || [];
      if (!L.length) continue;
      const bary = (n) => {
        const ps = ins.get(n.id).filter((e) => byId.get(e.from).rank < r).map((e) => byId.get(e.from));
        return ps.length ? ps.reduce((s, p) => s + p.x + p.w / 2, 0) / ps.length : 0;
      };
      if (r > 0) L.sort((a, b) => bary(a) - bary(b) || a.order - b.order);
      const total = L.reduce((s, n) => s + n.w, 0) + GAPX * (L.length - 1);
      let x = -total / 2;
      const hMax = Math.max(...L.map((n) => n.h));
      for (const n of L) { n.x = x; n.y = y + (hMax - n.h) / 2; x += n.w + GAPX; }
      y += hMax + GAPY;
    }

    for (const e of edges) {
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      e.shape = b.rank <= a.rank ? 'back' : b.rank - a.rank === 1 ? 'direct' : 'long';
    }
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x + n.w));

    // One label per route: an answer sent to several inputs with `&` is labeled once, naming each target.
    const groups = new Map();
    for (const e of edges) {
      const k = `${e.from}.${e.answer}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    for (const g of groups.values()) {
      if (g.length < 2 || g.some((e) => (e.diags || []).length || e.shape !== g[0].shape)) continue;
      g[0].targets = g.map((e) => (e.input ? `${e.to}.${e.input}` : e.to));
      for (const e of g.slice(1)) e.nolabel = true;
    }

    // Ports: where each edge leaves and enters a box. Stubs share the bottom with the direct edges, on its right end.
    const spread = (setters, from, len) => setters.forEach((set, i) => set(from + (len * (i + 1)) / (setters.length + 1)));
    for (const n of nodes) {
      n.stubs = (n.open || []).map((answer) => ({ answer, x: 0, y: 0 }));
      const downs = outs.get(n.id).filter((e) => e.shape === 'direct').sort((p, q) => byId.get(p.to).x - byId.get(q.to).x);
      n.downs = downs;
      spread([...downs.map((e) => (v) => { e.sx = v; e.sy = n.y + n.h; }), ...n.stubs.map((s) => (v) => { s.x = v; s.y = n.y + n.h; })], n.x, n.w);
      const ups = ins.get(n.id).filter((e) => e.shape === 'direct').sort((p, q) => byId.get(p.from).x - byId.get(q.from).x);
      spread(ups.map((e) => (v) => { e.tx = v; e.ty = n.y; }), n.x, n.w);
      spread([
        ...outs.get(n.id).filter((e) => e.shape === 'long').map((e) => (v) => { e.sx = n.x; e.sy = v; }),
        ...ins.get(n.id).filter((e) => e.shape === 'long').map((e) => (v) => { e.tx = n.x; e.ty = v; }),
      ], n.y, n.h);
      spread([
        ...outs.get(n.id).filter((e) => e.shape === 'back').map((e) => (v) => { e.sx = n.x + n.w; e.sy = v; }),
        ...ins.get(n.id).filter((e) => e.shape === 'back').map((e) => (v) => { e.tx = n.x + n.w; e.ty = v; }),
      ], n.y, n.h);
    }

    // Direct edges first: their labels sit beside the curve, spread along it, on the side the curve leaves from.
    let lx = minX;
    let rx = maxX;
    for (const n of nodes) {
      const labeled = n.downs.filter((e) => !e.nolabel);
      for (const e of n.downs) {
        const k = Math.max(16, (e.ty - e.sy) / 2);
        e.d = `M${e.sx},${e.sy} C${e.sx},${e.sy + k} ${e.tx},${e.ty - k} ${e.tx},${e.ty - 2}`;
        const i = labeled.indexOf(e);
        const t = labeled.length > 1 ? 0.28 + (0.44 * i) / (labeled.length - 1) : 0.5;
        const u = 1 - t;
        const left = labeled.length > 1 && e.sx < n.x + n.w / 2 - 1; // left of the middle: the label goes on the left
        e.lx = u * u * u * e.sx + 3 * u * u * t * e.sx + 3 * u * t * t * e.tx + t * t * t * e.tx + (left ? -8 : 8);
        e.ly = u * u * u * e.sy + 3 * u * u * t * (e.sy + k) + 3 * u * t * t * (e.ty - k) + t * t * t * e.ty;
        e.anchor = left ? 'end' : 'start';
        if (!e.nolabel) {
          const wd = labelWidth(e);
          if (left) lx = Math.min(lx, e.lx - wd); else rx = Math.max(rx, e.lx + wd);
        }
      }
    }

    // Then the lanes, outside everything drawn so far: loops up the right, long jumps down the left.
    const span = (e) => Math.abs(byId.get(e.to).y - byId.get(e.from).y);
    const leftBase = Math.min(minX, lx) - 30;
    const rightBase = Math.max(maxX, rx) + 30;
    edges.filter((e) => e.shape === 'long').sort((p, q) => span(p) - span(q)).forEach((e, k) => { e.lane = leftBase - k * 22; });
    edges.filter((e) => e.shape === 'back').sort((p, q) => span(p) - span(q)).forEach((e, k) => { e.lane = rightBase + k * 22; });
    for (const e of edges) {
      if (e.shape === 'direct') continue;
      const L = e.lane;
      const side = e.shape === 'back' ? -1 : 1; // +1 when the lane is on the left
      const dy = e.ty >= e.sy ? 1 : -1;
      const r = Math.max(2, Math.min(9, Math.abs(e.ty - e.sy) / 2));
      const endX = e.tx + (side === 1 ? -2 : 2);
      e.d = `M${e.sx},${e.sy} H${L + side * r} Q${L},${e.sy} ${L},${e.sy + dy * r} V${e.ty - dy * r} Q${L},${e.ty} ${L + side * r},${e.ty} H${endX}`;
      e.lx = L + (side === 1 ? -7 : 7);
      e.ly = (e.sy + e.ty) / 2;
      e.anchor = side === 1 ? 'end' : 'start';
      if (side === 1) lx = Math.min(lx, L - labelWidth(e) - 10); else rx = Math.max(rx, L + labelWidth(e) + 10);
    }
    const bottom = Math.max(...nodes.map((n) => n.y + n.h + (n.stubs.length ? 44 : 0) + (n.kind === 'end' ? 20 : 0)));
    return { nodes, byId, edges, bottom, box: { x: lx - 24, y: -30, w: rx - lx + 48, h: bottom + 60 } };
  }

  function mount(root, Flow) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.appendChild(style);
    root.classList.add('vc');
    root.innerHTML = TEMPLATE;
    const $ = (s) => root.querySelector(s);
    const svg = $('[data-svg]');
    const graph = $('.vc-graph');
    const card = $('[data-card]');
    const input = $('.vc-input');
    const hl = $('.vc-hl');
    const gutter = $('.vc-gutter');
    const statusEl = $('.vc-status');
    const diagsEl = $('[data-diags]');
    const hereEl = $('[data-here]');
    const menu = $('.vc-menu');
    const railStatic = $('[data-rail-static]');
    const railState = $('[data-rail-state]');
    const traceEl = $('[data-trace]');
    const scroller = $('[data-scroll]');
    const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const sel = (key) => `[data-k="${CSS.escape(key)}"]`;

    // ── the shell's own state ──
    const jobs = new Map(); // name -> { run, unsub, line, model }
    let open = null; // the run whose pane covers the line, or null while writing
    let playing = true;
    let speed = 550;
    let model = null; // what the graph draws now
    let geo = null;
    let hot = null; // the graph key under the pointer or the caret
    let pinned = null; // the key of a card that stays open
    let cardKey = null; // the key the card shows now
    let parts = {}; // the step card's parts as last drawn, so a tick only redraws what changed
    let cardLine = null;
    let lastScript = null; // the last clean line that takes args, for a typed `save`
    const saved = [];
    let saveName = 'land';
    let flash = null; // a sentence for the status row, kept until the line changes
    let liveTimer = 0;
    let resizeT = 0;
    let railSig = null;
    let railDetailsOpen = false;
    const timers = new Set();
    const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

    const env = () => ({ jobs: Object.fromEntries([...jobs].map(([n, j]) => [n, j.run])), agents: AGENTS, people: PEOPLE, me: ME });

    // ── the model: preview, spans and diagnostics, joined ──
    const buildModel = (text, frame) => {
      const p = Flow.preview(text);
      const sp = Flow.spans(text);
      const nodes = p.nodes.map((n) => ({ ...n, spans: sp.nodes[n.id] || [], diags: [] }));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = p.edges.map((e, i) => ({ ...e, i, spans: sp.edges[i] || [], diags: [] }));
      for (const e of edges) {
        for (const id of [e.from, e.to]) {
          if (ids.has(id)) continue;
          ids.add(id);
          nodes.push({ id, kind: 'ghost', label: id, known: false, spans: [], diags: [], open: [] });
        }
      }
      // Each diagnostic sits on the smallest arrow or box whose text it touches; the rest are about the line.
      const loose = [];
      for (const d of p.diagnostics) {
        const r = [d.from, Math.max(d.to, d.from + 1)];
        let best = null;
        let bestLen = Infinity;
        if (!d.whole) {
          for (const e of edges) for (const s of e.spans) if (overlaps(s, r) && s[1] - s[0] < bestLen) { best = e; bestLen = s[1] - s[0]; }
          if (!best) for (const n of nodes) for (const s of n.spans) if (n.kind !== 'end' && overlaps(s, r) && s[1] - s[0] < bestLen) { best = n; bestLen = s[1] - s[0]; }
        }
        if (best) best.diags.push(d); else loose.push(d);
      }
      return { text, nodes, edges, loose, frame: frame || null };
    };

    /** A lone call of a saved script draws the script inside a frame, so `land --ticket 7 as t7` shows what will run. */
    const modelForLine = (text) => {
      if (!text.trim()) return null;
      const c = Flow.check(text, env());
      if (c.kind !== 'flow') return { shell: c, text };
      const p = Flow.preview(text);
      const only = p.nodes.length === 1 && p.nodes[0].kind === 'step' ? p.nodes[0] : null;
      const d = only && only.known ? Flow.describe(only.program) : null;
      if (d && d.script) {
        const inner = buildModel(d.script, { label: `${only.id} runs ${only.program}, a script you saved. Inside it:`, spans: [[0, text.length]] });
        inner.loose = p.diagnostics;
        inner.outer = text;
        return inner;
      }
      return buildModel(text);
    };

    // ── drawing the graph ──
    const nodeKey = (id) => `n:${id}`;
    const textLines = (x, y, lines, anchor) => lines.map((l, k) => `<text x="${x}" y="${y + k * 14}" text-anchor="${anchor}" class="${l.cls || ''}">${l.html}</text>`).join('');

    const edgeLines = (e, run) => {
      const lines = [{ html: `<tspan class="ans">${esc(e.answer)}</tspan>${e.kind === 'pipe' ? '<tspan class="small" dx="6">by a pipe</tspan>' : ''}` }];
      const bits = [];
      if (e.kind === 'member') bits.push(`into gate ${e.to}`);
      if (e.targets) bits.push(`to ${e.targets.join(' & ')}`);
      else if (e.input) bits.push(`to ${e.to}.${e.input}`);
      if (e.by) bits.push(`by ${e.by}`);
      const cap = run && run.cap;
      if (e.max != null && !cap) bits.push(`max ${e.max}`);
      if (e.within) bits.push(`within ${e.within}`);
      if (bits.length) lines.push({ html: esc(cut(bits.join(', '), 36)), cls: 'small' });
      if (e.map) lines.push({ html: esc(cut(`with ${e.map}`, 36)), cls: 'small mono' });
      if (cap) lines.push({ html: esc(`max ${cap.max}: ${cap.used} used, ${cap.left} left`), cls: cap.left ? 'small' : 'small wrn' });
      if (e.loop) lines.push({ html: 'error: in a loop with no max', cls: 'err' });
      const errs = e.diags.filter((d) => d.severity === 'error' && !(e.loop && d.code === 'cycle-without-cap'));
      const warns = e.diags.filter((d) => d.severity === 'warning');
      if (errs.length) lines.push({ html: esc(`error: ${SHORT[errs[0].code] || errs[0].code}${errs.length > 1 ? `, and ${errs.length - 1} more` : ''}`), cls: 'err' });
      if (warns.length) lines.push({ html: esc(`warning: ${SHORT[warns[0].code] || warns[0].code}`), cls: 'wrn' });
      if (run && run.held) lines.push({ html: esc(cut(`held: ${run.held}`, 44)), cls: 'wrn' });
      if (run && run.counts) lines.push({ html: esc(run.counts), cls: 'small' });
      return lines;
    };

    const labelSvg = (e, run) => {
      if (e.nolabel) return '<g class="lbl"></g>';
      const lines = edgeLines(e, run);
      const y0 = e.ly - ((lines.length - 1) * 14) / 2 + 4;
      return `<g class="lbl"><rect class="bg"/>${textLines(e.lx, y0, lines, e.anchor)}</g>`;
    };

    const fitLabels = (scope) => {
      for (const g of scope.querySelectorAll('.lbl')) {
        const ts = g.querySelectorAll('text');
        if (!ts.length || !ts[0].getBBox) continue;
        let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
        for (const t of ts) { const b = t.getBBox(); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height); }
        const r = g.querySelector('.bg');
        r.setAttribute('x', x0 - 4); r.setAttribute('y', y0 - 2); r.setAttribute('width', x1 - x0 + 8); r.setAttribute('height', y1 - y0 + 4);
      }
    };

    const stepVersion = (n) => { const d = n.known && n.program ? Flow.describe(n.program) : null; return d ? d.version : ''; };

    const nodeAria = (n) => {
      if (n.kind === 'end') return `end ${n.id}`;
      if (n.kind === 'ghost') return `step ${n.id}, which the line names but never makes`;
      const errs = n.diags.length ? `, ${n.diags.length} ${n.diags.length === 1 ? 'problem' : 'problems'}` : '';
      if (n.kind === 'gate') return `gate ${n.id}, all of ${(n.members || []).join(', ')}${errs}`;
      return `step ${n.id}, runs ${n.program}${errs}${(n.open || []).length ? `, no route for ${n.open.join(', ')}` : ''}`;
    };
    const edgeAria = (e) => `route ${e.from}.${e.answer} to ${e.to}${e.input ? '.' + e.input : ''}${e.status !== 'ok' ? `, ${e.status === 'warn' ? 'warning' : 'error'}` : ''}${e.loop ? ', in a loop with no max' : ''}`;

    const nodeSvg = (n, running) => {
      const sev = n.diags.some((d) => d.severity === 'error') ? 'error' : n.diags.some((d) => d.severity === 'warning') ? 'warning' : null;
      const head = `<g class="nd k-${n.kind}${n.kind === 'end' ? ' k-' + esc(n.id) : ''}${sev ? ' has-' + sev : ''}" data-k="${esc(nodeKey(n.id))}" transform="translate(${n.x},${n.y})" tabindex="0" role="button" aria-label="${esc(nodeAria(n))}">`;
      if (n.kind === 'end') {
        return `${head}<rect class="box" width="${n.w}" height="${n.h}" rx="${n.h / 2}"/><text x="${n.w / 2}" y="${n.h / 2 + 4}" text-anchor="middle" class="mono ${n.id === 'done' ? 'okc' : 'err'}">${esc(n.id)}</text><text class="t-end small" x="${n.w / 2}" y="${n.h + 15}" text-anchor="middle"></text></g>`;
      }
      if (n.kind === 'ghost') {
        return `${head}<rect class="box" width="${n.w}" height="${n.h}" rx="8"/><text x="12" y="19"><tspan class="nm">${esc(n.id)}</tspan></text><text x="12" y="36" class="err">error: no such step</text></g>`;
      }
      const flag = sev ? `<text x="${n.w - 10}" y="18" text-anchor="end" class="${sev === 'error' ? 'err' : 'wrn'}">${sev}</text>` : '';
      const shape = n.kind === 'gate'
        ? `<polygon class="box" points="12,0 ${n.w - 12},0 ${n.w},${n.h / 2} ${n.w - 12},${n.h} 12,${n.h} 0,${n.h / 2}"/>`
        : `<rect class="box" width="${n.w}" height="${n.h}" rx="8"/>`;
      const pad = n.kind === 'gate' ? 16 : 11;
      const l1 = n.kind === 'gate'
        ? `<tspan class="nm">${esc(n.id)}</tspan><tspan class="small" dx="8">a gate: all of</tspan>`
        : `<tspan class="nm">${esc(n.id)}</tspan><tspan class="pg" dx="8">${esc(n.program)}${n.input ? '.' + esc(n.input) : ''}</tspan><tspan class="ver t-ver" dx="6">${esc(stepVersion(n))}</tspan>`;
      const l2 = n.kind === 'gate'
        ? cut((n.members || []).join(', '), 28)
        : cut(Object.entries(n.args || {}).map(([k, v]) => `--${k} ${v}`).join(' ') || (n.known ? 'no flags' : ''), 28);
      const extra = running
        ? `<text class="t3" x="${pad}" y="54"></text><text class="t4 small" x="${pad}" y="70"></text>`
        : !n.known && n.kind === 'step' ? `<text x="${pad}" y="51" class="err">error: no program by this name</text>`
          : n.kind === 'step' ? `<text x="${pad}" y="51" class="small">answers ${esc(cut((n.answers || []).join(', '), 26))}${n.timeout ? ', timeout' : ''}</text>`
            : `<text x="${pad}" y="51" class="small">answers met, unmet</text>`;
      return `${head}${shape}<text x="${pad}" y="19">${l1}</text>${flag}<text x="${pad}" y="36" class="small mono">${esc(l2)}</text>${extra}</g>`;
    };

    const draw = () => {
      const running = !!open;
      const keepPin = running && pinned ? pinned : null; // a step card stays open while a run redraws
      if (!keepPin) { card.hidden = true; pinned = null; cardKey = null; cardLine = null; }
      if (!model || !model.nodes) {
        geo = null;
        svg.innerHTML = '';
        $('[data-loose]').hidden = true;
        const empty = $('[data-empty]');
        empty.hidden = false;
        empty.innerHTML = model && model.shell
          ? `<div>This line is a word of the shell, not a flow, so there is no graph to draw. ${prose(shellSays(model.shell))}</div>`
          : '<div>Type a flow in the line below, or pick a start on the right.<br>Each step becomes a box and each route an arrow, as you type. A mistake shows on the arrow or box that has it.</div>';
        paintLine();
        return;
      }
      $('[data-empty]').hidden = true;
      svg.style.width = '';
      svg.style.height = '';
      geo = layout(model, running);
      const W = graph.clientWidth || 900;
      const H = graph.clientHeight || 500;
      const b = { ...geo.box };
      if (model.frame) { b.y -= 34; b.h += 34; }
      if (running) { b.y -= 30; b.h += 30; }
      if (b.w < W) { b.x -= (W - b.w) / 2; b.w = W; }
      if (b.h < H) { b.y -= (H - b.h) / 2.4; b.h = H; }
      svg.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`);
      const small = Math.min(W / b.w, H / b.h) < MIN_SCALE;
      svg.style.width = small ? `${Math.max(W, b.w * MIN_SCALE)}px` : '';
      svg.style.height = small ? `${Math.max(H, b.h * MIN_SCALE)}px` : '';
      const marker = (id, color) => `<marker id="vc-ar-${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`;
      let out = `<defs>${marker('ok', '#6b6f79')}${marker('warn', '#ffca16')}${marker('error', '#ff9592')}${marker('fire', '#71d083')}${marker('hot', '#9eb1ff')}</defs>`;
      if (model.frame) {
        const fx = Math.min(...geo.nodes.map((n) => n.x)) - 30;
        const fw = Math.max(...geo.nodes.map((n) => n.x + n.w)) - fx + 30;
        out += `<g class="frame" data-k="frame"><rect x="${fx}" y="-52" width="${fw}" height="${geo.bottom + 82}" rx="12"/><text x="${fx + 12}" y="-31" class="acc">${esc(model.frame.label)}</text></g>`;
      }
      for (const e of geo.edges) {
        const st = e.loop ? 'error' : e.status;
        out += `<g class="ed st-${st} k-${e.kind}${e.loop ? ' loop' : ''}" data-k="e:${e.i}" tabindex="0" role="button" aria-label="${esc(edgeAria(e))}"><path class="hit" d="${e.d}"/><path class="ln" d="${e.d}" marker-end="url(#vc-ar-${st})"/>${labelSvg(e, null)}</g>`;
      }
      for (const n of geo.nodes) {
        for (const s of n.stubs) {
          out += `<g class="stub" data-k="s:${esc(n.id)}:${esc(s.answer)}" tabindex="0" role="button" aria-label="${esc(`${n.id}.${s.answer} has no route; press to add the fix`)}"><line x1="${s.x}" y1="${s.y}" x2="${s.x + 12}" y2="${s.y + 26}"/><circle cx="${s.x + 13}" cy="${s.y + 29}" r="4.5"/><g class="lbl"><rect class="bg"/><text x="${s.x + 22}" y="${s.y + 33}"><tspan class="ans">${esc(s.answer)}</tspan><tspan class="err" dx="6">error: no route</tspan></text></g></g>`;
        }
      }
      for (const n of geo.nodes) out += nodeSvg(n, running);
      out += '<g class="pend"></g><g class="fx"></g>';
      svg.innerHTML = out;
      fitLabels(svg);
      const loose = $('[data-loose]');
      const ls = running ? [] : model.loose || [];
      loose.hidden = !ls.length;
      loose.className = `vc-loose${ls.some((d) => d.severity === 'error') ? '' : ' warning'}`;
      loose.innerHTML = ls.length ? `<b>${ls.length === 1 ? 'One problem is' : `${ls.length} problems are`} about the line, not one box or arrow:</b>${ls.slice(0, 3).map((d) => diagHtml(d, model.outer || model.text, true)).join('')}` : '';
      applyHot();
      if (running) applyRun(jobs.get(open).run.state(), []);
      if (keepPin) {
        const el = svg.querySelector(sel(keepPin));
        if (el) { el.classList.add('picked'); placeCard(keepPin); } else closeCard();
      }
    };

    // ── a diagnostic, in words ──
    const diagHtml = (d, text, withFix) => {
      const fix = withFix && d.fix ? `<button type="button" data-fix='${esc(JSON.stringify(d.fix))}'>apply: ${esc(d.fix.text.replace(/^[\s,]+/, '').trim() || 'fix')}</button>` : '';
      const where = d.whole ? '' : `, ${text.includes('\n') ? `line ${text.slice(0, d.from).split('\n').length}` : `column ${d.from + 1}`}`;
      return `<div class="vc-diag ${d.severity}" data-dfrom="${d.from}" data-dto="${d.to}"><span class="vc-badge ${d.severity}">${d.severity}</span>${prose(d.message)} <span class="code mono">${esc(d.code)}${where}</span>${d.hint || fix ? `<div class="hint">${d.hint ? prose(d.hint) : ''}${fix}</div>` : ''}</div>`;
    };

    // ── hover both ways: a graph key and its spans in the line ──
    const keyRanges = (key) => {
      if (!key || !model || !model.nodes || open) return [];
      if (key.startsWith('r:')) return [key.slice(2).split('-').map(Number)];
      if (model.frame) return key === 'frame' ? model.frame.spans : [];
      if (key.startsWith('n:')) { const n = model.nodes.find((x) => x.id === key.slice(2)); return n ? n.spans : []; }
      if (key.startsWith('e:')) { const e = model.edges[Number(key.slice(2))]; return e ? e.spans : []; }
      if (key.startsWith('s:')) { const n = model.nodes.find((x) => x.id === key.split(':')[1]); return n ? n.spans : []; }
      return [];
    };
    const keyAt = (at) => {
      if (at == null || at < 0 || !model || !model.nodes) return null;
      if (model.frame) return 'frame';
      let best = null;
      let len = Infinity;
      const consider = (key, spans) => { for (const s of spans) if (s[0] <= at && at < s[1] && s[1] - s[0] < len) { best = key; len = s[1] - s[0]; } };
      model.edges.forEach((e) => consider(`e:${e.i}`, e.spans));
      model.nodes.forEach((n) => consider(nodeKey(n.id), n.spans));
      return best;
    };
    const markerFor = (g) => (g.classList.contains('fire') ? 'fire' : g.classList.contains('hot') ? 'hot' : g.classList.contains('st-error') ? 'error' : g.classList.contains('st-warn') ? 'warn' : 'ok');
    function applyHot() {
      for (const el of svg.querySelectorAll('.hot')) el.classList.remove('hot');
      if (hot && !hot.startsWith('r:')) {
        const el = svg.querySelector(sel(hot));
        if (el) el.classList.add('hot');
      }
      for (const g of svg.querySelectorAll('.ed')) g.querySelector('.ln').setAttribute('marker-end', `url(#vc-ar-${markerFor(g)})`);
      paintLine();
    }
    const setHot = (key) => { if (key === hot) return; hot = key; applyHot(); };

    // ── the line ──
    const paint = (text, spans, marks) => {
      const cuts = new Set([0, text.length]);
      for (const s of spans) { cuts.add(s.from); cuts.add(s.to); }
      for (const [a, b] of marks) { cuts.add(Math.max(0, a)); cuts.add(Math.min(text.length, b)); }
      const pts = [...cuts].sort((a, b) => a - b);
      let out = '';
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        if (a === b) continue;
        const s = spans.find((x) => x.from <= a && b <= x.to);
        const m = marks.some(([x, y]) => x <= a && b <= y);
        const cls = [s ? `r-${s.role}` : '', s && s.err && s.role !== 'unknown' ? `e-${s.err}` : '', m ? 'hot' : ''].filter(Boolean).join(' ');
        out += `<span data-a="${a}"${cls ? ` class="${cls}"` : ''}>${esc(text.slice(a, b))}</span>`;
      }
      return out;
    };
    let spansCache = { text: null, spans: [] };
    const lineSpans = () => {
      if (spansCache.text !== input.value) spansCache = { text: input.value, spans: Flow.roles(input.value, env()) };
      return spansCache.spans;
    };
    function paintLine() {
      const text = input.value;
      hl.innerHTML = paint(text, lineSpans(), keyRanges(hot)) + '\n';
      gutter.textContent = ['fabsh$', ...Array.from({ length: text.split('\n').length - 1 }, () => '     >')].join('\n');
    }
    const sayHere = (at) => {
      const s = at == null ? null : lineSpans().find((x) => x.from <= at && at < x.to);
      hereEl.innerHTML = s && (s.reason || s.info) ? `<code class="r-${esc(s.role)}">${esc(s.text)}</code> ${s.role === 'unknown' ? '<span class="vc-badge error">unknown</span>' : ''}${prose(s.reason || s.info)}` : '';
    };

    const shellSays = (c) => {
      const cmd = c.command || {};
      switch (c.kind) {
        case 'send': return `Enter sends \`${cmd.step}.${cmd.input}\` to \`${cmd.job}\` by hand.`;
        case 'reply': return `Enter answers \`${cmd.step}\` with \`${cmd.answer}\`, as ${ME}.`;
        case 'stop': return `Enter stops \`${cmd.job}\`.`;
        case 'status': case 'fg': return cmd.job ? `Enter opens the pane of \`${cmd.job}\`.` : 'Enter says which run is open.';
        case 'save': return `Enter saves the last script line as \`${cmd.name}\`.`;
        case 'jobs': return 'Enter lists the runs. They are on the right too.';
        case 'programs': return 'Enter lists the programs.';
        case 'help': return 'Enter shows the words fabsh knows.';
        case 'message': return `In fabsh this goes to the inbox of ${cmd.agent} as typed. Agents are pretend here.`;
        case 'clear': return 'Enter clears the line.';
        default: return '';
      }
    };

    const nextName = () => { let k = 7; while (jobs.has(`t${k}`)) k++; return `t${k}`; };

    function renderStatus() {
      const text = input.value;
      if (flash) { statusEl.innerHTML = flash; return; }
      if (!text.trim()) { statusEl.innerHTML = '<span class="dim">Type a flow, or a word like <code>help</code>.</span>'; diagsEl.innerHTML = ''; return; }
      const c = Flow.check(text, env());
      const more = c.kind === 'flow' && Flow.needsMore(text);
      let ds = c.diagnostics;
      if (more) ds = ds.filter((d) => !(d.code === 'syntax' && /has no `}` yet/.test(d.message)));
      const errs = ds.filter((d) => d.severity === 'error').length;
      const warns = ds.filter((d) => d.severity === 'warning').length;
      const count = `${errs ? `<span class="vc-badge error">error</span>${errs} ${errs === 1 ? 'error' : 'errors'}` : ''}${warns ? `${errs ? ', ' : ''}<span class="vc-badge warning">warning</span>${warns} ${warns === 1 ? 'warning' : 'warnings'}` : ''}`;
      let html = '';
      if (more) html = `<span>A <code>{</code> is still open, so Enter starts a new line.</span> ${count}`;
      else if (c.kind !== 'flow') html = errs ? `${count}. Nothing runs yet.` : `<span>${prose(shellSays(c))}</span>`;
      else if (errs) html = `${count}. Each one sits on the graph too, on a red arrow, box or stub. Hover one to find it here in the line.`;
      else {
        const args = Object.entries(c.flow.args);
        if (args.length) {
          lastScript = text;
          html = `<span class="vc-badge ok">ok</span><span>The line checks${warns ? `, with ${count}` : ''}. It takes ${args.map(([n, a]) => `<code>--${esc(n)}</code> (${esc(a.type)})`).join(', ')}, so it is a script: save it, then run it by name.</span>
            <label class="vc-lbl">save as <input type="text" data-savename value="${esc(saveName)}" aria-label="script name"></label><button type="button" class="primary" data-act="save">save</button>`;
        } else {
          const name = c.flow.name || nextName();
          html = `<span class="vc-badge ok">ok</span><span>The line checks${warns ? `, with ${count}` : ''}. Enter runs it as <code class="r-job">${esc(name)}</code>, and its pane opens here, in place of the line.</span><button type="button" class="primary" data-act="run">run</button>`;
        }
      }
      statusEl.innerHTML = html;
      diagsEl.innerHTML = ds.map((d) => diagHtml(d, text, true)).join('');
    }

    const onLine = () => {
      flash = null;
      paintLine();
      clearTimeout(liveTimer);
      liveTimer = setTimeout(() => {
        if (!open) { model = modelForLine(input.value); draw(); }
        renderStatus();
      }, 90);
    };

    const setText = (text, caret) => {
      input.value = text;
      const at = caret == null ? text.length : caret;
      input.setSelectionRange(at, at);
      onLine();
    };

    const applyFix = (fix) => {
      const t = input.value;
      setText(t.slice(0, fix.from) + fix.text + t.slice(fix.to), fix.from + fix.text.length);
      input.focus();
    };

    // ── completion: a list from Flow.complete, shared by the line and the step card ──
    const menuFor = (box, ed, list) => {
      const st = { result: null, index: 0 };
      const close = () => { st.result = null; list.hidden = true; list.innerHTML = ''; ed.removeAttribute('aria-activedescendant'); };
      const render = () => {
        const items = st.result.items.slice(0, 10);
        list.hidden = false;
        list.innerHTML = `<div class="head">${esc(SLOT_SAYS[st.result.slot] || 'what fits here')}. Up and Down pick, Tab or Enter takes it, Esc closes.</div>` +
          items.map((it, k) => `<div class="vc-mi" role="option" id="${box}-mi-${k}" data-k="${k}" aria-selected="${k === st.index}">
            <span class="lab r-${esc(it.kind || 'text')}">${esc(it.label)}</span>
            <span class="det">${esc(it.insert !== it.label ? it.insert : it.detail || '')}</span>
            ${it.fit ? `<span class="fit ${esc(it.fit)}">${it.fit === 'map' ? 'with a map' : it.fit === 'warn' ? 'warning' : 'fits'}</span>` : '<span></span>'}
            ${it.note ? `<span class="note">${prose(it.note)}</span>` : ''}</div>`).join('');
        ed.setAttribute('aria-activedescendant', `${box}-mi-${st.index}`);
      };
      const take = (it) => {
        const r = st.result;
        const t = ed.value;
        close();
        return { text: t.slice(0, r.from) + it.insert + t.slice(r.to), caret: r.from + it.insert.length };
      };
      const openAt = (fromTab) => {
        const r = Flow.complete(ed.value, ed.selectionStart, env());
        if (!r.items.length) {
          close();
          if (fromTab && r.hint) { list.hidden = false; list.innerHTML = `<div class="head">${prose(r.hint)}</div>`; }
          return null;
        }
        st.result = r;
        st.index = 0;
        if (fromTab && r.items.length === 1 && r.items[0].insert !== r.prefix) return take(r.items[0]);
        render();
        return null;
      };
      const key = (e) => {
        if (!st.result) return null;
        const n = Math.min(10, st.result.items.length);
        if (e.key === 'ArrowDown') { st.index = (st.index + 1) % n; render(); return 'used'; }
        if (e.key === 'ArrowUp') { st.index = (st.index - 1 + n) % n; render(); return 'used'; }
        if (e.key === 'Tab' || e.key === 'Enter') return take(st.result.items[st.index]);
        if (e.key === 'Escape') { close(); return 'used'; }
        return null;
      };
      list.addEventListener('mousedown', (e) => {
        const el = e.target.closest('.vc-mi');
        if (!el || !st.result) return;
        e.preventDefault();
        list.dispatchEvent(new CustomEvent('take', { detail: take(st.result.items[Number(el.dataset.k)]) }));
      });
      return { close, openAt, key, isOpen: () => !!st.result };
    };

    const lineMenu = menuFor('vc-line', input, menu);
    menu.addEventListener('take', (e) => { setText(e.detail.text, e.detail.caret); input.focus(); });

    input.addEventListener('input', () => { onLine(); if (lineMenu.isOpen()) lineMenu.openAt(false); });
    input.addEventListener('keydown', (e) => {
      const t = input.value;
      const caret = input.selectionStart;
      const m = lineMenu.key(e);
      if (m) { e.preventDefault(); if (m !== 'used') setText(m.text, m.caret); return; }
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const r = lineMenu.openAt(true); if (r) setText(r.text, r.caret); return; }
      if (e.key === 'Escape') { lineMenu.close(); setHot(null); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey || Flow.needsMore(t)) {
          const indent = Flow.needsMore(t.slice(0, caret)) ? '  ' : '';
          setText(t.slice(0, caret) + '\n' + indent + t.slice(input.selectionEnd), caret + 1 + indent.length);
          return;
        }
        submitLine();
      }
    });
    const caretHot = () => { const at = input.selectionStart; sayHere(at); if (!open) setHot(keyAt(at) || keyAt(at - 1)); };
    input.addEventListener('keyup', (e) => { if (!['Enter', 'Tab', 'Escape'].includes(e.key)) caretHot(); });
    input.addEventListener('click', caretHot);
    input.addEventListener('blur', () => later(() => { if (document.activeElement !== input) lineMenu.close(); }, 150));
    // The textarea sits over the colored copy; let the pointer through for a moment to find the letter under it.
    input.addEventListener('mousemove', (e) => {
      input.style.pointerEvents = 'none';
      const el = document.elementFromPoint(e.clientX, e.clientY);
      input.style.pointerEvents = '';
      const seg = el && el.closest && el.closest('[data-a]');
      const at = seg && hl.contains(seg) ? Number(seg.dataset.a) : null;
      sayHere(at);
      setHot(keyAt(at));
    });
    input.addEventListener('mouseleave', () => { if (document.activeElement === input) caretHot(); else setHot(null); });

    diagsEl.addEventListener('mouseover', (e) => {
      const d = e.target.closest('.vc-diag');
      if (!d) return;
      const from = Number(d.dataset.dfrom);
      const to = Number(d.dataset.dto);
      setHot(keyAt(from) || `r:${from}-${Math.max(to, from + 1)}`);
    });
    diagsEl.addEventListener('mouseleave', () => setHot(null));
    const onFixClick = (e) => {
      const b = e.target.closest('button[data-fix]');
      if (b && root.contains(b)) applyFix(JSON.parse(b.getAttribute('data-fix')));
    };
    root.addEventListener('click', onFixClick);
    statusEl.addEventListener('input', (e) => { if (e.target.matches('[data-savename]')) saveName = e.target.value.trim(); });
    statusEl.addEventListener('keydown', (e) => { if (e.target.matches('[data-savename]') && e.key === 'Enter') { e.preventDefault(); saveScript(saveName, input.value); } });

    // ── what Enter does: a flow runs, a script is saved, a word of the shell acts ──
    function saveScript(name, text) {
      if (!text) { flash = '<span class="vc-badge error">error</span>There is no script line to save yet.'; renderStatus(); return; }
      const r = Flow.define(name, text);
      if (!r.ok) {
        flash = `<span class="vc-badge error">error</span>${prose(`\`${name}\` was not saved: ${r.diagnostics.map((d) => d.message).join('; ')}`)}`;
        renderStatus();
        return;
      }
      if (!saved.includes(name)) saved.push(name);
      const p = r.program;
      const word = `${p.name}${Object.keys(p.args).map((n) => ` --${n} 7`).join('')} as ${nextName()}`;
      flash = `<span class="vc-badge saved">saved</span><span>${prose(`\`${p.name}\` is a program now. It takes ${Object.entries(p.args).map(([n, t]) => `\`--${n}\` (${t})`).join(', ') || 'nothing'} and answers \`done ${p.answers.done}\` or \`stopped ${p.answers.stopped}\`.`)}</span>
        <button type="button" class="word primary" data-put="${esc(word)}">put ${esc(word)} on the line</button>${r.diagnostics.map((d) => diagHtml(d, text, false)).join('')}`;
      if (name === 'land') saveName = 'land2';
      renderStatus();
      renderRail();
    }

    const say = (html) => { flash = html; renderStatus(); };

    /** One word of the shell, from the line, a card or a button. Returns what to say. */
    function runWord(text, from) {
      const c = Flow.check(text, env());
      const cmd = c.command || {};
      if (!c.ok) {
        if (c.kind === 'flow' && c.diagnostics.length) return { ok: false, html: `The line has ${c.diagnostics.filter((d) => d.severity === 'error').length} errors; they are on the graph.` };
        const errs = c.diagnostics.filter((d) => d.severity === 'error');
        return { ok: false, html: errs.map((d) => prose(d.message)).join('<br>') || 'Nothing to do.' };
      }
      const job = cmd.job && jobs.get(cmd.job);
      switch (c.kind) {
        case 'send': {
          const r = job.run.send(cmd.step, cmd.input, cmd.value, { by: ME });
          if (!r.ok) return { ok: false, html: r.diagnostics.map((d) => prose(`${cmd.step}.${cmd.input} refused it: ${d.message}`)).join('<br>') };
          const filled = Object.entries(r.filled || {});
          return { ok: true, html: prose(`Sent \`${cmd.step}.${cmd.input} ${Flow.fmt(r.value)}\`.${filled.length ? ` ${filled.map(([k, v]) => `\`${k}\` came from the current round: ${v}`).join('; ')}.` : ''} It arrives on the next tick.`) };
        }
        case 'reply': {
          const r = job.run.reply(cmd.step, cmd.answer, { as: ME });
          return r.ok ? { ok: true, html: prose(`You answered \`${cmd.step}\` with \`${cmd.answer}\`, as ${ME}.`) } : { ok: false, html: prose(r.diagnostics[0].message) };
        }
        case 'stop': {
          const r = job.run.stop(from === 'line' ? 'stopped by you from the line' : 'stopped by you');
          return r.ok ? { ok: true, html: prose(`\`${cmd.job}\` stopped.`) } : { ok: false, html: prose(r.diagnostics[0].message) };
        }
        case 'status': case 'fg':
          if (!cmd.job) return { ok: true, html: open ? prose(`\`${open}\` is open.`) : 'No run is open.' };
          openJob(cmd.job, cmd.step);
          return { ok: true, html: null };
        case 'save': saveScript(cmd.name, lastScript); return { ok: true, html: null };
        case 'jobs': return { ok: true, html: jobs.size ? prose(`Runs: ${[...jobs].map(([n, j]) => `\`${n}\` ${j.run.status}`).join(', ')}.`) : 'No runs yet.' };
        case 'programs': return { ok: true, html: Flow.programs().map((p) => `<code class="r-program">${esc(p.name)}</code> <code>${esc(Object.entries(p.args).map(([n, t]) => `--${n} ${t}`).join(' '))}</code>`).join(', ') };
        case 'help': return { ok: true, html: prose('Type a flow and watch its graph. Words: `save land`, `land --ticket 7 as t7`, `t7.b.fix --notes "x"`, `t7.a yes`, `stop t7`, `t7` to open its pane, `jobs`, `programs`. On the graph: click a box, an arrow or a stub.') };
        case 'clear': setText(''); return { ok: true, html: null };
        case 'message': return { ok: true, html: prose(shellSays(c)) };
        case 'flow': {
          const args = Object.entries(c.flow.args);
          if (args.length) { lastScript = text; return { ok: false, html: prose(`This line is a script: it takes ${args.map(([n, a]) => `\`--${n}\` (${a.type})`).join(', ')}. Save it, then run it by name.`) }; }
          return startJob(c.flow, text);
        }
        default: return { ok: false, html: 'Nothing to do.' };
      }
    }

    function submitLine() {
      lineMenu.close();
      const text = input.value;
      if (!text.trim()) return;
      const r = runWord(text, 'line');
      if (r.html) say(`${r.ok ? '' : '<span class="vc-badge refused">refused</span>'}<span>${r.html}</span>`);
    }

    // ── runs: the line's pane becomes the flow's pane ──
    function startJob(flow, text) {
      const name = flow.name || nextName();
      const old = jobs.get(name);
      if (old && old.run.status === 'running') return { ok: false, html: prose(`A run named \`${name}\` is still going. Stop it with \`stop ${name}\`, or name this one with \`as\`.`) };
      let run;
      try { run = Flow.run(flow, {}, { seed: Number($('[data-act=seed]').value) || 42, name }); } catch (err) { return { ok: false, html: prose(err.message) }; }
      if (old) old.unsub();
      const entry = { run, line: text, model: buildModel(run.flow.text), unsub: null };
      jobs.set(name, entry);
      entry.unsub = run.on((state, fresh) => {
        if (open === name) { applyRun(state, fresh); appendTrace(state, fresh); refreshCard(); }
        renderRail();
        renderCrumb();
      });
      openJob(name);
      return { ok: true, html: null };
    }

    function openJob(name, step) {
      const j = jobs.get(name);
      if (!j) return;
      open = name;
      hot = null;
      lineMenu.close();
      clearTimeout(liveTimer);
      root.classList.add('running', 'opening');
      later(() => root.classList.remove('opening'), 500);
      $('.vc-echo').hidden = false;
      $('.vc-linepane').hidden = true;
      $('.vc-trace').hidden = false;
      $('[data-toasts]').innerHTML = '';
      $('[data-echo]').innerHTML = paint(j.line, Flow.roles(j.line, env()), []);
      $('[data-act=stop]').textContent = `stop ${name}`;
      closeCard();
      model = j.model;
      draw();
      renderTrace();
      renderRail();
      renderCrumb();
      $('[data-act=back]').focus();
      if (step) later(() => openCard(nodeKey(step), true), 30);
    }

    function closeJob() {
      closeCard();
      open = null;
      root.classList.remove('running');
      $('.vc-echo').hidden = true;
      $('.vc-linepane').hidden = false;
      $('.vc-trace').hidden = true;
      $('[data-banner]').hidden = true;
      $('[data-toasts]').innerHTML = '';
      model = modelForLine(input.value);
      draw();
      renderStatus();
      renderRail();
      renderCrumb();
      input.focus();
    }

    // ── a run on the graph: boxes say their state, arrows light up, late and dropped answers fade off them ──
    const nodeEl = (id) => svg.querySelector(sel(nodeKey(id)));
    const setT = (g, q, s, cls) => {
      const t = g.querySelector(q);
      if (!t) return;
      if (t.textContent !== s) t.textContent = s;
      if (cls != null && t.getAttribute('class') !== cls) t.setAttribute('class', cls);
    };
    const edgesFor = (step, answer) => (geo ? geo.edges.filter((e) => e.from === step && e.answer === answer) : []);

    const counters = (state) => {
      const c = {};
      for (const e of state.trace) {
        if (e.kind !== 'answer' || !['late', 'dropped', 'unrouted'].includes(e.mark)) continue;
        const k = `${e.step}.${e.case}`;
        c[k] = c[k] || { late: 0, dropped: 0, unrouted: 0 };
        c[k][e.mark]++;
      }
      return c;
    };

    const stepWhat = (st) => {
      if (st.status === 'working') return st.case ? `working: ${st.case}` : 'working';
      if (st.status === 'waiting') return `waiting for ${st.waitingFor || 'a person'}`;
      if ((st.status === 'answered' || st.status === 'stopped' || st.status === 'crashed') && st.case) return `${st.status}, last ${st.case}`;
      return st.status;
    };

    function applyRun(state, fresh) {
      if (!geo) return;
      for (const st of state.steps) {
        const g = nodeEl(st.name);
        if (!g) continue;
        const cls = [...g.classList].filter((c) => !c.startsWith('s-')).concat(`s-${st.status}`).join(' ');
        if (g.getAttribute('class') !== cls) g.setAttribute('class', cls);
        setT(g, '.t-ver', st.version);
        const what = stepWhat(st);
        const tone = { working: 'wrn', waiting: 'acc', answered: 'okc', crashed: 'err' }[st.status] || '';
        setT(g, '.t3', `${what}${st.round ? `, round ${st.round}` : ''}`, `t3 ${tone}`);
        const val = st.question ? `asks: ${st.question}` : st.value && Object.keys(st.value).length ? Flow.fmt(st.value) : st.child ? 'a script runs inside' : '';
        setT(g, '.t4', cut(val || `took ${st.handled}, owes ${st.owed}${st.inbox ? `, ${st.inbox} in its inbox` : ''}`, 32));
        g.setAttribute('aria-label', `step ${st.name}, ${what}${val ? ', ' + val : ''}; press for its inputs`);
      }
      for (const gt of state.gates) {
        const g = nodeEl(gt.name);
        if (!g) continue;
        setT(g, '.t3', gt.decided ? 'decided for this round' : `has ${gt.got.length} of ${gt.members.length}`, `t3 ${gt.decided ? 'okc' : 'wrn'}`);
        setT(g, '.t4', gt.got.length ? `from ${gt.got.join(', ')}` : 'nothing yet');
      }
      for (const n of geo.nodes) {
        if (n.kind !== 'end') continue;
        const g = nodeEl(n.id);
        const here = !!(state.end && state.end.kind === n.id);
        g.classList.toggle('reached', here);
        setT(g, '.t-end', here ? `the run ended here, tick ${state.end.t}` : '');
      }
      const cnt = counters(state);
      for (const e of geo.edges) {
        const id = `${e.from}.${e.answer}`;
        const g = svg.querySelector(`[data-k="e:${e.i}"]`);
        if (!g) continue;
        const cap = state.caps.find((c) => c.id === id) || null;
        const held = state.held && state.held[id];
        const c = cnt[id];
        const counts = c ? ['late', 'dropped', 'unrouted'].filter((k) => c[k]).map((k) => `${c[k]} ${k}`).join(', ') : '';
        g.classList.toggle('held', !!held);
        g.classList.toggle('spent', !!(cap && !cap.left));
        const sig = JSON.stringify([cap, held, counts]);
        if (g.dataset.sig === sig) continue;
        g.dataset.sig = sig;
        const tmp = document.createElementNS(SVGNS, 'g');
        tmp.innerHTML = labelSvg(e, { cap, held, counts });
        g.querySelector('.lbl').replaceWith(tmp.firstChild);
        fitLabels(g);
      }
      drawPending(state);
      for (const ev of fresh) fx(ev);
      const banner = $('[data-banner]');
      banner.hidden = false;
      const waiting = state.steps.some((s) => s.status === 'waiting' && s.waitingFor === ME);
      banner.innerHTML = state.end
        ? `<span class="vc-badge ${esc(state.end.kind)}">${esc(state.end.kind)}</span>${prose(`\`${state.name}\` ended at tick ${state.end.t}: ${state.end.why}.`)}`
        : `<span class="vc-badge running">running</span>${prose(`\`${state.name}\`, tick ${state.tick}${state.round ? `, round ${state.round.n}, head ${state.round.value || 'none yet'}` : ''}. ${waiting ? 'The ask waits for you: click its box to answer.' : 'Click a box to send it an input.'}`)}`;
    }

    function drawPending(state) {
      const g = svg.querySelector('.pend');
      if (!g) return;
      let out = '';
      for (const p of state.pending) {
        const toStep = p.to.split('.')[0];
        const e = geo.edges.find((x) => `${x.from}.${x.answer}` === p.from && x.to === toStep);
        const path = e && svg.querySelector(`[data-k="e:${e.i}"] .ln`);
        if (path && path.getTotalLength) {
          const pt = path.getPointAtLength(path.getTotalLength() * 0.55);
          out += `<circle cx="${pt.x}" cy="${pt.y}" r="5.5"><title>${esc(`on the way to ${p.to}, arrives at tick ${p.at}: ${Flow.fmt(p.value)}`)}</title></circle>`;
        } else {
          const n = geo.byId.get(toStep);
          if (!n) continue;
          const who = p.from === 'fabsh' ? 'started, from fabsh' : `${p.to.split('.')[1]}, from ${p.from}`;
          out += `<circle cx="${n.x + 10}" cy="${n.y - 12}" r="5.5"/><text x="${n.x + 21}" y="${n.y - 8}" class="small acc">${esc(`on the way: ${who}`)}</text>`;
        }
      }
      g.innerHTML = out;
    }

    const toast = (html, cls) => {
      const box = $('[data-toasts]');
      const el = document.createElement('div');
      el.className = `vc-toast ${cls || ''}`;
      el.innerHTML = html;
      box.appendChild(el);
      while (box.children.length > 4) box.removeChild(box.firstChild);
      later(() => el.remove(), 6100);
    };

    const ghost = (x, y, text, cls, anchor) => {
      const layer = svg.querySelector('.fx');
      if (!layer) return;
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', 'ghost');
      g.innerHTML = `<g class="lbl"><rect class="bg"/><text x="${x}" y="${y}" text-anchor="${anchor || 'start'}" class="${cls}">${esc(text)}</text></g>`;
      layer.appendChild(g);
      fitLabels(g);
      later(() => g.remove(), 3700);
    };

    const fire = (e) => {
      const g = svg.querySelector(`[data-k="e:${e.i}"]`);
      if (!g) return;
      g.classList.add('fire');
      g.querySelector('.ln').setAttribute('marker-end', 'url(#vc-ar-fire)');
      later(() => { if (!g.isConnected) return; g.classList.remove('fire'); g.querySelector('.ln').setAttribute('marker-end', `url(#vc-ar-${markerFor(g)})`); }, 900);
      if (reduced) return;
      const dot = document.createElementNS(SVGNS, 'circle');
      dot.setAttribute('r', '5');
      dot.setAttribute('class', 'dot');
      const am = document.createElementNS(SVGNS, 'animateMotion');
      am.setAttribute('dur', '0.6s');
      am.setAttribute('fill', 'freeze');
      am.setAttribute('begin', 'indefinite');
      am.setAttribute('path', e.d);
      dot.appendChild(am);
      svg.querySelector('.fx').appendChild(dot);
      if (am.beginElement) am.beginElement();
      later(() => dot.remove(), 700);
    };

    const pulse = (id) => {
      const g = nodeEl(id);
      if (!g) return;
      g.classList.remove('flash');
      void g.getBoundingClientRect(); // so the animation starts again
      g.classList.add('flash');
      later(() => g.classList.remove('flash'), 800);
    };

    function fx(ev) {
      if (ev.kind === 'answer') {
        const es = edgesFor(ev.step, ev.case);
        if (ev.mark === 'routed') {
          for (const tg of ev.to || []) { const e = es.find((x) => x.to === tg.split('.')[0]); if (e) fire(e); }
          if (!es.length) pulse(ev.step);
          return;
        }
        const words = `${ev.mark}: ${ev.case}${ev.why ? `, ${ev.why}` : ''}`;
        const cls = ev.mark === 'late' ? 'wrn' : ev.mark === 'unrouted' ? 'err' : 'small';
        if (es.length) ghost(es[0].lx, es[0].ly - 26, cut(words, 60), cls, es[0].anchor);
        else { const n = geo.byId.get(ev.step); if (n) ghost(n.x + n.w + 8, n.y + 14, cut(words, 60), cls); }
        return;
      }
      if (ev.kind === 'send' || ev.kind === 'reply') {
        pulse(ev.step);
        const n = geo.byId.get(ev.step);
        if (n) ghost(n.x + 8, n.y - 26, ev.kind === 'send' ? `you sent ${ev.input}` : `you answered ${ev.answer}`, 'acc');
        return;
      }
      if (ev.kind === 'arrive') { pulse(ev.step); return; }
      if (ev.kind === 'inject') toast(`<span class="vc-badge awkward">awkward</span>${prose(ev.says)}`, 'awkward');
      else if (ev.kind === 'restart' || ev.kind === 'declaration') toast(prose(ev.says), 'awkward');
      else if (ev.kind === 'fact' || ev.kind === 'stop') toast(prose(ev.says));
    }

    // ── the trace under the run ──
    const traceLi = (e, isFresh) => {
      const dim = e.kind === 'progress' || e.kind === 'arrive';
      const mark = e.kind === 'answer' && e.mark ? `<span class="vc-badge ${esc(e.mark)}">${esc(e.mark)}</span>`
        : e.kind === 'end' ? `<span class="vc-badge ${esc(e.end)}">${esc(e.end)}</span>`
          : e.kind === 'inject' ? '<span class="vc-badge awkward">awkward</span>' : '';
      return `<li class="${dim ? 'dim' : ''}${isFresh ? ' fresh' : ''}"><span class="t">${e.t}</span><span>${mark}${prose(e.says)}</span></li>`;
    };
    function renderTrace() {
      const j = jobs.get(open);
      if (!j) return;
      const s = j.run.state();
      traceEl.innerHTML = s.trace.map((e) => traceLi(e, false)).join('');
      traceEl.scrollTop = traceEl.scrollHeight;
      $('[data-tracehead]').textContent = `trace of ${open}, ${s.trace.length} events`;
    }
    function appendTrace(state, fresh) {
      const stick = traceEl.scrollHeight - traceEl.scrollTop - traceEl.clientHeight < 40;
      for (const li of traceEl.querySelectorAll('.fresh')) li.classList.remove('fresh');
      traceEl.insertAdjacentHTML('beforeend', fresh.map((e) => traceLi(e, true)).join(''));
      $('[data-tracehead]').textContent = `trace of ${state.name}, ${state.trace.length} events`;
      if (stick) traceEl.scrollTop = traceEl.scrollHeight;
    }

    // ── the card ──
    const placeCard = (key) => {
      const el = svg.querySelector(sel(key));
      if (!el) return;
      const gr = graph.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const W = card.offsetWidth || 400;
      let left = r.right - gr.left + 12;
      if (left + W > gr.width - 8) left = r.left - gr.left - W - 12;
      if (left < 8) left = Math.max(8, Math.min(gr.width - W - 8, r.left - gr.left));
      const top = Math.max(8, Math.min(gr.height - card.offsetHeight - 8, r.top - gr.top - 8));
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
    };

    const routeSrc = (e, text) => (e.spans.length ? `<pre class="src">${esc(e.spans.map(([a, b]) => text.slice(a, b)).join(' … '))}</pre>` : '');
    const routeHead = (e) => `<code class="r-step">${esc(e.from)}</code>.<code class="r-answer">${esc(e.answer)}</code> to <code class="${e.input ? 'r-input' : 'r-keyword'}">${esc(e.input ? `${e.to}.${e.input}` : e.to)}</code>`;

    /** While writing: what a box, arrow or stub is, its problems, and each fix. */
    const writeCard = (key) => {
      const fixes = !model.frame;
      if (key.startsWith('e:')) {
        const e = model.edges[Number(key.slice(2))];
        const bad = e.status !== 'ok' || e.loop;
        const word = e.status === 'warn' && !e.loop ? 'warning' : bad ? 'error' : 'fits';
        const loop = e.loop && !e.diags.some((d) => d.code === 'cycle-without-cap') ? '<p><span class="vc-badge error">error</span>This route is part of a loop where no route has a <code>max</code>. The fix sits on the route that closes the loop.</p>' : '';
        const notes = e.notes.length ? `<p class="dim">${prose(`On the way: ${e.notes.join('; ')}.`)}</p>` : '';
        return { head: `${routeHead(e)}<span class="vc-badge ${word === 'fits' ? 'ok' : word}">${word}</span>`, body: `${routeSrc(e, model.text)}${e.diags.map((d) => diagHtml(d, model.text, fixes)).join('')}${loop}${notes}${fixes ? '<p class="dim">Click it to select it in the line.</p>' : ''}` };
      }
      if (key.startsWith('s:')) {
        const [, id, answer] = key.split(':');
        const n = model.nodes.find((x) => x.id === id);
        const d = n && n.diags.find((x) => x.code === 'answer-not-routed' && x.message.includes(`${id}.${answer}`));
        return { head: `<code class="r-step">${esc(id)}</code>.<code class="r-answer">${esc(answer)}</code> has no route<span class="vc-badge error">error</span>`, body: `${d ? diagHtml(d, model.text, fixes) : ''}<p class="dim">${d && d.fix && fixes ? 'Click the stub to put the fix in the line.' : 'Give it a route in the line.'}</p>` };
      }
      if (key === 'frame') return { head: prose(model.frame.label), body: `<p class="dim">This line calls the script, so the graph shows what it will run. Enter runs it, and its pane opens right here.</p>${(model.loose || []).map((d) => diagHtml(d, model.outer, true)).join('')}` };
      const n = model.nodes.find((x) => nodeKey(x.id) === key);
      if (!n) return null;
      if (n.kind === 'end') return { head: `<code class="r-keyword">${esc(n.id)}</code>, an end`, body: `<p class="dim">When a route reaches it, the whole run ends${n.id === 'done' ? '' : ' stopped'}, with that answer.</p>` };
      if (n.kind === 'ghost') return { head: `<code class="r-step">${esc(n.id)}</code> is not a step on this line<span class="vc-badge error">error</span>`, body: `<p class="dim">An arrow points here, but no step is named <code>${esc(n.id)}</code>. The problem, and its fix, are on that arrow.</p>` };
      const diags = n.diags.map((x) => diagHtml(x, model.text, fixes)).join('');
      if (n.kind === 'gate') return { head: `<code class="r-step">${esc(n.id)}</code>, a gate`, body: `<p>${prose(`It waits for all of ${(n.members || []).map((m) => `\`${m}\``).join(', ')}, then answers \`met\`; it answers \`unmet\` as soon as one gives another answer.`)}</p>${diags}` };
      const d = n.known ? Flow.describe(n.program) : null;
      const info = d ? `<p class="dim">${esc(`${d.name} ${d.version}, by ${d.by}, ${d.host}`)}</p>
        <p>inputs: ${Object.entries(d.inputs).map(([k, x]) => `<code class="r-input">${esc(k)}</code> <code>${esc(x.type)}</code>${x.sentBy ? ` <span class="dim">(${x.sentBy === 'runtime' ? 'fabsh sends it' : 'only the asked person'})</span>` : ''}`).join(', ')}</p>
        <p>answers: ${Object.entries(d.answers).map(([k, t]) => `<code class="r-answer">${esc(k)}</code> <code>${esc(t)}</code>`).join(', ')}${d.progress.length ? `; progress ${d.progress.map((p) => `<code>${esc(p)}</code>`).join(', ')}` : ''}</p>` : '';
      return { head: `<code class="r-step">${esc(n.id)}</code> runs <code class="r-program">${esc(n.program)}</code>`, body: `${info}${n.timeout ? `<p>${prose(`A route into it has \`within ${n.timeout}\`, so it can also answer \`timeout\`.`)}</p>` : ''}${diags}${fixes ? '<p class="dim">Click it to select it in the line.</p>' : ''}` };
    };

    /** While running: a box's state, the ask's question, then its inputs as typed words with a line of its own. */
    const runCard = (key) => {
      const s = jobs.get(open).run.state();
      if (key.startsWith('e:')) {
        const e = model.edges[Number(key.slice(2))];
        const id = `${e.from}.${e.answer}`;
        const cap = s.caps.find((c) => c.id === id);
        const last = [...s.trace].reverse().find((x) => x.kind === 'answer' && x.step === e.from && x.case === e.answer);
        return {
          head: routeHead(e),
          state: `${routeSrc(e, model.text)}${cap ? `<p>${esc(`max ${cap.max}: ${cap.used} used, ${cap.left} left.`)}</p>` : ''}${s.held && s.held[id] ? `<p><span class="vc-badge held">held</span>${prose(s.held[id])}</p>` : ''}
            <p>${last ? `Last: <span class="vc-badge ${esc(last.mark)}">${esc(last.mark)}</span>${prose(last.says)}, at tick ${last.t}.` : '<span class="dim">It has not fired yet.</span>'}</p>`,
        };
      }
      const id = key.slice(2);
      const st = s.steps.find((x) => x.name === id);
      const gate = s.gates.find((x) => x.name === id);
      if (gate) return { head: `<code class="r-step">${esc(id)}</code>, a gate`, state: `<p>${prose(`Waits for ${gate.members.map((m) => `\`${m}\``).join(', ')}. Has ${gate.got.length ? gate.got.map((g) => `\`${g}\``).join(', ') : 'nothing'}${gate.decided ? ', and has decided for this round' : ''}.`)}</p><p class="dim">A gate takes no input by hand.</p>` };
      if (!st) return { head: `<code class="r-keyword">${esc(id)}</code>, an end`, state: `<p class="dim">${s.end && s.end.kind === id ? prose(`The run ended here: ${s.end.why}.`) : 'The run has not reached this end.'}</p>` };
      const ask = st.status === 'waiting' && st.waitingFor === ME;
      const replies = ask ? Flow.complete(`${open}.${id} `, `${open}.${id} `.length, env()).items.map((it) => it.label) : [];
      const words = Flow.complete(`${open}.${id}.`, `${open}.${id}.`.length, env()).items;
      return {
        head: `<code class="r-step">${esc(id)}</code> runs <code class="r-program">${esc(st.program)} ${esc(st.version)}</code><span class="vc-badge ${esc(st.status)}">${esc(st.status)}</span>`,
        state: `<p>${prose(`${stepWhat(st)}${st.round ? `, round ${st.round}` : ''}. ${st.case && st.value && Object.keys(st.value).length ? `Last \`${st.case} ${Flow.fmt(st.value)}\`. ` : ''}Took ${st.handled}, owes ${st.owed}, ${st.inbox} in its inbox, ${st.journal} journal entries.`)}</p>`,
        reply: ask
          ? `<div class="sec">${esc(st.waitingFor)} is asked, and that is you</div><p>${esc(st.question || '')}</p><div class="words">${(replies.length ? replies : ['yes', 'no']).map((a) => `<button type="button" class="word primary" data-word="${esc(`${open}.${id} ${a}`)}">${esc(`${open}.${id} ${a}`)}</button>`).join('')}</div>`
          : st.waitingFor ? `<p>${prose(`Waiting for ${st.waitingFor}. You are ${ME}, so only they can answer.`)}</p>` : '',
        rest: `<div class="sec">inputs you can send, as words</div>
          <div class="words">${words.length ? words.map((it) => `<button type="button" class="word" data-insert="${esc(it.insert)}">${esc(it.label)}</button><code class="dim">${esc(it.detail || '')}</code>`).join('') : '<span class="dim">none: fabsh or the asked person sends its inputs</span>'}</div>
          <div class="vc-mini"><div class="vc-editor"><pre class="vc-hl" aria-hidden="true"></pre><textarea rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="a word for ${esc(open)}.${esc(id)}"></textarea></div></div>
          <div class="vc-menu inline" role="listbox" aria-label="completions" hidden></div>
          <div class="cdiags"></div>
          <div class="words"><button type="button" class="primary" data-act="send">send</button><span class="dim">Enter sends, Tab completes. Any fabsh word works here, like <code>stop ${esc(open)}</code>.</span></div>`,
      };
    };

    const wireCardLine = () => {
      const ta = card.querySelector('.vc-mini textarea');
      if (!ta) { cardLine = null; return; }
      const pre = card.querySelector('.vc-mini pre');
      const list = card.querySelector('.vc-menu.inline');
      const cd = card.querySelector('.cdiags');
      const m = menuFor('vc-card', ta, list);
      const sync = () => {
        pre.innerHTML = paint(ta.value, Flow.roles(ta.value, env()), []) + '\n';
        const c = ta.value.trim() ? Flow.check(ta.value, env()) : null;
        cd.innerHTML = c ? c.diagnostics.map((d) => diagHtml(d, ta.value, false)).join('') : '';
      };
      const set = (t, at) => { ta.value = t; ta.setSelectionRange(at, at); sync(); };
      const send = () => {
        const r = runWord(ta.value, 'card');
        showResult(r);
        if (r.ok) set('', 0);
      };
      ta.addEventListener('input', () => { sync(); if (m.isOpen()) m.openAt(false); });
      ta.addEventListener('keydown', (e) => {
        const k = m.key(e);
        if (k) { e.preventDefault(); if (k !== 'used') set(k.text, k.caret); return; }
        if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const r = m.openAt(true); if (r) set(r.text, r.caret); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeCard(); return; }
        if (e.key === 'Enter') { e.preventDefault(); send(); }
      });
      list.addEventListener('take', (e) => { set(e.detail.text, e.detail.caret); ta.focus(); });
      cardLine = { ta, set, send };
      const first = card.querySelector('[data-insert]');
      const t = first ? first.dataset.insert : '';
      set(t, t.length);
    };
    const showResult = (r) => {
      const res = card.querySelector('.res');
      if (res && r.html) { res.className = `res ${r.ok ? 'ok' : 'bad'}`; res.innerHTML = r.html; }
    };

    function openCard(key, pin) {
      if (!model || !model.nodes) return;
      const p = open ? runCard(key) : writeCard(key);
      if (!p) return;
      cardKey = key;
      pinned = pin ? key : null;
      parts = p;
      card.innerHTML = `<div class="ch"><h3 data-part="head">${p.head}</h3>${pin ? '<button type="button" class="x" data-act="close">close</button>' : ''}</div>
        <div data-part="state">${p.state || p.body || ''}</div><div data-part="reply">${p.reply || ''}</div>${p.rest || ''}<div class="res" aria-live="polite"></div>`;
      card.hidden = false;
      for (const el of svg.querySelectorAll('.picked')) el.classList.remove('picked');
      if (open && pin) { const el = svg.querySelector(sel(key)); if (el) el.classList.add('picked'); }
      cardLine = null;
      if (open && pin && p.rest) wireCardLine();
      placeCard(key);
    }
    function closeCard() {
      pinned = null;
      cardKey = null;
      cardLine = null;
      card.hidden = true;
      for (const el of svg.querySelectorAll('.picked')) el.classList.remove('picked');
    }
    /** A pinned card keeps up with the run, part by part, so a tick never takes a button out from under the pointer. */
    function refreshCard() {
      if (!pinned || !open || card.hidden) return;
      const p = runCard(pinned);
      for (const k of ['head', 'state', 'reply']) {
        if ((p[k] || '') === (parts[k] || '')) continue;
        const el = card.querySelector(`[data-part="${k}"]`);
        if (el) el.innerHTML = p[k] || '';
      }
      parts = { ...parts, head: p.head, state: p.state, reply: p.reply };
    }

    card.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'close') { closeCard(); return; }
      if (b.dataset.word) { showResult(runWord(b.dataset.word, 'card')); return; }
      if (b.dataset.insert && cardLine) { cardLine.set(b.dataset.insert, b.dataset.insert.length); cardLine.ta.focus(); return; }
      if (b.dataset.act === 'send' && cardLine) cardLine.send();
    });
    card.addEventListener('mouseleave', () => { if (!pinned) later(() => { if (!pinned && !card.matches(':hover') && !svg.matches(':hover')) closeCard(); }, 220); });

    // ── pointer and keys on the graph ──
    const keyOf = (t) => { const el = t && t.closest && t.closest('[data-k]'); return el && svg.contains(el) ? el.dataset.k : null; };
    // A card opens after the pointer rests a moment, so sweeping across the graph only lights things up.
    let dwell = 0;
    const hoverCard = (k) => {
      if (pinned) return;
      clearTimeout(dwell);
      if (!k || (open && !k.startsWith('e:'))) { later(() => { if (!pinned && !card.matches(':hover') && hot === null) closeCard(); }, 220); return; }
      if (k === cardKey) return;
      if (!card.hidden) { openCard(k, false); return; }
      dwell = later(() => { if (hot === k && !pinned) openCard(k, false); }, 380);
    };
    svg.addEventListener('mouseover', (e) => { const k = keyOf(e.target); setHot(k); hoverCard(k); });
    svg.addEventListener('mouseleave', () => { setHot(null); hoverCard(null); });
    svg.addEventListener('focusin', (e) => { const k = keyOf(e.target); setHot(k); hoverCard(k); });
    const activate = (k) => {
      if (!k) { closeCard(); return; }
      if (open) { if (k.startsWith('n:') || k.startsWith('e:')) openCard(k, true); return; }
      if (k.startsWith('s:')) {
        const [, id, answer] = k.split(':');
        const n = model.nodes.find((x) => x.id === id);
        const d = n && n.diags.find((x) => x.code === 'answer-not-routed' && x.message.includes(`${id}.${answer}`));
        if (d && d.fix && !model.frame) { applyFix(d.fix); return; }
      }
      const rs = keyRanges(k);
      if (rs.length && !model.frame) {
        input.focus();
        input.setSelectionRange(rs[0][0], rs[rs.length - 1][1]);
        sayHere(rs[0][0]);
      }
      openCard(k, true);
    };
    svg.addEventListener('click', (e) => activate(keyOf(e.target)));
    svg.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      activate(keyOf(e.target));
    });
    scroller.addEventListener('scroll', () => { if (cardKey && !card.hidden) placeCard(cardKey); });
    graph.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeCard(); if (!open) input.focus(); } });

    // ── the side rail: starts and saved scripts while writing; awkward cases and the whole run while running ──
    const SAMPLES = [
      ['firstTry', 'land.fabsh, first try', 'three mistakes: an answer with no route, a loop with no max, a route that does not fit'],
      ['land', 'land.fabsh, fixed', 'clean, with one warning'],
      ['keyed', 'land2: rounds, a gate, an ask', 'rounds keyed by head, two reviewers, a person says yes. With seed 42 the reviewers stop it; seed 6 reaches the ask'],
      ['pipe', 'a pipe', 'build piped into review'],
      ['replyRoute', 'a route into reply', 'one error: only the asked person sends reply'],
    ];
    const legend = () => {
      const ln = (dash, color) => `<svg viewBox="0 0 54 18" aria-hidden="true"><path d="M2,9 H46" stroke="${color}" stroke-width="1.8" ${dash ? `stroke-dasharray="${dash}"` : ''} fill="none"/><path d="M44,5 L52,9 L44,13 z" fill="${color}"/></svg>`;
      return `<div class="legend">
        <div><svg viewBox="0 0 54 18" aria-hidden="true"><rect x="2" y="2" width="50" height="14" rx="4" fill="#18191b" stroke="#3a3d44"/></svg><span>a step; six sides make a gate</span></div>
        <div>${ln('', '#6b6f79')}<span>a route, labeled with its answer</span></div>
        <div>${ln('7 4', '#ff9592')}<span>an error, its reason on the label</span></div>
        <div>${ln('10 3 2 3', '#ff9592')}<span>a loop with no <code>max</code></span></div>
        <div><svg viewBox="0 0 54 18" aria-hidden="true"><path d="M10,2 L22,14" stroke="#ff9592" stroke-dasharray="3 3" stroke-width="1.6"/><circle cx="24" cy="15" r="3" fill="none" stroke="#ff9592" stroke-width="1.6"/></svg><span>a stub: an answer with no route</span></div>
        <div>${ln('', '#71d083')}<span>running: an answer just took it</span></div>
        <div><svg viewBox="0 0 54 18" aria-hidden="true"><path d="M2,9 H46" stroke="#6b6f79" stroke-width="1.8"/><circle cx="24" cy="9" r="5" fill="#9eb1ff" stroke="#111113" stroke-width="2"/></svg><span>running: a send on the way</span></div>
      </div>`;
    };
    const runsHtml = () => (jobs.size ? `<h4>runs</h4><div class="btns">${[...jobs].map(([n, j]) => `<button type="button" data-open="${esc(n)}" ${n === open ? 'disabled' : ''}><code class="r-job">${esc(n)}</code> <span class="vc-badge ${esc(j.run.status)}">${esc(j.run.status)}</span><small>${n === open ? 'open now' : 'open its pane'}</small></button>`).join('')}</div>` : '');

    function renderRail() {
      const s = open ? jobs.get(open).run.state() : null;
      const sig = JSON.stringify([open, s && s.status, saved, [...jobs].map(([n, j]) => [n, j.run.status]), nextName()]);
      if (sig !== railSig) {
        railSig = sig;
        railStatic.innerHTML = open
          ? `<h4>awkward cases for <code class="r-job">${esc(open)}</code></h4>
            <div class="btns">${Flow.injections.map((k) => `<button type="button" data-inj="${esc(k)}" ${s.status !== 'running' ? 'disabled' : ''}>${esc(INJECT_SAYS[k] || k)}<small class="mono">${esc(k)}</small></button>`).join('')}</div>
            ${s.status !== 'running' ? '<p class="note">The run has ended, so these do nothing now.</p>' : ''}${runsHtml()}`
          : `<h4>start from</h4>
            <div class="btns">${SAMPLES.map(([k, t, n]) => `<button type="button" data-sample="${k}">${esc(t)}<small>${esc(n)}</small></button>`).join('')}</div>
            ${saved.length ? `<h4>scripts you saved</h4><div class="btns">${saved.map((n) => { const p = Flow.describe(n); const w = `${n}${Object.keys(p.args).map((a) => ` --${a} 7`).join('')} as ${nextName()}`; return `<button type="button" class="word" data-put="${esc(w)}">${esc(w)}<small>put it on the line</small></button>`; }).join('')}</div>` : ''}
            ${runsHtml()}
            <h4>awkward cases</h4>
            <p class="note">These act on a run. Run a flow first; its pane opens in place of the line, and these come alive here.</p>
            <h4>how the graph draws a line</h4>${legend()}`;
      }
      if (!open) { railState.innerHTML = ''; return; }
      const steps = s.steps.map((x) => `<tr><td><code class="r-step">${esc(x.name)}</code></td><td><span class="vc-badge ${esc(x.status)}">${esc(x.status)}</span></td><td class="mono">${esc(x.case || '')}</td><td>${x.round || ''}</td><td>${x.handled}/${x.owed}</td><td>${x.inbox}</td></tr>`).join('');
      railState.innerHTML = `
        <h4>the run, whole</h4>
        <div class="row"><code class="r-job">${esc(s.name)}</code><span class="vc-badge ${esc(s.status)}">${esc(s.status)}</span><span>tick ${s.tick}, seed ${s.seed}</span></div>
        ${s.end ? `<p class="note">${prose(s.end.why)}</p>` : ''}
        <h4>round</h4>
        ${s.round ? `<div class="row">${prose(`keyed by \`${s.round.by}\`; round ${s.round.n}, head \`${s.round.value || 'none yet'}\``)}</div><div class="row">${prose(`heads seen: \`${s.round.seen.join(', ') || 'none'}\``)}</div>` : '<p class="note">No <code>by</code> in the flow, so answers are not matched to rounds.</p>'}
        <h4>steps</h4>
        <table><tr><th>step</th><th>state</th><th>last</th><th>round</th><th title="inputs taken / answers owed">took/owes</th><th>inbox</th></tr>${steps}</table>
        ${s.gates.length ? `<h4>gates</h4>${s.gates.map((g) => `<div class="row">${prose(`\`${g.name}\` waits for ${g.members.join(', ')}; has ${g.got.join(', ') || 'nothing'}${g.decided ? ', decided' : ''}`)}</div>`).join('')}` : ''}
        <h4>caps</h4>${s.caps.length ? s.caps.map((c) => `<div class="row"><code>${esc(c.id)}</code><span>${c.used} of ${c.max} used</span></div>`).join('') : '<p class="note">No route here has a max.</p>'}
        <h4>sends on the way</h4>${s.pending.length ? s.pending.map((p) => `<div class="row">${prose(`\`${p.from}\` to \`${p.to}\` \`${Flow.fmt(p.value)}\`, arrives at tick ${p.at}`)}</div>`).join('') : '<p class="note">Nothing on the way.</p>'}
        ${Object.keys(s.held || {}).length ? `<h4>held routes</h4>${Object.entries(s.held).map(([id, why]) => `<div class="row"><code>${esc(id)}</code> ${prose(why)}</div>`).join('')}` : ''}
        <h4>declarations</h4><div class="row"><code>${esc(Object.entries(s.declarations).map(([n, v]) => `${n} ${v}`).join(', '))}</code></div>
        <details${railDetailsOpen ? ' open' : ''}><summary>the state as data</summary><pre>${esc(JSON.stringify({ ...s, trace: `${s.trace.length} events, under the graph` }, null, 2))}</pre></details>`;
      railState.querySelector('details').addEventListener('toggle', (e) => { railDetailsOpen = e.target.open; });
    }

    railStatic.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.sample || b.dataset.put) {
        if (open) closeJob();
        setText(b.dataset.sample ? Flow.samples[b.dataset.sample] : b.dataset.put);
        input.focus();
      } else if (b.dataset.open) {
        openJob(b.dataset.open);
      } else if (b.dataset.inj && open) {
        const r = jobs.get(open).run.inject(b.dataset.inj);
        if (!r.ok) toast(prose(`That awkward case did nothing for \`${open}\` right now; the trace says why.`), 'awkward');
      }
    });
    statusEl.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'save') saveScript(saveName || 'land', input.value);
      if (b.dataset.act === 'run') submitLine();
      if (b.dataset.put) { setText(b.dataset.put); input.focus(); }
    });

    function renderCrumb() {
      const c = $('[data-crumb]');
      if (!open) {
        const going = [...jobs.values()].filter((j) => j.run.status === 'running').length;
        c.innerHTML = `<span>the line, with its graph drawn live above it</span>${going ? `<span>, and ${going} ${going === 1 ? 'run' : 'runs'} going behind it</span>` : ''}`;
        return;
      }
      const s = jobs.get(open).run.state();
      c.innerHTML = `<b>${esc(open)}</b><span class="vc-badge ${esc(s.status)}">${esc(s.status)}</span><span>tick ${s.tick}, clock ${playing ? 'running' : 'paused'}</span>`;
    }

    // ── the clock ──
    let acc = 0;
    let last = performance.now();
    let raf = 0;
    const tickAll = () => { for (const j of jobs.values()) if (!j.run.quiet()) j.run.tick(); };
    const loop = (now) => {
      acc += now - last;
      last = now;
      if (playing && acc >= speed) { acc = 0; tickAll(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    $('.vc-top').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'play') { playing = !playing; b.textContent = playing ? 'pause' : 'play'; b.setAttribute('aria-pressed', String(playing)); renderCrumb(); }
      if (b.dataset.act === 'step') tickAll();
    });
    $('[data-act=speed]').addEventListener('change', (e) => { speed = Number(e.target.value); });
    $('.vc-echo').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'back') closeJob();
      if (b.dataset.act === 'stop' && open) { const r = runWord(`stop ${open}`, 'button'); toast(r.html || ''); }
    });

    let seenSize = '';
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      clearTimeout(resizeT);
      resizeT = setTimeout(() => {
        const size = `${Math.round(graph.clientWidth / 24)}x${Math.round(graph.clientHeight / 24)}`;
        if (size === seenSize) return;
        seenSize = size;
        if (model && model.nodes) draw();
      }, 140);
    }) : null;
    if (ro) ro.observe(graph);

    // ── hello ──
    renderRail();
    renderCrumb();
    draw();
    renderStatus();
    setTimeout(() => input.focus(), 0);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(liveTimer);
      clearTimeout(resizeT);
      for (const t of timers) clearTimeout(t);
      if (ro) ro.disconnect();
      root.removeEventListener('click', onFixClick);
      for (const j of jobs.values()) { j.unsub(); if (j.run.status === 'running') j.run.stop('the page switched variants'); }
      style.remove();
      root.classList.remove('vc', 'running', 'opening');
      root.innerHTML = '';
    };
  }

  window.Variants = window.Variants || {};
  window.Variants.C = { name: 'Line plus a live graph', mount };
})();
