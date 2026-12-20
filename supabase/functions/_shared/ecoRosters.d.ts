export type EcoRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Support';
export type WorldEntry = [name: string, role: EcoRole, ovr: number, country: string];
export type EcoPlayerStatLine = { name: string; role: EcoRole; ovr: number; aim: number; rfl: number; sns: number; clt: number };
export const WORLD_DB: Record<string, WorldEntry[]>;
export const SILVER_DB: Record<string, WorldEntry[]>;
export const BRONZE_DB: Record<string, WorldEntry[]>;
export const REAL_DB: Record<string, WorldEntry[]>;
export const statLine: (team: { name: string; ovr: number }, name: string, role: EcoRole, index: number, fixedOvr?: number) => EcoPlayerStatLine;
export const teamRoster: (team: { name: string; ovr: number }) => EcoPlayerStatLine[];
