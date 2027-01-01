export const roomStyle = `
:host { display: block; color: #eee1c9; font-family: TableForgeUI, sans-serif; }
* { box-sizing: border-box; }
article { border: 1px solid #6d5642; border-radius: 16px; padding: clamp(13px, 4vw, 30px); background: #26201d; }
header, .actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
h1, h2, h3, p { margin: 0; }
h1, h2 { font-family: TableForgeUI, sans-serif; }
h1 { color: #ffdf9b; }
p, header { margin-bottom: 8px; }
section, form { margin-top: 14px; }
label { display: grid; gap: 5px; margin-bottom: 9px; }
input, select { padding: 8px; max-width: 100%; color: inherit; background: #1a1714; border: 1px solid #7e674c; border-radius: 6px; font: inherit; }
button { color: #221912; background: #edc785; border: 0; font: inherit; font-weight: 600; border-radius: 7px; padding: 9px 13px; min-height: 42px; cursor: pointer; }
button:disabled { cursor: default; opacity: .5; }
button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid #ffe5a5; outline-offset: 2px; }
.banner { border: 1px solid #755e47; border-radius: 8px; padding: 12px; background: #342923; }
.actions { justify-content: flex-start; margin-top: 12px; }
details, ul { margin: 12px 0; padding-inline-start: 20px; }
summary { cursor: pointer; }


.pool-lineup, .pool-editor { border: 1px solid #806b51; border-radius: 7px; padding: 9px 12px; margin-inline: 0; }
.pool-lineup ul { margin: 6px 0 0; }
.pool-editor input { width: min(8rem, 100%); }
.pool-editor p { font-size: .88rem; }
article.at-table { padding: 0; border: 0; border-radius: 0; background: transparent; }
.duel-play-layer { position: fixed; inset: 0; z-index: 30; pointer-events: none; overflow: hidden; }
.duel-play-layer .duel-play-card { position: absolute; left: 0; top: 0; width: var(--hand-card-width, 130px); height: var(--hand-card-height, 180px); min-height: 0; max-width: none; margin: 0; pointer-events: none; transition: none; will-change: transform; }
.duel-play-layer .duel-play-card.back { background: #364f41 var(--card-back-background) center / 100% 100% no-repeat; }
.duel-play-layer .duel-play-card.has-actor { overflow: visible; }
.duel-play-layer .duel-card-actor { position: absolute; top: calc(100% + 3px); left: 0; right: 0; margin: auto; }
.duel-play-layer .duel-judgment-card-actors { position: absolute; top: calc(100% + 3px); left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 2px; pointer-events: none; }
.duel-play-layer .duel-judgment-card-actors .duel-card-actor { position: static; margin: 0; }
@media (max-width: 800px) { .duel-play-layer .duel-judgment-card-actors .duel-card-actor { padding-inline: 1px; font-size: .65rem; } }
.duel-table {
  --seat-width: 150px;
  --seat-height: 210px;
  --table-space: clamp(7px, 1.4vw, 19px);
  display: grid; grid-template-rows: minmax(min-content, 1fr) auto; gap: 0;
  position: relative; isolation: isolate; overflow: hidden; min-width: 0;
  margin: 0; border-radius: 12px; border: 1px solid #406053;
  color: #e7e4d4; background: var(--table-background) center / cover no-repeat, radial-gradient(ellipse at 50% 45%, #324d3d, #182a24 76%);
}
.at-table .duel-table { block-size: 100dvh; border: 0; border-radius: 0; overflow-y: auto; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.duel-room-name { color: #f3d39a; overflow-wrap: anywhere; }
.duel-round-number { color: #c8bfaa; font-size: .84rem; }
.duel-turn-status { color: #f0d294; font-size: .92rem; }
.duel-result-banner { position: absolute; z-index: 7; top: 12%; left: 50%; transform: translateX(-50%); display: grid; justify-items: center; gap: 3px; width: min(460px, calc(100% - 32px)); max-height: 38%; overflow: auto; padding: clamp(10px, 2vh, 20px) 20px; border: 1px solid #e9bf70; border-radius: 12px; color: #fff1cc; background: linear-gradient(135deg, #241912f5, #533220f5 50%, #241912f5); box-shadow: 0 10px 35px #000b, 0 0 24px #e4ad4b55, inset 0 0 0 3px #e9bf702b; text-align: center; pointer-events: none; }
.duel-result-caption { color: #e4c18a; font-size: clamp(.7rem, 2vh, .9rem); letter-spacing: .3em; }
.duel-result-title { color: #ffe4a1; font-size: clamp(1.5rem, 5vh, 3rem); line-height: 1.1; text-shadow: 0 2px 8px #d88a31a0; }
.duel-result-winners { max-width: 100%; font-size: clamp(.8rem, 2.5vh, 1.1rem); line-height: 1.4; overflow-wrap: anywhere; }
.duel-connection-status { position: absolute; top: -20px; right: 0; z-index: 4; padding: 1px 4px; border-radius: 3px; color: #ffe2a2; background: #57231de8; font: 700 .7rem/1.3 TableForgeUI, sans-serif; white-space: nowrap; pointer-events: none; }
.duel-toolbar { position: relative; z-index: 3; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding-inline: 4px; }
.duel-hero-picker { position: absolute; z-index: 8; top: 20%; left: 50%; transform: translateX(-50%); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; width: min(90%, 600px); padding: 18px; border: 1px solid #887451; border-radius: 8px; background: #222723f2; box-shadow: 0 10px 25px #0008; }
.duel-shared-picker { position: fixed; z-index: 9; top: 50%; left: 50%; transform: translate(-50%, -50%); display: grid; justify-items: center; gap: 12px; width: min(90vw, 680px); max-height: 85dvh; overflow: auto; padding: 18px; box-sizing: border-box; border: 1px solid #b39667; border-radius: 8px; background: #222723f5; box-shadow: 0 12px 40px #000b; }
.duel-shared-picker[hidden], .duel-hero-picker[hidden] { display: none; }

.duel-zone-picker { justify-items: stretch; background: var(--table-background) center / cover no-repeat, radial-gradient(ellipse at 50% 45%, #324d3d, #182a24 76%); }
.duel-zone-group { display: grid; gap: 6px; }
.duel-zone-picker .duel-zone-cards { flex-wrap: wrap; justify-content: flex-start; overflow: visible; padding: 8px 5px; row-gap: 14px; }
.duel-zone-picker .duel-zone-cards .duel-table-card { pointer-events: auto; cursor: pointer; zoom: .8; transition: transform .16s, box-shadow .16s; }
.duel-zone-picker[data-zone-count="2"] .duel-zone-cards .duel-table-card { zoom: .68; }
.duel-zone-picker[data-zone-count="3"] .duel-zone-cards .duel-table-card { zoom: .56; }
.duel-zone-picker .duel-zone-cards .duel-table-card:not(:disabled):hover, .duel-zone-picker .duel-zone-cards .duel-table-card:focus-visible { transform: translateY(-5px); outline: 3px solid #ffe095; outline-offset: -3px; box-shadow: 0 5px 12px #0009; }
.duel-shared-cards { display: flex; justify-content: safe center; gap: 6px; max-width: 100%; overflow-x: auto; }
.duel-zone-picker .duel-shared-cards.many { display: grid; grid-template-columns: repeat(var(--card-columns), max-content); overflow-x: auto; }
.duel-shared-cards .duel-shared-card { width: 130px; zoom: .8; }
.duel-shared-cards .duel-shared-selected { position: relative; filter: brightness(.8); cursor: default; pointer-events: none; transition: none; }
.duel-zone-picker .duel-shared-cards .duel-shared-selected:hover { transform: none; outline: none; box-shadow: none; }
.duel-shared-owner { position: absolute; z-index: 5; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: 95%; padding: 4px 7px; border-radius: 4px; color: #fff0c5; background: #202b24e8; font: 700 1rem TableForgeUI, sans-serif; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }

.duel-shared-cards button.duel-shared-card:hover, .duel-shared-cards button.duel-shared-card:focus-visible { outline: 3px solid #ffe095; outline-offset: -3px; }
@media (max-width: 800px) { .duel-shared-cards .duel-shared-card { width: 96px; } }
@media (max-width: 480px) { .duel-shared-cards .duel-shared-card { width: 84px; } }
.duel-hero-picker strong { flex-basis: 100%; text-align: center; }
.duel-log-dialog { position: fixed; z-index: 20; top: 12%; right: 5%; width: min(90vw, 680px); height: min(65dvh, 500px); max-width: calc(100vw - 16px); max-height: calc(100dvh - 16px); box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; border: 1px solid #987244; border-radius: 8px; color: #352419; background: #e6d5ad var(--equipment-background) center / 100% 100% no-repeat; box-shadow: 0 12px 40px #000b; }
.duel-log-dialog[hidden] { display: none; }
.duel-log-heading { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; color: #492d1e; background: transparent; border-bottom: 1px solid #98724480; cursor: move; touch-action: none; user-select: none; }
.duel-log-controls { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.duel-log-hero-toggle { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: .8rem; white-space: nowrap; }
.duel-log-content { flex: 1; min-height: 0; overflow: auto; padding: 0 20px 16px; }
.duel-log-resize { position: absolute; right: 0; bottom: 0; width: 20px; height: 20px; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 50%, #795936 51%, #795936 57%, transparent 58%, transparent 68%, #795936 69%, #795936 75%, transparent 76%); }
.duel-log-list { padding-inline-start: 2.5em; margin: 12px 0 0; line-height: 1.6; overflow-wrap: anywhere; }
.duel-log-list li { padding: 3px 0; border-bottom: 1px solid #805d3833; }
.duel-log-time { position: relative; display: inline-block; margin-right: .7em; color: #70553c; font-variant-numeric: tabular-nums; }
.duel-log-elapsed { position: absolute; right: 100%; top: -.7em; color: #99502c; font: 700 .65em/1 system-ui, sans-serif; white-space: nowrap; pointer-events: none; }
.duel-log-identity { display: inline-block; width: 1.6em; height: 1.6em; object-fit: contain; vertical-align: -.45em; margin-inline: .15em; }
.duel-log-player { color: #7b3022; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; font-weight: 700; }
.duel-log-card, .duel-log-skill { color: inherit; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
button.duel-log-skill { display: inline; padding: 0; border: 0; background: none; font: inherit; border-radius: 0; }
button.duel-log-skill:focus-visible { outline: 2px solid #99502c; outline-offset: 2px; }
.duel-skill-detail { position: fixed; z-index: 110; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(720px, calc(100vw - 24px)); max-height: min(85dvh, 800px); display: flex; flex-direction: column; overflow: hidden; color: #492d1e; border: 1px solid #987244; border-radius: 8px; background: #ead8b4 var(--equipment-background) center / cover; box-shadow: 0 10px 35px #0009; }
.duel-skill-detail[hidden] { display: none; }
.duel-skill-detail.opening { animation: duel-scroll-unroll .55s cubic-bezier(.2,.7,.25,1) both; }
@keyframes duel-scroll-unroll { from { clip-path: inset(0 49% 0 49% round 8px); opacity: .5; } to { clip-path: inset(0 0 0 0 round 8px); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .duel-skill-detail.opening { animation: none; } }
.duel-skill-detail-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-bottom: 1px solid #98724480; }
.duel-skill-detail-body { display: flex; gap: 16px; min-height: 0; padding: 16px; overflow: auto; overscroll-behavior: contain; }
.duel-skill-detail-image-button { flex: 0 0 min(42%, 270px); height: fit-content; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
.duel-skill-detail-image { display: block; width: 100%; height: auto; border-radius: 4px; }
.duel-skill-detail-image-button:focus-visible { outline: 3px solid #99502c; outline-offset: 3px; }
.duel-skill-detail-faq { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.7; }
.duel-skill-image-viewer { position: fixed; z-index: 120; inset: 10px; display: flex; flex-direction: column; overflow: hidden; color: #f1e1bd; background: #1c1a18f5; border: 1px solid #987244; border-radius: 6px; box-shadow: 0 10px 35px #000a; }
.duel-skill-image-viewer[hidden] { display: none; }
.duel-skill-image-heading { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; }
.duel-skill-image-scroll { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; }
.duel-skill-image-original { display: block; width: auto; height: auto; max-width: none; }
@media (max-width: 520px) { .duel-skill-detail-body { flex-direction: column; } .duel-skill-detail-image-button { flex: none; width: min(100%, 240px); align-self: center; } }
.duel-log-suit.red { color: #b62323; } .duel-log-suit.black { color: #1c1917; }
.duel-log-health { display: inline-block; width: 1.1em; height: 1.1em; object-fit: contain; vertical-align: -.2em; }
.duel-log-list .duel-pile.duel-log-card-back { display: inline-block; width: .8em; height: 1.1em; min-width: 0; margin-inline: .1em; border-radius: .12em; box-shadow: none; vertical-align: -.2em; }
.duel-hint { grid-column: 1 / -1; min-height: 20px; line-height: 20px; color: #d6cfb3; font-size: .95rem; }
.duel-hint.own { color: #ffe59e; animation: duel-hint-pulse 1.8s ease-in-out infinite; }
@keyframes duel-hint-pulse { 50% { color: #fff5c5; text-shadow: 0 0 8px #ffd466; } }
@media (prefers-reduced-motion: reduce) { .duel-hint.own { animation: none; } }
button.quiet { background: #293b31; color: #ead9ae; border: 1px solid #597060; }
.duel-table-tools { position: fixed; z-index: 12; top: max(6px, env(safe-area-inset-top)); right: max(6px, env(safe-area-inset-right)); display: flex; gap: 6px; }
.duel-menu { position: relative; margin: 0; padding: 0; }
.duel-fullscreen, .duel-menu summary {
  display: grid; place-items: center; min-width: 48px; min-height: 40px; padding: 6px 9px;
  list-style: none; border: 1px solid #b49a69; color: #f1d9a8; border-radius: 6px;
  background: #222723ed; font-size: .84rem; white-space: nowrap; box-shadow: 0 3px 12px #0007;
}
.duel-fullscreen { display: flex; justify-content: center; align-items: center; gap: 5px; font-weight: 500; touch-action: manipulation; }
.duel-fullscreen svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.duel-fullscreen[aria-pressed="true"] { color: #ffe5a5; background: #40321fee; border-color: #e6bc70; }
.duel-fullscreen-help { position: fixed; inset: 0; z-index: 130; margin: auto; width: min(350px, 92vw); max-height: 88dvh; overflow: auto; padding: 20px; border: 1px solid #b49a69; border-radius: 12px; color: #ede4d1; background: #202724; box-shadow: 0 10px 36px #0009; }
.duel-fullscreen-help::backdrop { background: #050907b0; }
.duel-fullscreen-help strong { color: #ffe1a1; font-size: 18px; }
.duel-fullscreen-help p { margin: 12px 0; line-height: 1.65; font-size: 14px; }
.duel-fullscreen-help button { width: 100%; margin-top: 4px; }
.duel-menu summary::-webkit-details-marker { display: none; }
.duel-menu-panel {
  position: absolute; inset: calc(100% + 6px) 0 auto auto; width: min(285px, calc(100vw - 12px));
  max-height: calc(100dvh - 60px); overflow-y: auto; overscroll-behavior: contain;
  background: #222723; border: 1px solid #887451; border-radius: 8px;
  padding: 12px; font-size: .84rem; box-shadow: 0 10px 22px #0d1110a0;
}
.duel-menu-info { display: grid; gap: 4px; margin-bottom: 10px; padding-bottom: 10px; border-bottom: 1px solid #806b5177; }
.duel-menu-panel .duel-log-button { display: block; width: 100%; min-height: 36px; margin: 0 0 10px; padding: 6px 9px; font-size: .84rem; }
.duel-menu-panel ol { padding-inline-start: 20px; margin: 8px 0; }
.duel-menu-panel button { margin: 3px 6px 0 0; }
.duel-audio-settings { margin: 0 0 10px; padding: 8px 10px 4px; border: 1px solid #806b51; border-radius: 6px; }
.duel-audio-settings legend { color: #f1d9a8; padding: 0 4px; }
.duel-audio-setting { display: grid; grid-template-columns: 1fr auto; gap: 3px 8px; margin: 4px 0 8px; }
.duel-audio-setting output { font-variant-numeric: tabular-nums; color: #e7cf9b; }
.duel-audio-setting input { grid-column: 1 / -1; width: 100%; margin: 0; padding: 0; accent-color: #d4ad69; cursor: pointer; }
.duel-stage {
  display: grid; grid-template: auto minmax(min-content,1fr) / minmax(0,1fr);
  gap: var(--table-space); min-width: 0; align-content: stretch; padding: var(--table-space);
}
.duel-stage.has-sides { grid-template-columns: calc(var(--seat-width) + 50px) minmax(0,1fr) calc(var(--seat-width) + 50px); }
.duel-rail { display: flex; gap: clamp(6px,1.5vw,24px); align-items: center; min-width: 0; min-height: 0; }
.duel-rail.north { grid-row: 1; grid-column: 1 / -1; justify-content: space-evenly; overflow-x: auto; padding: 20px 62px 16px 29px; }
.duel-rail.north > * { flex: 0 0 var(--seat-width); }
.duel-rail.west, .duel-rail.east { grid-row: 2; padding: 20px 29px 16px 20px; overflow-y: auto; justify-content: space-evenly; }
.duel-rail.west { grid-column: 1; flex-direction: column-reverse; }
.duel-rail.east { grid-column: 3; flex-direction: column; }
.duel-rail.west > *, .duel-rail.east > * {
  flex: 0 0 auto;
}
.duel-field {
  grid-row: 2; grid-column: 1; display: grid; align-items: center; justify-self: center; width: min(100%, 880px);
  grid-template-columns: minmax(36px, 1fr) minmax(0, 5fr) minmax(36px, 1fr); min-height: clamp(76px, 15dvh, 148px);
  align-self: stretch; gap: clamp(4px,1vw,18px);
  border: 1px solid #9aa68245; border-radius: 45%; box-shadow: inset 0 0 50px #13211b66;
}
.has-sides .duel-field { grid-column: 2; }
.duel-target {
  position: absolute; top: 5px; right: 4px; color: #ffe7c0; border: 1px solid #ce9261;
  background: #553b2be8; padding: 3px 4px; min-height: 24px; font-size: .7rem;
}
.duel-target[aria-pressed="true"] { background: #963f2c; }
.duel-target:disabled { visibility: hidden; }
.duel-target.duel-target-overlay { position: absolute; inset: 0; z-index: 5; width: 100%; height: 100%; padding: 0; border: 0; border-radius: inherit; background: transparent; cursor: pointer; }
.duel-target.duel-target-overlay:hover { background: #ffd45a26; }
.duel-target.duel-target-overlay:focus-visible { outline: 3px solid #fff1a6; outline-offset: 2px; }
.duel-target.duel-target-overlay[aria-pressed="true"] { background: #e76b242b; }
.duel-identity-mark, .duel-mark-choices { --mark: #c3cbd1; }
button[data-role="忠臣"] { --mark: #ffcf61; }
button[data-role="反贼"] { --mark: #76ed9f; }
button[data-role="内奸"] { --mark: #dcadff; }
.duel-seat > button.duel-camp.duel-identity-mark {
  position: absolute; inset: 4px auto auto 4px; z-index: 7; width: 27px; height: 27px; min-height: 0;
  padding: 0; border: 1px dashed currentColor; border-radius: 5px; color: var(--mark); background: #10171bf5;
  font: 800 16px/1 TableForgeUI, sans-serif; box-shadow: 0 1px 4px #000b; white-space: nowrap;
}
.duel-seat > button.duel-camp.duel-identity-mark[data-role="未知"] { text-indent: .32em; }
.duel-seat > button.duel-camp.duel-identity-mark.weak { color: color-mix(in srgb, var(--mark) 65%, white); font-size: 13px; letter-spacing: -.1em; text-indent: .28em; }
.duel-seat > button.duel-camp.duel-identity-mark.manual { border: 2px solid var(--mark); }
.duel-identity-mark.manual::after { content: ''; position: absolute; right: -2px; bottom: -2px; border: 4px solid transparent; border-bottom-color: currentColor; border-right-color: currentColor; }
.duel-seat > button.duel-camp.duel-identity-mark:hover { background: #323a3d; }
.duel-mark-dialog { padding: 0; width: min(330px, 94vw); color: #fff0ca; background: #1b211f; border: 1px solid #aa905f; border-radius: 12px; box-shadow: 0 12px 50px #0009; }
.duel-mark-dialog::backdrop { background: #08060199; }
.duel-mark-dialog > div { padding: 18px; overflow-wrap: anywhere; }
.duel-mark-dialog > div > button { float: right; font-size: 24px; min-height: 34px; padding: 0 10px; margin: -6px -8px 0 0; background: transparent; color: inherit; }
.duel-mark-dialog p { color: #c7c7bc; margin: 8px 0 16px; font-size: 14px; }
.duel-mark-dialog small { display: block; text-align: center; color: #bdbaae; margin-top: 12px; }
.duel-mark-choices { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; }
.duel-mark-choices button { color: var(--mark); padding: 6px 2px; border: 1px solid #ffffff30; background: #ffffff09; }
.duel-mark-choices button:last-child { grid-column: 1 / -1; --mark: #ffe6b0; }
.duel-mark-choices button:hover, .duel-mark-choices button[aria-pressed="true"] { border-color: currentColor; background: #ffffff18; }
@media (max-width: 600px), (max-height: 480px) {
  .duel-seat > button.duel-camp.duel-identity-mark { inset: 2px auto auto 2px; width: 22px; height: 22px; font-size: 14px; }
  .duel-seat > button.duel-camp.duel-identity-mark.weak { font-size: 11px; }
}
.duel-south {
  display: grid; grid-template-columns: var(--seat-width) minmax(0,1fr) var(--seat-width); align-items: center;
  gap: var(--table-space); min-width: 0; padding: 7px var(--table-space) var(--table-space);
  border-top: 1px solid #887451a8; background: transparent;
}
.duel-hand-area { display: grid; min-width: 0; }
.duel-pile {
  display: grid; place-content: center; gap: 2px; border-radius: 7px;
  width: clamp(34px, 6.5vw, 64px); height: clamp(47px, 9vh, 79px);
  text-align: center; justify-self: center; border: 1px solid #af9767; color: #e4cf9e;
}
.duel-pile strong { font-family: TableForgeUI, sans-serif; font-size: 1.24rem; }
.duel-pile span { font-size: .7rem; }
.duel-pile.draw { background: repeating-linear-gradient(135deg,#364f41 0 5px,#2b4237 5px 10px); box-shadow: 2px 2px #ad9569, 4px 4px #2d3e36; }
.duel-pile.discard { background: #18292399; border-style: dashed; }
.duel-center { position: relative; display: grid; align-content: center; justify-items: center; gap: 4px; min-width: 0; min-height: 56px; color: #d3c6a1; }
.duel-waiting { display: grid; justify-items: center; gap: 2px; max-width: min(100%, 420px); padding: 5px 12px; border: 1px solid #d4b57877; border-radius: 7px; color: #f4e7ca; background: #1d211fdc; text-align: center; font-size: clamp(.72rem, 1.4vw, .88rem); line-height: 1.35; overflow-wrap: anywhere; }
.duel-toolbar > .duel-waiting { position: absolute; z-index: 3; left: 50%; bottom: -3px; transform: translateX(-50%); width: min(100%, 600px); max-width: 100%; pointer-events: none; }
.duel-waiting.own { color: #ffe59e; border-color: #f2c76a; background: #443016ed; animation: duel-wait-pulse 1.8s ease-in-out infinite; }
.duel-waiting span { color: #e0d3b6; font-size: .9em; }
@keyframes duel-wait-pulse { 50% { border-color: #fff0ad; background-color: #795017f2; box-shadow: 0 0 14px #ffd466a6; } }
@media (prefers-reduced-motion: reduce) { .duel-waiting { animation: none; } }
.duel-revealed { display: flex; justify-content: safe center; gap: 4px; width: 100%; max-width: 100%; overflow-x: auto; }
.duel-pile.discard { cursor: pointer; }
.duel-pile.discard:focus-visible { outline: 3px solid #fff1a6; outline-offset: 3px; }
.duel-discard-dialog { width: min(90vw, 760px); max-height: 85dvh; overflow: auto; padding: 18px; border: 1px solid #b39667; border-radius: 8px; color: #fff0ca; background: #222723; box-shadow: 0 12px 40px #000b; }
.duel-discard-dialog::backdrop { background: #0009; }
.duel-discard-dialog-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.duel-discard-list { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 8px; overflow: visible; }
.duel-revealed.many { display: grid; grid-template-columns: repeat(var(--card-columns), max-content); justify-content: safe center; }
.duel-clash-slots { display: grid; grid-template-columns: repeat(2, var(--hand-card-width, 130px)); justify-content: center; gap: 4px; }
.duel-clash-slot { position: relative; width: var(--hand-card-width, 130px); height: calc(var(--hand-card-height, 180px) + 26px); }
.duel-harvest-active .duel-clash-slot[data-clash-slot="secondary"] { z-index: 10; pointer-events: none; }
.duel-discard-slot { position: absolute; z-index: 6; top: 50%; left: 50%; transform: translate(-50%, -50%); width: calc(2 * var(--hand-card-width, 130px) + 4px); height: var(--hand-card-height, 180px); pointer-events: none; }
.duel-discard-slot > .duel-card-actor { position: absolute; top: calc(var(--hand-card-height, 180px) * var(--discard-card-scale, 1) + 3px); left: 50%; transform: translateX(-50%); }
.duel-center .duel-clash-card { position: absolute; top: 0; transform-origin: top center; }
.duel-center .duel-clash-card .duel-table-card { pointer-events: none; width: var(--hand-card-width, 130px); }
@media (max-width: 360px) { .duel-clash-slots { transform: scale(.85); } }
/* 群体牌从入场开始预留响应牌空间，响应牌进出时不重新居中已有的牌。 */
.duel-center .duel-revealed.group-use {
  justify-content: flex-start;
  padding-inline-start: max(0px, min(calc((100% - var(--hand-card-width, 130px)) / 2),
    calc(100% - var(--hand-card-width, 130px) - var(--hand-card-width, 130px) - 4px)));
}
.duel-center .duel-center-card { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; align-content: start; gap: 3px; flex: 0 0 var(--hand-card-width, 130px); width: var(--hand-card-width, 130px); min-width: 0; }
@media (max-width: 800px) {
  .duel-center .duel-revealed.group-use .duel-card-actor { padding-inline: 1px; font-size: .65rem; }
}
.duel-center .duel-revealed .duel-table-card { pointer-events: none; width: var(--hand-card-width, 130px); }
.duel-center .duel-center-mark { font: 1.9rem TableForgeUI, sans-serif; color: #d8c593; }
.duel-last-card {
  display: grid; place-items: center; width: 40px; height: 51px; border: 1px solid #b7794b;
  background: #e5bd83; color: #4a2518; box-shadow: inset 0 0 0 3px #edcf9e;
  font: 700 1.42rem TableForgeUI, sans-serif; border-radius: 5px;
}
.duel-flight { position: absolute; z-index: 5; left: 0; top: 0; width: 40px; height: 51px; pointer-events: none; }
.duel-flight .duel-impact-card { position: absolute; left: 0; top: 0; width: var(--hand-card-width, 130px); height: var(--hand-card-height, 180px); transform-origin: top left; }
.duel-damage { position: absolute; z-index: 4; right: 12%; top: 30%; color: #ffd0a4; font: 700 2rem TableForgeUI, sans-serif; text-shadow: 0 2px 8px #410d04; pointer-events: none; }
.duel-damage.recovery { color: #a7f6a2; text-shadow: 0 2px 8px #164b17; }
.duel-hand { display: flex; padding: 8px 4px 4px; gap: clamp(5px,1vw,5px); overflow-x: auto; min-height: 192px; scrollbar-width: thin; }
.duel-empty { margin: auto 0; color: #c6bfa9; }
@media (max-width: 620px) {
  .duel-toolbar { gap: 3px; }
  .duel-field { grid-template-columns: minmax(36px, 1fr) minmax(0, 5fr) minmax(36px, 1fr); }
  .duel-pile { min-width: 0; max-width: 100%; }
}
@media (max-width: 460px) {
  .duel-south { grid-template-columns: var(--seat-width) minmax(0,1fr) var(--seat-width); gap: 5px; padding-inline: 4px; }
  .duel-south [data-seat="self"] { grid-column: 3; grid-row: 1; }
  .duel-hand-area { grid-column: 1 / -1; grid-row: 2; }
  .duel-stage.has-sides { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .duel-stage.has-sides .duel-rail.west, .duel-stage.has-sides .duel-rail.east {
    width: calc(var(--seat-width) + 50px); max-width: 100%; align-items: start; overflow-x: auto;
  }
}

@media (max-height: 530px) {
  .duel-table { --table-space: 5px; }
  .duel-stage { row-gap: 4px; }
  .duel-field { min-height: 58px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}

/* Compact table: opponents flow in seat order above the field. */
@media (max-width: 800px) {
  .duel-table { --seat-width: clamp(90px, 21vw, 120px); --seat-height: calc(var(--seat-width) * 1.4); --table-space: 7px; }
  .at-table .duel-table { block-size: auto; min-block-size: 100dvh; overflow: visible; }
  .duel-stage, .duel-stage.has-sides {
    grid-template: none / repeat(auto-fit, minmax(var(--seat-width), 1fr));
    gap: 8px; padding-top: 48px; justify-items: center; align-content: start;
  }
  .duel-rail.north, .duel-rail.west, .duel-rail.east { display: contents; }
  .duel-field, .has-sides .duel-field {
    grid-row: auto; grid-column: 1 / -1; width: 100%; min-height: 70px;
  }
  .duel-south { grid-template-columns: minmax(0, var(--seat-width)) 1fr minmax(0, var(--seat-width)); }
  .duel-south [data-seat="self"] { grid-column: 3; grid-row: 1; }
  .duel-hand-area { grid-column: 1 / -1; grid-row: 2; }
  .duel-hand { min-height: 148px; overscroll-behavior-x: contain; }
  .duel-seat .duel-hero-detail-trigger { top: 2px; right: 2px; z-index: 4; width: 21px; height: 21px; font-size: .85rem; }
  .duel-toolbar { position: relative; z-index: 2; }
  .duel-hero-picker { position: fixed; top: 50%; transform: translate(-50%, -50%); max-height: min(75dvh, 520px); overflow: auto; }
  .duel-target { min-height: 36px; }
}
@media (max-width: 480px) {
  .duel-table { --seat-width: clamp(88px, 27vw, 108px); }
  .duel-stage.has-sides { grid-template-columns: repeat(auto-fit, minmax(var(--seat-width), 1fr)); }
  .duel-hand { min-height: 132px; }
}
@media (max-height: 530px) and (min-width: 801px) {
  .at-table .duel-table { block-size: auto; min-block-size: 100dvh; }
}

/* 横屏高度有限时，让对手集中在上方，手牌与本方武将、装备并排。 */
@media (orientation: landscape) and (max-height: 650px) {
  .duel-table { --seat-width: clamp(56px, 17dvh, 108px); --seat-height: calc(var(--seat-width) * 1.4); --table-space: 4px; }
  .at-table .duel-table { block-size: auto; min-block-size: 100dvh; overflow: visible; }
  .duel-table-tools { flex-direction: column-reverse; gap: 4px; }
  .duel-menu { z-index: 1; }
  .duel-fullscreen, .duel-menu summary { min-height: 36px; width: 56px; padding: 4px 2px; font-size: .75rem; }
  .duel-fullscreen[aria-pressed="true"] svg { display: none; }
  .duel-stage, .duel-stage.has-sides {
    grid-template: none / repeat(var(--opponent-count, 1), minmax(var(--seat-width), 1fr)) 56px;
    gap: 4px; padding: 14px 8px 4px; justify-items: center; align-content: start;
  }
  .duel-rail.north, .duel-rail.west, .duel-rail.east { display: contents; }
  .duel-field, .has-sides .duel-field { grid-row: auto; grid-column: 1 / -1; width: 100%; min-height: 0; }
  .duel-south { grid-template-columns: var(--seat-width) minmax(0, 1fr) var(--seat-width); gap: 4px; padding: 4px 6px; }
  .duel-south [data-seat="self"] { grid-column: 3; grid-row: 1; }
  .duel-hand-area { grid-column: 2; grid-row: 1; grid-template-columns: minmax(0, max-content) minmax(120px, 1fr); align-items: center; }
  .duel-hand-area > .duel-hint { grid-column: 2; grid-row: 1; min-width: 0; min-height: 16px; padding-inline: 4px; font-size: .78rem; line-height: 1.25; }
  .duel-connection-status { top: 27px; right: 2px; font-size: .58rem; }
  .duel-toolbar { grid-column: 1; grid-row: 1; gap: 3px; }
  .duel-hand { grid-column: 1 / -1; grid-row: 2; min-height: calc(var(--hand-card-height, 90px) + 10px); padding: 6px 4px 4px; }
  .duel-clash-slot { height: calc(var(--hand-card-height, 90px) + 14px); }
  .duel-harvest-picker .duel-shared-cards .duel-table-card { zoom: 1; }
}
@media (orientation: landscape) and (max-height: 350px) {
  .duel-table { --seat-width: clamp(48px, 15dvh, 56px); }
  .duel-fullscreen, .duel-menu summary { min-height: 34px; }
  .duel-stage, .duel-stage.has-sides { padding-top: 12px; }
  .duel-south { padding-block: 3px; }
  .duel-clash-slot { height: calc(var(--hand-card-height, 70px) + 12px); }
}

/* 移动端固定牌桌高度；空间不足时让牌桌区域和手牌各自滑动。 */
@media (max-width: 800px), (orientation: landscape) and (max-height: 650px) {
  .at-table .duel-table { block-size: 100dvh; min-block-size: 0; grid-template-rows: minmax(0, 1fr) auto; overflow: hidden; }
  .duel-stage, .duel-stage.has-sides { min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
  .duel-toolbar { flex-wrap: nowrap; min-width: 0; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; }
  .duel-toolbar > button { flex: 0 0 auto; }
  .duel-hand { scrollbar-width: none; }
  .duel-hint { max-height: 4.5em; overflow-y: auto; overflow-wrap: anywhere; scrollbar-width: none; overscroll-behavior: contain; }
  .duel-zone-picker .duel-zone-cards .duel-table-card { width: var(--hand-card-width, 65px); }
  .duel-stage::-webkit-scrollbar, .duel-toolbar::-webkit-scrollbar, .duel-hand::-webkit-scrollbar, .duel-hint::-webkit-scrollbar { display: none; }
}
/* Leave space for the fixed controls above the first opponent's nickname. */
@media (min-width: 801px) and (max-width: 1240px) and (min-height: 651px) {
  .at-table .duel-rail.north { padding-top: 58px; }
}
@media (max-width: 800px) and (orientation: portrait) {
  .at-table .duel-stage { margin-top: 46px; padding-top: 18px; }
  .duel-table { --seat-width: clamp(56px, 10dvh, 105px); --seat-height: calc(var(--seat-width) * 1.4); }
  .duel-stage::before { content: ''; grid-column: -2 / -1; grid-row: 1; pointer-events: none; }
  .duel-hand-area { position: relative; }
  .duel-hand-area > .duel-hint { position: absolute; z-index: 4; left: 0; right: calc(var(--seat-width) + 4px); bottom: calc(100% + 2px); max-height: var(--seat-height); }
  .duel-hand { min-height: calc(var(--hand-card-height, 122px) + 10px); padding: 6px 4px 4px; }
}

/* 等待房间与多游戏大厅统一，牌桌样式不受影响。 */
article:not(.at-table) { max-width:1040px; margin:0 auto; padding:28px; border:1px solid #eceaee; border-radius:18px; background:#fff; color:#272b38; font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif; box-shadow:0 9px 32px #3f365209; }
article:not(.at-table) .lobby-room-header { margin:0 0 24px; padding:20px 22px; border-radius:15px; background:#ece8ff; }
article:not(.at-table) .lobby-room-header h1 { color:#272b38; font:750 25px/1.3 system-ui,-apple-system,"Microsoft YaHei",sans-serif; }
article:not(.at-table) .lobby-room-header p { margin:7px 0 0; color:#6f6a85; font-size:14px; }
article:not(.at-table) :is(.lobby-room-header,.lobby-room-players,.lobby-room-actions,.room-options) button { min-height:42px; padding:9px 16px; border:0; border-radius:10px; background:#eeeafd; color:#6c55cf; font:650 14px system-ui,-apple-system,"Microsoft YaHei",sans-serif; }
article:not(.at-table) :is(.lobby-room-header,.lobby-room-players,.lobby-room-actions,.room-options) button:hover:not(:disabled) { background:#ded6fb; }
article:not(.at-table) :is(.lobby-room-header,.lobby-room-players,.lobby-room-actions,.room-options) :is(button,input,select):focus-visible { outline:3px solid #8a78ec; outline-offset:2px; }
article:not(.at-table) .lobby-room-content { display:grid; gap:16px; }
article:not(.at-table) .lobby-room-content > p { margin:0; color:#777486; font-size:14px; line-height:1.5; }
article:not(.at-table) .lobby-room-players { display:grid; gap:0; margin:0; padding:0; list-style:none; border:1px solid #efedf0; border-radius:14px; overflow:hidden; }
article:not(.at-table) .lobby-room-players li { display:flex; align-items:center; gap:12px; min-height:68px; padding:12px 16px; background:#fff; }
article:not(.at-table) .lobby-room-players li + li { border-top:1px solid #f0eff0; }
article:not(.at-table) .lobby-room-avatar { display:grid; place-items:center; flex:none; width:42px; height:42px; border-radius:14px; background:#eeeaff; color:#725bd4; font-weight:700; }
article:not(.at-table) .lobby-room-players li:nth-child(3n+2) .lobby-room-avatar { background:#fff0d9; color:#c58137; }
article:not(.at-table) .lobby-room-players li:nth-child(3n) .lobby-room-avatar { background:#e4f2ea; color:#4c9873; }
article:not(.at-table) .lobby-room-player-info { flex:1; min-width:0; display:grid; gap:4px; overflow-wrap:anywhere; }
article:not(.at-table) .lobby-room-player-info strong { font-size:15px; }
article:not(.at-table) .lobby-room-player-info small { color:#93939e; font-size:13px; }
article:not(.at-table) .lobby-room-player-status { color:#92919e; font-size:13px; white-space:nowrap; }
article:not(.at-table) .lobby-room-player-status.ready { color:#37976d; }
article:not(.at-table) .lobby-room-actions { justify-content:flex-start; gap:10px; margin:0; }
article:not(.at-table) .lobby-room-actions button:nth-child(2) { color:#fff; background:#7059d7; }
article:not(.at-table) .lobby-room-actions button:nth-child(2):hover:not(:disabled) { background:#5e47c6; }
article:not(.at-table) .room-options { margin:0; padding:16px; border:1px solid #efedf0; border-radius:14px; background:#fafafa; }
article:not(.at-table) .room-options summary { color:#6c55cf; font-weight:650; }
article:not(.at-table) .room-options form { display:grid; gap:10px; }
article:not(.at-table) .room-options label { color:#696a79; font-size:13px; }
article:not(.at-table) .room-options input:not([type="checkbox"]), article:not(.at-table) .room-options select { min-height:43px; padding:9px 12px; border:1px solid #e3e3e5; border-radius:10px; color:#353746; background:#fff; }
article:not(.at-table) .room-pack-summary { color:#696a79; font-size:13px; line-height:1.5; }
article:not(.at-table) .pack-editor { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px; }
article:not(.at-table) .pack-group { min-width:0; margin:0; padding:12px; border:1px solid #e3e3e5; border-radius:10px; }
article:not(.at-table) .pack-group legend { padding:0 4px; color:#696a79; font-size:13px; font-weight:600; }
article:not(.at-table) .pack-group .pack-option { display:flex; align-items:center; gap:8px; margin:6px 0; color:#353746; cursor:pointer; }
article:not(.at-table) .pack-option input { margin:0; accent-color:#7059d7; }
article:not(.at-table) :is(.pack-card-group,.pack-hero-group) { grid-column:1/-1; }
article:not(.at-table) .pack-hero-hint { margin:0 0 12px; color:#858394; font-size:12px; line-height:1.5; }
article:not(.at-table) .pack-hero-browser { display:grid; grid-template-columns:minmax(155px,200px) minmax(0,1fr); gap:12px; align-items:start; }
article:not(.at-table) .pack-hero-nav { display:grid; gap:7px; min-width:0; }
article:not(.at-table) .pack-hero-row { display:flex; align-items:center; gap:9px; min-width:0; padding:4px 4px 4px 9px; border:1px solid #eeedf3; border-radius:10px; background:#fff; }
article:not(.at-table) .pack-hero-row > input { flex:none; margin:0; accent-color:#7059d7; cursor:pointer; }
article:not(.at-table) .room-options .pack-hero-tab { display:grid; gap:4px; flex:1; min-width:0; min-height:0; padding:8px; text-align:left; background:transparent; color:#353746; }
article:not(.at-table) .room-options .pack-hero-tab:hover:not(:disabled), article:not(.at-table) .room-options .pack-hero-tab.active { background:#eeeafd; color:#5f49c2; }
article:not(.at-table) .pack-hero-tab strong { font-size:13px; overflow-wrap:anywhere; }
article:not(.at-table) .pack-hero-tab small { color:#8b8999; font-size:11px; font-weight:500; }
article:not(.at-table) .pack-hero-detail { min-width:0; padding:13px; border:1px solid #eeedf3; border-radius:10px; background:#fff; }
article:not(.at-table) .pack-hero-detail-heading { display:flex; align-items:center; justify-content:space-between; gap:10px; }
article:not(.at-table) .pack-hero-detail-heading strong { color:#353746; font-size:14px; }
article:not(.at-table) .pack-hero-status { margin:4px 0 0; color:#8b8999; font-size:12px; line-height:1.4; }
article:not(.at-table) .room-options .pack-hero-select-all { flex:none; min-height:34px; padding:6px 10px; font-size:12px; }
article:not(.at-table) .pack-year-list { display:grid; gap:10px; max-height:min(48vh,420px); margin-top:12px; overflow:auto; }
article:not(.at-table) .pack-year { min-width:0; margin:0; padding:10px; border:1px solid #f0eef5; border-radius:9px; background:#fbfaff; }
article:not(.at-table) .pack-group .pack-year-toggle { gap:8px; margin:0 0 9px; }
article:not(.at-table) .pack-year-toggle strong { color:#555169; font-size:13px; }
article:not(.at-table) .pack-year-toggle span { color:#9a98a6; font-size:11px; }
article:not(.at-table) .pack-hero-names { display:flex; flex-wrap:wrap; gap:6px; margin:0; padding:0; list-style:none; }
article:not(.at-table) .pack-hero-names li { padding:4px 8px; border-radius:7px; background:#eeeafd; color:#665a91; font-size:12px; line-height:1.4; }
article:not(.at-table) .pack-notice { margin: 0; color: #8b5a24; font-size: 12px; line-height: 1.5; }
article:not(.at-table) .pack-error { grid-column:1/-1; color:#b63636; font-size:13px; }
@media(max-width:700px) { article:not(.at-table) { padding:18px; } article:not(.at-table) .lobby-room-header { padding:17px; } article:not(.at-table) .lobby-room-header h1 { font-size:21px; } article:not(.at-table) .lobby-room-players li { padding:11px; } }
@media(max-width:560px) { article:not(.at-table) .pack-hero-browser { grid-template-columns:1fr; } article:not(.at-table) .pack-hero-nav { grid-auto-flow:column; grid-auto-columns:minmax(145px,1fr); overflow-x:auto; } article:not(.at-table) .pack-year-list { max-height:320px; } }
`;
