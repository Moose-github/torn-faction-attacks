import type { DiscordMentionRole } from "./discordAlertMentions";

export type PositionRoles = { position: string; roleIds: string[] };
export type VerificationSettings = {
  memberRoleId: string;
  rename: boolean;
  removeObsolete: boolean;
  /** Remove every role the bot can, not just verification roles, from people outside the faction. */
  stripNonMembers: boolean;
  positions: PositionRoles[];
  /** Roles /verify may add but never removes. */
  protectedRoleIds: string[];
};

export type VerificationConfig = {
  revision: number;
  settings: VerificationSettings | null;
  rosterPositions: string[];
  /** Torn permission count by position key. Missing when Torn could not be read. */
  positionPermissions?: Record<string, number> | null;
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

// Torn doesn't rank positions. List the two leadership positions first, then those with the most permissions.
function comparePositions(permissions: VerificationConfig["positionPermissions"]) {
  const leadership = ({ position }: PositionRoles) => ["co-leader", "leader"].indexOf(positionKey(position));
  const count = ({ position }: PositionRoles) => permissions?.[positionKey(position)] ?? -1;
  return (a: PositionRoles, b: PositionRoles) =>
    leadership(b) - leadership(a) || count(b) - count(a) || a.position.localeCompare(b.position);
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
    memberRoleId: match("Member"),
    rename: true,
    removeObsolete: true,
    stripNonMembers: false,
    positions: Object.entries(initialRoles).map(([position, name]) => ({
      position, roleIds: [match(name)].filter(Boolean),
    })),
    protectedRoleIds: [],
  };
  const positions = new Map(settings.positions.map(row => [positionKey(row.position), row]));
  for (const position of config.rosterPositions) {
    const key = positionKey(position);
    if (key && !positions.has(key)) positions.set(key, { position, roleIds: [] });
  }
  return {
    settings: {
      ...settings,
      // The dashboard can deploy before the Worker that fills these in.
      stripNonMembers: settings.stripNonMembers ?? false,
      protectedRoleIds: settings.protectedRoleIds ?? [],
      positions: [...positions.values()].sort(comparePositions(config.positionPermissions)),
    },
    unmatched: [...new Set(unmatched)],
  };
}

export function verificationRoleIds(settings: VerificationSettings): string[] {
  return [settings.memberRoleId, ...settings.positions.flatMap(row => row.roleIds)];
}
