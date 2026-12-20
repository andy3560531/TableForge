import type { GameRoomProps } from '../../packages/protocol/index.ts';
import type { AudioSettings } from './audio-settings.ts';
import { cards } from './cards/index.ts';
import { heroDeathAudioAsset } from './hero-audio.ts';
import { renderMarkdown } from './markdown.ts';
import type { BattleView, Hero, SkillDefinition } from './model.ts';
import { registry } from './registry.ts';

type Seat = BattleView['seats'][number];
type Tab = 'basic' | 'bio' | 'faq' | 'voice';
type Voice = { group: string; label: string; asset: string };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text: string, className: string, click: () => void) {
  const node = el('button', className, text);
  node.type = 'button';
  node.onclick = click;
  return node;
}

/** 与对局中的技能、阵亡、出牌和受伤语音使用同一套素材命名。 */
export function heroVoiceCandidates(hero: Hero | undefined, skills: readonly SkillDefinition[]): Voice[] {
  const result: Voice[] = [];
  for (const skill of skills) {
    const count = skill.audioVariants ?? 0;
    if (!Number.isSafeInteger(count) || count < 1) continue;
    for (let variant = 1; variant <= count; variant++) {
      result.push({ group: '技能语音', label: `${skill.label} · 语音 ${variant}`,
        asset: `three-kingdoms-duel.skill.${skill.id}.audio.${variant}.mp3` });
    }
  }
  if (hero) result.push({ group: '阵亡语音', label: '阵亡', asset: heroDeathAudioAsset(hero.id) });
  const gender = hero?.gender ?? 'male';
  result.push({ group: '受伤语音（通用）', label: '受到伤害', asset: `three-kingdoms-duel.effect.damage-${gender}.mp3` });
  for (const card of cards.values()) {
    result.push({ group: '出牌语音（通用）', label: card.label, asset: `three-kingdoms-duel.card.${card.id}.audio.${gender}.mp3` });
    if (card.id === 'standard-sha') {
      for (const [nature, label] of [['fire', '火杀'], ['thunder', '雷杀']] as const) {
        result.push({ group: '出牌语音（通用）', label, asset: `three-kingdoms-duel.card.extra-sha-${nature}.audio.${gender}.mp3` });
      }
    }
  }
  return result;
}

