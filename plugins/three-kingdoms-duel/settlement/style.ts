export const settlementStyle = `
.score-reopen { display:block; width:100%; margin:0 0 10px; color:#ffe2a1; background:#33261c; border:1px solid #ae8551; }
.score-panel {
  width:min(930px,calc(100vw - 24px)); max-width:none; max-height:calc(100dvh - 24px); padding:0;
  background:#191d1c; color:#f1e5cc; border:1px solid #c6a267; border-radius:14px;
  font:14px/1.45 system-ui,sans-serif; font-variant-numeric:tabular-nums;
  box-shadow:0 24px 90px #0009,inset 0 0 0 4px #d1a96716; overscroll-behavior:contain;
}
.score-panel::backdrop { background:#0a100ede; }
.score-head { text-align:center; padding:20px 18px 16px; background:radial-gradient(ellipse at top,#84502180,transparent 75%),linear-gradient(#30241c,#211e19); border-bottom:1px solid #ae885447; }
.score-kicker { font-size:12px; color:#d6bd95; letter-spacing:.14em; }
.score-head:focus { outline:none; }
.score-head h2 { display:flex; justify-content:center; gap:12px; align-items:center; margin:4px 0; color:#ffdf94; font:800 clamp(22px,6vw,38px)/1.3 TableForgeUI,serif; letter-spacing:.1em; white-space:nowrap; }
.score-head h2::before,.score-head h2::after { content:''; width:13%; height:1px; background:linear-gradient(90deg,transparent,#c9a56c); }
.score-head h2::after { transform:rotate(180deg); }
.score-victors { overflow-wrap:anywhere; color:#ffecca; }
.score-body { display:grid; grid-template-columns:1.35fr 1fr; gap:18px; padding:18px; }
.score-board,.score-info { min-width:0; }
.score-row { width:100%; display:grid; align-items:center; grid-template-columns:34px minmax(0,1fr) 62px 46px 46px 54px; padding:8px; text-align:center; }
.score-columns { color:#c5baa4; font-size:12px; }
button.score-row { background:transparent; border:1px solid transparent; color:#e3dac8; font:inherit; border-bottom-color:#ffffff12; }
button.score-row:hover { background:#ffffff09; }
button.score-row[aria-pressed=true] { background:linear-gradient(90deg,#7850205e,#d5a3530d); border-color:#caa264a6; }
.score-player { display:grid; text-align:left; padding-left:6px; min-width:0; }
.score-player>* { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.score-player small { color:#c0b7a4; margin-top:2px; font-size:12px; }
.score-player b,.score-row>b { color:#ffda87; }
.score-row>b { font-size:19px; }
.score-info { background:#232a27; border-radius:10px; padding:16px; border:1px solid #d2c29829; }
.score-profile { display:flex; align-items:center; gap:12px; color:#cfc4a9; font-size:13px; overflow-wrap:anywhere; }
.score-profile img { width:48px; height:56px; border-radius:6px; border:1px solid #c69f65; object-fit:cover; object-position:50% 16%; }
.score-profile strong { color:#fff1d7; font-size:18px; }
.score-profile b { margin-left:auto; font-size:clamp(16px,4.8vw,21px); color:#ffda87; white-space:nowrap; }
.score-honors { display:flex; gap:5px; flex-wrap:wrap; margin:10px 0; }
.score-honors span { padding:2px 6px; font-size:12px; border:1px solid #c8995759; border-radius:4px; color:#f7d28f; background:#9b65252b; }
.score-line { display:grid; grid-template-columns:auto 1fr auto; align-items:center; gap:6px 10px; padding-top:10px; }
.score-line>span { color:#bdbfb4; font-size:12px; }
.score-line b { font-weight:600; font-size:13px; color:#ffe3ac; }
.score-track { grid-column:1/-1; height:4px; border-radius:4px; background:#ffffff15; overflow:hidden; }
.score-track span { display:block; height:100%; background:linear-gradient(90deg,#b78445,#f1ce83); }
.score-penalty { margin-top:10px; font-size:13px; color:#ffac95; }
.score-footer,.score-actions { display:flex; align-items:center; gap:10px; }
.score-footer { position:sticky; bottom:0; z-index:2; background:#191d1c; border-top:1px solid #ae885447; padding:14px 18px; justify-content:space-between; flex-wrap:wrap; }
.score-rules { margin:0; padding:0; font-size:13px; line-height:1.7; color:#d4cab6; }
.score-rules[open] { flex-basis:100%; max-height:35dvh; overflow:auto; }
.score-rules summary { color:#e5c489; }
.score-actions { margin-left:auto; }
.score-actions button { padding:8px 22px; min-height:38px; }
.score-actions button:first-child { color:#e4c896; border:1px solid #92794d; background:none; }
@media(max-width:760px) {
  .score-body { grid-template-columns:100%; gap:12px; padding:10px; }
  .score-head { padding:12px; }
  .score-row { grid-template-columns:28px minmax(0,1fr) 52px 33px 33px 46px; padding:5px 2px; }
  .score-row>b { font-size:17px; }
  .score-profile { gap:8px; }
  .score-columns { font-size:11px; }
  .score-board { max-height:max(172px,31dvh); overflow:auto; }
  .score-columns { position:sticky; top:0; background:#191d1c; }
  .score-info,.score-footer { padding:12px; }
  .score-actions button { padding:6px 9px; }
  .score-footer { padding:9px; }
  .score-actions { gap:6px; }
  .score-row:focus-visible { outline-offset:-2px; }
  .score-line { gap:5px 7px; }
}
`;
