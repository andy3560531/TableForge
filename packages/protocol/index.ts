import type { Policy, Profile, Receipt, Supplies } from './progression.ts';
export * from './progression.ts';
export const PLUGIN_API = 5;

export type Mode = { id: string; label: string; minPlayers: number; maxPlayers: number };
export type GameManifest = {
  id: string;
  version: string;
  apiVersion: number;
  name: string;
  thumbnail?: string;
  modes: Mode[];
  roomUi?: 'plugin';
};
export type GameInfo = GameManifest & { clientUrl: string; assetBase: string; assetRevision?: string; botSupported?: boolean };
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Player = { id: string; nickname: string };
export interface GameRules {
  configureRoom?(modeId: string, options?: Json): Json;
  create(players: Player[], modeId: string, options?: Json, supplies?: Supplies): Json;
  unavailableItems?(modeId:string, options?:Json): string[];
  consumedItems?(state: Json): Record<string,string[]>;
  apply(state: Json, playerId: string, action: Json): { state: Json; finished?: boolean };
  view(state: Json, playerId: string): Json;
  botAction?(view: Json, playerId: string): Json | null;
  /** 指定机器人当前可执行的决策及等待时间；null 表示尚未轮到该机器人。 */
  botTiming?(state: Json, playerId: string): { key: string; delayMs: number } | null;
  /** 推进到新的游戏阶段时重置机器人连续行动保护计数。 */
  botProgressKey?(state: Json): string;
  /** 可选的服务端自动阶段：由房间调度，客户端不能伪造推进。 */
  nextAutomatic?(state: Json): { key: string; delayMs: number } | null;
  advanceAutomatic?(state: Json, key: string): { state: Json; finished?: boolean };
  /** 自动阶段或机器人等待结束后，供游戏选择是否记录。 */
  recordWait?(state: Json, delayMs: number, context: { kind: 'automatic' | 'bot'; key: string; playerId?: string }): Json;
}
export type GameClientProps = {
  view: Json;
  paused: boolean;
  send(action: Json): void;
  asset(filename: string): string;
};
export type GameClient = (element: HTMLElement, props: GameClientProps) => void | (() => void);
export type Session = Player & { token: string; recoveryEnabled: boolean };
export type RoomSummary = {
  id: string; name: string; gameId: string; modeId: string;
  itemTier?: Policy['tier'];
  hostNickname?: string;
  count: number; capacity: number; locked: boolean; phase: 'waiting' | 'playing' | 'paused';
};
export type RoomView = RoomSummary & {
  hostId: string;
  members: (Player & { ready: boolean; online: boolean; reconnectBy: number | null; bot: boolean; botTakeover?: boolean })[];
  matchId: string | null;
  view: Json;
  badges?: Record<string,{avatar:string; level:number; medals:string[]}>;
  policy?: Policy; loadout?: string[]; carried?: Record<string,number>; receipt?: Receipt;
  lastResult?: Json;
  gameOptions?: Json;
};
export type Snapshot = {
  /** 同一服务进程中快照的递增序号，用于丢弃过期推送。 */
  revision?: number;
  profile?: Profile;
  me: Player;
  games: GameInfo[];
  rooms: RoomSummary[];
  room: RoomView | null;
  notice: string | null;
};
export type Reply<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

export type GameRoomProps = {
  room: RoomView;
  game: GameInfo;
  player: Player;
  connected: boolean;
  message: string;
  asset(filename: string): string;
  controls: {
    configure(settings: { modeId: string; name: string; password?: string; gameOptions?: Json }): void;
    ready(value: boolean): void;
    start(): void;
    finish(): void;
    leave(): void;
    play(action: Json): Promise<boolean>;
    addBot(): void;
    removeBot(id: string): void;
    removePlayer(id: string): void;
    fillBots(): void;
  };
};
export type GameRoom = (container: HTMLElement) => {
  /** 可返回准备首屏资源的 Promise；同步插件仍可直接返回。 */
  update(props: GameRoomProps): void | Promise<void>;
  /** 恢复连接或重新可见时平台可能销毁并重建房间；须清理动画、计时器和回调。 */
  dispose(): void;
};
