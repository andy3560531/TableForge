import { randomUUID } from 'node:crypto';
import type { Json, Mode, Player, RoomSummary, Snapshot } from '@tableforge/protocol';
import type { Plugin } from './plugins.ts';

type Member = Player & { ready: boolean; reconnectBy: number | null };
type Room = {
  id: string; name: string; plugin: Plugin; mode: Mode; password: string; hostId: string;
  gameOptions: Json | undefined;
  members: Map<string, Member>; lastResults: Map<string, Json>; match: { id: string; state: Json } | null;
};

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly memberships = new Map<string, Room>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly notices = new Map<string, string>();

  constructor(
    privatePlugins: Map<string, Plugin>,
    graceMs: number,
    publish: () => void,
  ) {
    this.plugins = privatePlugins;
    this.graceMs = graceMs;
    this.publish = publish;
  }
  private readonly plugins: Map<string, Plugin>;
  private readonly graceMs: number;
  private readonly publish: () => void;

  private summary(room: Room): RoomSummary {
    return {
      id: room.id, name: room.name, gameId: room.plugin.info.id, modeId: room.mode.id,
      count: room.members.size, capacity: room.mode.maxPlayers, locked: !!room.password,
      phase: !room.match ? 'waiting' : this.paused(room) ? 'paused' : 'playing',
    };
  }
  private paused(room: Room): boolean {
    return [...room.members.values()].some(member => member.reconnectBy !== null);
  }
  snapshot(me: Player): Snapshot {
    const room = this.memberships.get(me.id);
    const notice = this.notices.get(me.id) ?? null;
    this.notices.delete(me.id);
    return {
      me,
      games: [...this.plugins.values()].map(plugin => plugin.info),
      rooms: [...this.rooms.values()].map(room => this.summary(room)),
      room: room ? {
        ...this.summary(room), hostId: room.hostId, matchId: room.match?.id ?? null,
        members: [...room.members.values()].map(member => ({ ...member, online: member.reconnectBy === null })),
        gameOptions: room.gameOptions,
        lastResult: room.lastResults.get(me.id) ?? null,
        view: room.match ? room.plugin.rules.view(structuredClone(room.match.state), me.id) : null,
      } : null,
      notice,
    };
  }
  private requireRoom(id: string): Room {
    const room = this.memberships.get(id);
    if (!room) throw new Error('你尚未加入房间');
    return room;
  }
  private requireHost(id: string): Room {
    const room = this.requireRoom(id);
    if (room.hostId !== id) throw new Error('只有房主可以执行此操作');
    return room;
  }
  private mode(plugin: Plugin, id: string): Mode {
    const mode = plugin.info.modes.find(mode => mode.id === id);
    if (!mode) throw new Error('该游戏没有此模式');
    return mode;
  }
  private add(room: Room, player: Player) {
    room.members.set(player.id, { ...player, ready: false, reconnectBy: null });
    this.memberships.set(player.id, room);
  }
  create(player: Player, name: string, gameId: string, modeId: string, password: string) {
    if (this.memberships.has(player.id)) throw new Error('请先退出当前房间');
    const plugin = this.plugins.get(gameId);
    if (!plugin) throw new Error('该游戏未启用');
    const mode = this.mode(plugin, modeId);
    const room: Room = {
      id: randomUUID(), name, plugin, mode, password, hostId: player.id,
      gameOptions: plugin.rules.configureRoom?.(mode.id),
      members: new Map(), lastResults: new Map(), match: null,
    };
    this.add(room, player);
    this.rooms.set(room.id, room);
  }
  join(player: Player, roomId: string, password: string) {
    if (this.memberships.has(player.id)) throw new Error('请先退出当前房间');
    const room = this.rooms.get(roomId);
    if (!room || room.match || room.members.size >= room.mode.maxPlayers) throw new Error('房间不可加入');
    if (room.password && room.password !== password) throw new Error('房间密码不正确');
    this.add(room, player);
  }
  configure(id: string, modeId: string, name: string, password: string | undefined, gameOptions?: Json) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    const mode = this.mode(room.plugin, modeId);
    if (room.members.size > mode.maxPlayers) throw new Error('房间现有人数超过该模式上限');
    const rules = room.plugin.rules;
    if (!rules.configureRoom && gameOptions !== undefined) throw new Error('此游戏没有可配置的选项');
    const options = gameOptions !== undefined || mode.id !== room.mode.id
      ? rules.configureRoom?.(mode.id, gameOptions)
      : room.gameOptions;
    room.mode = mode;
    room.gameOptions = options;
    room.name = name;
    if (password !== undefined) room.password = password;
    this.resetReady(room);
  }
  ready(id: string, ready: boolean) {
    const room = this.requireRoom(id);
    if (room.match) throw new Error('对局进行中');
    room.members.get(id)!.ready = ready;
  }
  start(id: string) {
    const room = this.requireHost(id);
    if (room.match || room.members.size < room.mode.minPlayers || this.paused(room) ||
      [...room.members.values()].some(member => !member.ready)) throw new Error('人数不足或有玩家尚未就绪');
    const players = [...room.members.values()].map(({ id, nickname }) => ({ id, nickname }));
    room.match = { id: randomUUID(), state: room.plugin.rules.create(players, room.mode.id, structuredClone(room.gameOptions)) };
    room.lastResults.clear();
  }
  action(id: string, matchId: string, action: Json) {
    const room = this.requireRoom(id);
    if (!room.match || room.match.id !== matchId) throw new Error('对局已变化，请重试');
    if (this.paused(room)) throw new Error('对局暂停，等待玩家重连');
    const result = room.plugin.rules.apply(structuredClone(room.match.state), id, action);
    if (result.finished) {
      const views = [...room.members.keys()].map(playerId => [
        playerId, room.plugin.rules.view(structuredClone(result.state), playerId),
      ] as const);
      room.lastResults = new Map(views);
      this.finish(room);
    } else {
      room.match.state = result.state;
    }
  }
  private resetReady(room: Room) {
    for (const member of room.members.values()) member.ready = false;
  }
  private finish(room: Room) {
    room.match = null;
    this.resetReady(room);
  }
  finishByHost(id: string) {
    const room = this.requireHost(id);
    if (!room.match || this.paused(room)) throw new Error('当前无法结束对局');
    this.finish(room);
  }
  private cancelTimer(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  private close(room: Room, message: string) {
    for (const memberId of room.members.keys()) {
      this.cancelTimer(memberId);
      this.memberships.delete(memberId);
      this.notices.set(memberId, message);
    }
    this.rooms.delete(room.id);
  }
  closeGame(gameId: string, message: string) {
    for (const room of this.rooms.values()) {
      if (room.plugin.info.id === gameId) this.close(room, message);
    }
  }
  leave(id: string, expired = false) {
    const room = this.requireRoom(id);
    if (id === room.hostId) {
      this.close(room, '房主离开，房间已解散。');
      return;
    }
    this.cancelTimer(id);
    room.members.delete(id);
    room.lastResults.delete(id);
    this.memberships.delete(id);
    if (room.match) {
      this.finish(room);
      for (const memberId of room.members.keys()) {
        this.notices.set(memberId, expired ? '有玩家重连超时，对局已结束。' : '有玩家退出，对局已结束。');
      }
    } else {
      this.resetReady(room);
    }
  }
  disconnect(id: string) {
    const member = this.memberships.get(id)?.members.get(id);
    if (!member || member.reconnectBy !== null) return;
    member.reconnectBy = Date.now() + this.graceMs;
    this.timers.set(id, setTimeout(() => {
      this.leave(id, true);
      this.publish();
    }, this.graceMs).unref());
  }
  reconnect(id: string) {
    const member = this.memberships.get(id)?.members.get(id);
    if (!member || member.reconnectBy === null) return;
    if (Date.now() >= member.reconnectBy) {
      this.leave(id, true);
      return;
    }
    this.cancelTimer(id);
    member.reconnectBy = null;
  }
}
