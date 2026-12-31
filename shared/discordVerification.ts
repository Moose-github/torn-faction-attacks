import type { DiscordMentionRole } from "./discordAlertMentions";

export type PositionRoles = { position: string; roleIds: string[] };
export type VerificationSettings = {
  verifiedRoleId: string;
  memberRoleId: string;
  rename: boolean;
  removeObsolete: boolean;
  positions: PositionRoles[];
};

export type VerificationConfig = {
  revision: number;
  settings: VerificationSettings | null;
  rosterPositions: string[];
};

const initialRoles: Record<string, string> = {
  "Shaving Cream": "Shaving Cream",
  "Premium Shaver": "Safety Razor",
  "Elite Harvester": "Elite Harvester",
  "Pro Mower": "Very Smooth Indeed",
  "Prospect": "Prospect",
  "Almighty Bunghole": "Faction Cat",
  "Garden Gnome": "Garden Gnome",
  "Slovakian traffic cone": "Faction Cat",
  "BadAss": "Faction Cat",
  "Brazilian job": "Demonic Entity",
  "Faction Cat": "Faction Cat",
  "Wombat": "Wombat",
  "Forgot to shave": "Forgot to Shave",
  "Very Smooth Indeed": "Very Smooth Indeed",
  "Safety Razor": "Safety Razor",
  "Leprechaun": "Not Leader",
  "Wild Bush": "Wild Bush",
  "Demonic Entity": "Demonic Entity",
  "Zero Hairs": "Zero Hairs",
};

export function positionKey(position: string) {
  return position.trim().toLowerCase();
}

// Match names only for the first draft. A rename or a deliberate empty mapping must survive reloads.
export function verificationDraft(config: VerificationConfig, roles: DiscordMentionRole[]) {
  const unmatched: string[] = [];
  function match(name: string) {
    const matches = roles.filter(role => !role.unavailableForVerification && positionKey(role.name) === positionKey(name));
    if (matches.length === 1) return matches[0].id;
    unmatched.push(name);
    return "";
  }
  const settings = config.settings ?? {
    verifiedRoleId: match("Verified"),
    memberRoleId: match("Member"),
    rename: true,
    removeObsolete: true,
    positions: Object.entries(initialRoles).map(([position, name]) => ({
      position, roleIds: [match(name)].filter(Boolean),
    })),
  };
  const positions = new Map(settings.positions.map(row => [positionKey(row.position), row]));
  for (const position of config.rosterPositions) {
    const key = positionKey(position);
    if (key && !positions.has(key)) positions.set(key, { position, roleIds: [] });
  }
  return {
    settings: { ...settings, positions: [...positions.values()].sort((a, b) => a.position.localeCompare(b.position)) },
    unmatched: [...new Set(unmatched)],
  };
}

export function verificationRoleIds(settings: VerificationSettings): string[] {
  return [settings.verifiedRoleId, settings.memberRoleId, ...settings.positions.flatMap(row => row.roleIds)];
}