export function createHeroDetail(audio: { get(): AudioSettings }, onClose: () => void) {
  const overlay = el('div', 'duel-hero-detail-overlay');
  overlay.hidden = true;
  let openKey: string | null = null;
  let requests: AbortController | null = null;
  let playing: HTMLAudioElement | null = null;
  let playingButton: HTMLButtonElement | null = null;
  let closeStory: (() => void) | null = null;

  function stopVoice() {
    if (playing) {
      playing.onended = null;
      playing.onerror = null;
      playing.pause();
      playing = null;
    }
    if (playingButton) {
      playingButton.textContent = '播放';
      playingButton.setAttribute('aria-pressed', 'false');
      playingButton.setAttribute('aria-label', `播放${playingButton.dataset.voiceLabel ?? ''}`);
      playingButton = null;
    }
  }

  function close() {
    requests?.abort(); requests = null;
    stopVoice(); closeStory = null; openKey = null;
    overlay.hidden = true;
    overlay.replaceChildren();
    onClose();
  }
  overlay.onclick = event => { if (event.target === overlay) close(); };

  function show(seat: Seat, asset: GameRoomProps['asset']) {
    const key = `${seat.id}:${seat.heroId ?? ''}`;
    if (openKey === key) return;
    requests?.abort();
    stopVoice(); closeStory = null;
    const controller = new AbortController();
    requests = controller;
    openKey = key;
    overlay.hidden = false;
    overlay.replaceChildren();
    const hero = seat.heroId ? registry.heroes.get(seat.heroId) : undefined;
    const skills = (hero?.defaultSkillIds ?? []).flatMap(id => {
      const skill = registry.skills.get(id);
      return skill ? [skill] : [];
    });

    const dialog = el('section', 'duel-hero-detail');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', `${seat.hero}武将详情`);
    const closeButton = button('×', 'duel-hero-detail-close', close);
    closeButton.setAttribute('aria-label', '关闭武将详情');
    const portrait = el('img', 'duel-hero-detail-portrait');
    portrait.alt = `${seat.hero}立绘`;
    portrait.src = asset(`three-kingdoms-duel.hero.${seat.heroId ?? 'frontier-captain'}.portrait.jpg`);
    portrait.onerror = () => { portrait.hidden = true; };
    const imageBox = el('div', 'duel-hero-detail-image');
    const frame = el('span', 'duel-seat-frame');
    frame.setAttribute('aria-hidden', 'true');
    imageBox.append(portrait, frame);

    const basic = el('section', 'duel-hero-detail-basic');
    const heading = el('div', 'duel-hero-detail-name');
    heading.append(el('h2', '', seat.hero));
    const factions: Record<string, string> = { wei: '魏', shu: '蜀', wu: '吴', qun: '群', shen: '神' };
    if (hero?.faction) {
      const name = factions[hero.faction] ?? hero.faction;
      const badge = el('span', 'duel-hero-detail-faction');
      badge.title = name;
      badge.setAttribute('aria-label', `势力：${name}`);
      if (['wei', 'shu', 'wu', 'qun'].includes(hero.faction)) {
        const icon = el('img'); icon.alt = name; icon.src = asset(`${hero.faction}.png`);
        icon.onerror = () => { badge.textContent = name; };
        badge.append(icon);
      } else badge.textContent = name;
      heading.append(badge);
    }
    const health = el('div', 'duel-hero-detail-health');
    const maxHp = hero?.maxHp ?? seat.maxHp;
    for (let i = 0; i < maxHp; i++) { const pip = el('img'); pip.src = asset('h1.png'); pip.alt = ''; health.append(pip); }
    health.setAttribute('aria-label', `武将体力上限 ${maxHp}`);
    heading.append(health);
    const skillList = el('div', 'duel-hero-detail-skills');
    for (const skill of skills) {
      const row = el('div', 'duel-hero-detail-skill');
      const title = el('div', 'duel-hero-detail-skill-heading');
      title.append(el('strong', '', skill.label));
      const storyUrl = asset(`three-kingdoms-duel.skill.${skill.assetName ?? skill.id}.image.png`);
      const storyButton = button('', 'duel-hero-story-trigger', () => {
        const story = el('div', 'duel-hero-story-overlay');
        story.setAttribute('role', 'dialog'); story.setAttribute('aria-modal', 'true');
        story.setAttribute('aria-label', `${skill.label}技能漫画`);
        const viewer = el('div', 'duel-hero-story-viewer');
        closeStory = () => { story.remove(); closeStory = null; storyButton.focus(); };
        const closeImage = button('×', 'duel-hero-story-close', () => closeStory?.());
        closeImage.setAttribute('aria-label', '关闭技能漫画');
        const scroll = el('div', 'duel-hero-story-scroll');
        const image = el('img'); image.src = storyUrl; image.alt = `${skill.label}技能漫画`;
        scroll.append(image); viewer.append(scroll, closeImage); story.append(viewer);
        story.onclick = event => { if (event.target === story) closeStory?.(); };
        overlay.append(story); closeImage.focus();
      });
      storyButton.hidden = true;
      storyButton.setAttribute('aria-label', `查看${skill.label}技能漫画`);
      storyButton.title = '查看技能漫画';
      title.append(storyButton);
      const probe = new Image();
      probe.onload = () => { storyButton.hidden = false; };
      probe.src = storyUrl;
      for (const type of skill.types ?? []) title.append(el('span', 'duel-hero-detail-skill-type', type));
      row.append(title, el('p', '', skill.description ?? '暂无技能说明。'));
      skillList.append(row);
    }
    if (!skills.length) skillList.append(el('p', '', '暂无武将技能。'));
    basic.append(heading, el('h3', 'duel-hero-detail-section-title', '武将技能'), skillList,
      el('h3', 'duel-hero-detail-section-title', '武将简介'),
      el('div', 'duel-hero-detail-description', hero?.description ?? '暂无武将简介。'));

    const bio = el('section', 'duel-hero-detail-bio');
    const faq = el('section', 'duel-hero-detail-faq');
    const voice = el('section', 'duel-hero-detail-voices');
    const panels: Record<Tab, HTMLElement> = { basic, bio, faq, voice };
    const body = el('div', 'duel-hero-detail-content');
    body.append(basic, bio, faq, voice);
    const tabs = el('div', 'duel-hero-detail-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '武将详情分类');
    const tabButtons = {} as Record<Tab, HTMLButtonElement>;
    const loaded = new Set<Tab>();
    const order: Tab[] = ['basic', 'bio', 'faq', 'voice'];
    const labels: Record<Tab, string> = { basic: '基本信息', bio: '生平简介', faq: 'FAQ', voice: '武将语音' };

    async function textAsset(name: string) {
      const response = await fetch(asset(name), { signal: controller.signal });
      if (!response.ok || !response.headers.get('content-type')?.includes('text/plain')) return '';
      return (await response.text()).trim();
    }

    function load(tab: Tab) {
      if (loaded.has(tab)) return;
      loaded.add(tab);
      if (tab === 'bio') {
        bio.textContent = '正在加载生平简介…';
        void (hero ? textAsset(`three-kingdoms-duel.hero.${hero.id}.bio.txt`) : Promise.resolve('')).then(text => {
          if (controller.signal.aborted) return;
          if (text) bio.innerHTML = renderMarkdown(text);
          else bio.textContent = '暂无生平简介。';
        }).catch(() => { if (!controller.signal.aborted) bio.textContent = '暂无法加载生平简介。'; });
      } else if (tab === 'faq') {
        faq.textContent = '正在加载技能问答…';
        void Promise.all(skills.map(async skill => {
          try { return { skill, text: await textAsset(`three-kingdoms-duel.skill.${skill.assetName ?? skill.id}.faq.txt`) }; }
          catch { return { skill, text: '' }; }
        })).then(entries => {
          if (controller.signal.aborted) return;
          faq.replaceChildren();
          for (const { skill, text } of entries) {
            if (!text) continue;
            const row = el('div', 'duel-hero-detail-skill');
            const content = el('div', 'duel-hero-detail-faq-text');
            content.innerHTML = renderMarkdown(text);
            row.append(el('strong', 'duel-hero-detail-skill-heading', skill.label), content);
            faq.append(row);
          }
          if (!faq.childElementCount) faq.textContent = '暂无技能问答。';
        });
      } else if (tab === 'voice') {
        const status = el('p', 'duel-hero-detail-voice-status', '正在加载武将语音…');
        status.setAttribute('role', 'status');
        voice.append(status);
        void Promise.all(heroVoiceCandidates(hero, skills).map(async entry => {
          try {
            const url = asset(entry.asset);
            const response = await fetch(url, { method: 'HEAD', signal: controller.signal });
            return response.ok && response.headers.get('content-type')?.startsWith('audio/') ? { ...entry, url } : null;
          } catch { return null; }
        })).then(entries => {
          if (controller.signal.aborted) return;
          const available = entries.filter(entry => entry !== null);
          status.textContent = available.length ? '' : '暂无可播放的语音。';
          const groups = new Map<string, HTMLElement>();
          for (const entry of available) {
            let group = groups.get(entry.group);
            if (!group) {
              group = el('div', 'duel-hero-detail-voice-group');
              group.append(el('h3', '', entry.group));
              voice.append(group); groups.set(entry.group, group);
            }
            const row = el('div', 'duel-hero-detail-voice-row');
            const play = button('播放', 'duel-hero-detail-voice-play', () => {
              if (playingButton === play) { stopVoice(); status.textContent = ''; return; }
              stopVoice();
              const sound = new Audio(entry.url);
              sound.volume = audio.get().effects / 100;
              playing = sound; playingButton = play;
              play.textContent = '停止'; play.setAttribute('aria-pressed', 'true');
              play.setAttribute('aria-label', `停止播放${entry.label}`);
              status.textContent = sound.volume ? '' : '音效音量为 0，请在声音设置中调整。';
              const finish = () => { if (playing === sound) { stopVoice(); status.textContent = ''; } };
              const fail = () => { if (playing === sound) { stopVoice(); status.textContent = `${entry.label}暂时无法播放。`; } };
              sound.onended = finish; sound.onerror = fail;
              void sound.play().catch(fail);
            });
            play.dataset.voiceLabel = entry.label;
            play.setAttribute('aria-label', `播放${entry.label}`);
            play.setAttribute('aria-pressed', 'false');
            row.append(el('span', '', entry.label), play); group.append(row);
          }
        });
      }
    }

    function select(tab: Tab) {
      if (tab !== 'voice' && playing) {
        stopVoice();
        const status = voice.querySelector<HTMLElement>('.duel-hero-detail-voice-status');
        if (status) status.textContent = '';
      }
      for (const key of order) {
        panels[key].hidden = key !== tab;
        tabButtons[key].setAttribute('aria-selected', String(key === tab));
        tabButtons[key].tabIndex = key === tab ? 0 : -1;
      }
      body.scrollTop = 0;
      load(tab);
    }
    for (const tab of order) {
      const tabButton = button(labels[tab], 'duel-hero-detail-tab', () => select(tab));
      tabButton.id = `duel-hero-tab-${tab}`;
      tabButton.setAttribute('role', 'tab');
      tabButton.setAttribute('aria-controls', `duel-hero-panel-${tab}`);
      panels[tab].id = `duel-hero-panel-${tab}`;
      panels[tab].setAttribute('role', 'tabpanel');
      panels[tab].setAttribute('aria-labelledby', tabButton.id);
      tabButtons[tab] = tabButton;
      tabs.append(tabButton);
    }
    tabs.onkeydown = event => {
      const focused = (tabs.getRootNode() as Document | ShadowRoot).activeElement;
      const current = order.findIndex(key => tabButtons[key] === focused);
      if (current < 0) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? order.length - 1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (current + 1) % order.length
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (current + order.length - 1) % order.length : -1;
      if (next < 0) return;
      event.preventDefault(); select(order[next]); tabButtons[order[next]].focus();
    };
    select('basic');
    const sidebar = el('div', 'duel-hero-detail-sidebar');
    sidebar.append(imageBox, tabs);
    const right = el('div', 'duel-hero-detail-right');
    right.append(body);
    dialog.append(closeButton, sidebar, right); overlay.append(dialog);
  }

  return { element: overlay, show, close, closeStory() { if (!closeStory) return false; closeStory(); return true; } };
}
