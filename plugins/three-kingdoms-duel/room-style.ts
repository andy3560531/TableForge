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
.duel-table {
  --seat-width: 150px;
  --seat-height: 210px;
  --table-space: clamp(7px, 1.4vw, 19px);
  display: grid; grid-template-rows: auto minmax(min-content, 1fr) auto; gap: 0;
  position: relative; isolation: isolate; overflow: hidden; min-width: 0;
  margin: 0; border-radius: 12px; border: 1px solid #406053;
  color: #e7e4d4; background: var(--table-background) center / cover no-repeat, radial-gradient(ellipse at 50% 45%, #324d3d, #182a24 76%);
}
.at-table .duel-table { block-size: 100dvh; border: 0; border-radius: 0; overflow-y: auto; }
.duel-topbar {
  margin: 0; display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 3px 12px;
  align-content: start; padding: 9px var(--table-space) 6px; border-bottom: 1px solid #826e49;
  background: #222723; z-index: 6;
}
.duel-top-info { display: flex; align-items: baseline; gap: 5px 12px; flex-wrap: wrap; min-width: 0; }
.duel-room-name { color: #f3d39a; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.duel-round-number { color: #c8bfaa; font-size: .84rem; }
.duel-turn-status { color: #f0d294; font-size: .92rem; }
.duel-topbar.entered .duel-turn-status { animation: rally .35s ease-out; }
.duel-topbar.conclusion .duel-turn-status { animation: rally .55s .4s both; }
.duel-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding-inline: 4px; }
.duel-hero-picker { position: absolute; z-index: 8; top: 20%; left: 50%; transform: translateX(-50%); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; width: min(90%, 600px); padding: 18px; border: 1px solid #887451; border-radius: 8px; background: #222723f2; box-shadow: 0 10px 25px #0008; }
.duel-shared-picker { position: fixed; z-index: 9; top: 50%; left: 50%; transform: translate(-50%, -50%); display: grid; justify-items: center; gap: 12px; width: min(90vw, 680px); max-height: 85dvh; overflow: auto; padding: 18px; box-sizing: border-box; border: 1px solid #b39667; border-radius: 8px; background: #222723f5; box-shadow: 0 12px 40px #000b; }

.duel-zone-picker { justify-items: stretch; background: var(--table-background) center / cover no-repeat, radial-gradient(ellipse at 50% 45%, #324d3d, #182a24 76%); }
.duel-zone-group { display: grid; gap: 6px; }
.duel-zone-picker .duel-zone-cards { flex-wrap: wrap; justify-content: flex-start; overflow: visible; padding: 8px 5px; row-gap: 14px; }
.duel-zone-picker .duel-zone-cards .duel-table-card { pointer-events: auto; cursor: pointer; zoom: .8; transition: transform .16s, box-shadow .16s; }
.duel-zone-picker[data-zone-count="2"] .duel-zone-cards .duel-table-card { zoom: .68; }
.duel-zone-picker[data-zone-count="3"] .duel-zone-cards .duel-table-card { zoom: .56; }
.duel-zone-picker .duel-zone-cards .duel-table-card:not(:disabled):hover, .duel-zone-picker .duel-zone-cards .duel-table-card:focus-visible { transform: translateY(-5px); outline: 3px solid #ffe095; outline-offset: -3px; box-shadow: 0 5px 12px #0009; }
.duel-shared-cards { display: flex; justify-content: safe center; gap: 6px; max-width: 100%; overflow-x: auto; }
.duel-shared-cards.many { display: grid; grid-template-columns: repeat(var(--card-columns), max-content); }
.duel-shared-cards .duel-shared-card { width: 130px; zoom: .8; }
.duel-shared-cards.many .duel-shared-card { zoom: .6; }
.duel-shared-cards button.duel-shared-card:hover, .duel-shared-cards button.duel-shared-card:focus-visible { outline: 3px solid #ffe095; outline-offset: -3px; }
@media (max-width: 800px) { .duel-shared-cards .duel-shared-card { width: 96px; } }
@media (max-width: 480px) { .duel-shared-cards .duel-shared-card { width: 84px; } }
.duel-hero-picker strong { flex-basis: 100%; text-align: center; }
.duel-toolbar button, .duel-menu summary { min-height: 36px; white-space: nowrap; padding: 6px 9px; font-size: .84rem; }
.duel-hint { grid-column: 1 / -1; min-height: 18px; color: #d6cfb3; font-size: .82rem; }
button.quiet { background: #293b31; color: #ead9ae; border: 1px solid #597060; }
.duel-menu { position: relative; margin: 0; padding: 0; justify-self: end; }
.duel-menu summary {
  display: grid; place-items: center; list-style: none; border: 1px solid #887451;
  color: #f1d9a8; border-radius: 6px;
}
.duel-menu summary::-webkit-details-marker { display: none; }
.duel-menu-panel {
  position: absolute; inset: calc(100% + 6px) 0 auto auto; width: min(285px, 85vw);
  background: #222723; border: 1px solid #887451; border-radius: 8px;
  padding: 12px; font-size: .84rem; box-shadow: 0 10px 22px #0d1110a0;
}
.duel-menu-panel ol { padding-inline-start: 20px; margin: 8px 0; }
.duel-menu-panel button { margin: 3px 6px 0 0; }
.duel-stage {
  display: grid; grid-template: auto minmax(min-content,1fr) / minmax(0,1fr);
  gap: var(--table-space); min-width: 0; align-content: stretch; padding: var(--table-space);
}
.duel-stage.has-sides { grid-template-columns: calc(var(--seat-width) + 34px) minmax(0,1fr) calc(var(--seat-width) + 34px); }
.duel-rail { display: flex; gap: clamp(6px,1.5vw,24px); align-items: center; min-width: 0; min-height: 0; }
.duel-rail.north { grid-row: 1; grid-column: 1 / -1; justify-content: space-evenly; overflow-x: auto; padding: 3px 29px 16px; }
.duel-rail.north > * { flex: 0 0 var(--seat-width); }
.duel-rail.west, .duel-rail.east { grid-row: 2; padding: 3px 29px 16px 5px; overflow-y: auto; justify-content: space-evenly; }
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
.duel-seat {
  width: var(--seat-width); height: var(--seat-height); min-width: var(--seat-width);
  position: relative; isolation: isolate; border: 1px solid #937b58; border-radius: 7px;
  color: #fff0ca; background: #332822; text-shadow: 0 1px 3px #0b0c09, 0 1px 4px #0b0c09;
}
.duel-seat::before {
  content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
  background: linear-gradient(to bottom, #0e15146b, transparent 24%, #19130b22 32%, #171410dd 62%, #131811f5);
}
.duel-seat.acting { border-color: #f5ce7d; box-shadow: inset 0 0 0 1px #bf965d, 0 0 12px #e1b55e6b; }
.duel-seat.eliminated .duel-portrait { filter: grayscale(1); opacity: .55; }
.duel-eliminated { position: absolute; right: 5px; top: 35px; background: #26221ddf; color: #e6d8c4; padding: 3px 5px; border-radius: 3px; font-size: .72rem; }
.duel-seat.targeted { border-color: #ffe68d; box-shadow: inset 0 0 0 4px #ffd45a, 0 0 0 3px #ad351f, 0 0 22px 6px #ffb02ca8; }
.duel-portrait { position: absolute; inset: 0; z-index: -2; width: 100%; height: 100%; object-fit: cover; object-position: center 39%; border-radius: inherit; }
.duel-camp { position: absolute; inset: 5px auto auto 5px; font-size: .73rem; font-weight: 700; color: #e5faf1; background: #315853; padding: 2px 5px; border-radius: 3px; white-space: nowrap; }
.duel-camp.duel-identity-image { width: 26px; height: 26px; padding: 0; background: transparent; }
.duel-identity-image img { display: block; width: 100%; height: 100%; object-fit: contain; }
.duel-nickname { position: absolute; left: 5px; right: 42px; bottom: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .72rem; }
[data-camp="ember"] .duel-camp { color: #fff0d5; background: #813b2d; }
.duel-hero {
  position: absolute; top: 32px; left: 4px; writing-mode: vertical-rl; text-orientation: upright;
  color: #fff1cd; font-size: 1.2rem; letter-spacing: 1px; line-height: 1.3;
  padding: 4px 2px; background: #1c201bc9; border-radius: 3px;
}
.duel-hand-count {
  position: absolute; bottom: -10px; right: -14px; z-index: 3;
  width: 24px; height: 32px; display: grid; place-items: center;
  isolation: isolate; font: 700 1rem/1 TableForgeUI, sans-serif; color: #ffe8ae;
}
.duel-hand-count::before {
  content: ''; position: absolute; inset: 3px; z-index: -1; border-radius: 3px;
  border: 1px solid #dbb581; transform: rotate(15deg);
  background:
    radial-gradient(ellipse at center, #c2975b54 0 24%, transparent 28%),
    repeating-linear-gradient(45deg, transparent 0 3px, #c2975b38 3px 4px),
    repeating-linear-gradient(-45deg, #4f2825 0 3px, #714337 3px 4px);
  box-shadow: inset 0 0 0 1px #d2a56f73, 1px 2px 5px #101711b0;
}
.duel-health {
  position: absolute; right: 4px; bottom: 4px; display: grid; justify-items: center; gap: 3px;
  padding: 8px; border-radius: 4px;
}
[data-seat="rival"] .duel-health { right: 0px; }
.duel-health-pip { display: block; width: 17px; height: 17px; }
.duel-health.numeric { width: max-content; min-width: 25px; color: #ffe4a7; font: 700 .89rem/1 TableForgeUI, sans-serif; }
.duel-health-current { padding: 0 3px 3px; border-bottom: 1px solid #d9b56d; }
.duel-health-max { color: #e5d3ac; }
.duel-equipment {
  position: absolute; inset: auto 39px 28px 5px; display: grid; grid-template-columns: repeat(4,minmax(0,1fr));
  gap: 1px; border-radius: 4px; background: #9b84625c; overflow: hidden;
}
.duel-slot { display: grid; gap: 0; text-align: center; padding: 1px 0; min-width: 0; background: #20251ddd; color: #f1e1bd; font-size: .62rem; line-height: 1.07; }
.duel-slot small { color: #e0cfaa; font-size: .58rem; white-space: nowrap; }
.duel-slot span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
.duel-south {
  display: grid; grid-template-columns: var(--seat-width) minmax(0,1fr) var(--seat-width); align-items: center;
  gap: var(--table-space); min-width: 0; padding: 7px var(--table-space) var(--table-space);
  border-top: 1px solid #887451a8; background: transparent;
}
.duel-own-equipment {
  width: var(--seat-width); height: var(--seat-height); display: grid; grid-template-rows: repeat(4,minmax(0,1fr));
  border: 1px solid #937b58; border-radius: 7px; overflow: hidden; background: #455748;
}
.duel-own-equipment .duel-slot {
  display: flex; justify-content: space-between; align-items: center; gap: 6px;
  min-width: 0; padding: 3px 8px; font-size: .72rem; background: #23332a;
}
.duel-own-equipment .duel-slot + .duel-slot { border-top: 1px solid #806e4b80; }
.duel-own-equipment .duel-slot small { font-size: .72rem; }
.duel-own-equipment .duel-slot span { color: #bbae90; }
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
.duel-center { display: grid; align-content: center; justify-items: center; gap: 4px; min-width: 0; min-height: 56px; color: #d3c6a1; }
.duel-revealed { display: flex; justify-content: safe center; gap: 4px; width: 100%; max-width: 100%; overflow-x: auto; }
.duel-pile.discard { cursor: pointer; }
.duel-pile.discard:focus-visible { outline: 3px solid #fff1a6; outline-offset: 3px; }
.duel-discard-dialog { width: min(90vw, 760px); max-height: 85dvh; overflow: auto; padding: 18px; border: 1px solid #b39667; border-radius: 8px; color: #fff0ca; background: #222723; box-shadow: 0 12px 40px #000b; }
.duel-discard-dialog::backdrop { background: #0009; }
.duel-discard-dialog-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.duel-discard-list { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 8px; overflow: visible; }
.duel-revealed.many { display: grid; grid-template-columns: repeat(var(--card-columns), max-content); justify-content: safe center; }
.duel-revealed .duel-table-card { pointer-events: none; width: 130px; zoom: .8; }
.duel-revealed.many .duel-table-card { zoom: .6; }
@media (max-width: 800px) { .duel-revealed .duel-table-card { width: 96px; } }
@media (max-width: 480px) { .duel-revealed .duel-table-card { width: 84px; } }
.duel-center .duel-center-mark { font: 1.9rem TableForgeUI, sans-serif; color: #d8c593; }
.duel-last-card, .duel-flight {
  display: grid; place-items: center; width: 40px; height: 51px; border: 1px solid #b7794b;
  background: #e5bd83; color: #4a2518; box-shadow: inset 0 0 0 3px #edcf9e;
  font: 700 1.42rem TableForgeUI, sans-serif; border-radius: 5px;
}
.duel-flight { position: absolute; z-index: 5; left: 0; top: 0; pointer-events: none; }
.duel-damage { position: absolute; z-index: 4; right: 12%; top: 30%; color: #ffd0a4; font: 700 2rem TableForgeUI, sans-serif; text-shadow: 0 2px 8px #410d04; pointer-events: none; }
.duel-hand { display: flex; padding: 8px 4px 4px; gap: clamp(5px,1vw,12px); overflow-x: auto; min-height: 192px; scrollbar-width: thin; }
.duel-empty { margin: auto 0; color: #c6bfa9; }
@keyframes rally { from { opacity: .38; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 620px) {
  .duel-topbar { grid-template-columns: minmax(0,1fr) auto; column-gap: 4px; }
  .duel-top-info { gap: 2px 8px; }
  .duel-toolbar { gap: 3px; }
  .duel-toolbar button, .duel-menu summary { font-size: .74rem; padding: 4px 6px; min-height: 38px; }
  .duel-field { grid-template-columns: minmax(36px, 1fr) minmax(0, 5fr) minmax(36px, 1fr); }
  .duel-pile { min-width: 0; max-width: 100%; }
  .duel-slot small { font-size: .52rem; }
}
@media (max-width: 460px) {
  .duel-south { grid-template-columns: var(--seat-width) minmax(0,1fr) var(--seat-width); gap: 5px; padding-inline: 4px; }
  .duel-own-equipment { grid-column: 1; grid-row: 1; }
  .duel-south [data-seat="self"] { grid-column: 3; grid-row: 1; }
  .duel-hand-area { grid-column: 1 / -1; grid-row: 2; }
  .duel-stage.has-sides { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .duel-stage.has-sides .duel-rail.west, .duel-stage.has-sides .duel-rail.east {
    width: calc(var(--seat-width) + 34px); max-width: 100%; align-items: start; overflow-x: auto;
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
    gap: 8px; justify-items: center; align-content: start;
  }
  .duel-rail.north, .duel-rail.west, .duel-rail.east { display: contents; }
  .duel-field, .has-sides .duel-field {
    grid-row: auto; grid-column: 1 / -1; width: 100%; min-height: 70px;
  }
  .duel-south { grid-template-columns: minmax(0, var(--seat-width)) 1fr minmax(0, var(--seat-width)); }
  .duel-own-equipment { grid-column: 1; grid-row: 1; }
  .duel-south [data-seat="self"] { grid-column: 3; grid-row: 1; }
  .duel-hand-area { grid-column: 1 / -1; grid-row: 2; }
  .duel-hand { min-height: 148px; overscroll-behavior-x: contain; }
  .duel-toolbar { position: relative; z-index: 2; }
  .duel-toolbar button, .duel-menu summary { min-height: 42px; }
  .duel-hero-picker { position: fixed; top: 50%; transform: translate(-50%, -50%); max-height: min(75dvh, 520px); overflow: auto; }
  .duel-target { min-height: 36px; }
}
@media (max-width: 480px) {
  .duel-table { --seat-width: clamp(88px, 27vw, 108px); }
  .duel-stage.has-sides { grid-template-columns: repeat(auto-fit, minmax(var(--seat-width), 1fr)); }
  .duel-topbar { padding: 7px; }
  .duel-top-info { gap: 3px 8px; }
  .duel-round-number { font-size: .75rem; }
  .duel-turn-status { font-size: .82rem; }
  .duel-hero { font-size: .76rem; top: 25px; }
  .duel-camp, .duel-nickname { font-size: .64rem; }
  .duel-equipment { inset: auto 28px 25px 3px; }
  .duel-health-pip { width: 13px; height: 13px; }
  .duel-hand { min-height: 132px; }
  .duel-own-equipment .duel-slot { padding-inline: 4px; font-size: .65rem; }
  .duel-own-equipment .duel-slot small { font-size: .62rem; }
}
@media (max-height: 530px) and (min-width: 801px) {
  .at-table .duel-table { block-size: auto; min-block-size: 100dvh; }
}
`;
