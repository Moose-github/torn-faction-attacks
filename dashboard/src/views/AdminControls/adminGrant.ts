type Member = { member_id: number; name: string; is_current: number };
type Admin = { torn_user_id: number; name: string | null };

export type AdminGrantTarget = {
  /** Null when the ID cannot be granted access as entered. */
  userId: number | null;
  name: string | null;
  message: string;
  warning: boolean;
};

/** Says who an entered Torn ID belongs to, so a mistyped ID is noticed before access is granted. */
export function adminGrantTarget(input: string, members: Member[], admins: Admin[]): AdminGrantTarget {
  const value = input.trim();
  if (!value) return { userId: null, name: null, message: "Enter a Torn user ID to see who it belongs to.", warning: false };

  const userId = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(userId) || userId <= 0) {
    return { userId: null, name: null, message: "A Torn user ID contains only numbers.", warning: true };
  }

  const member = members.find((candidate) => candidate.member_id === userId && candidate.is_current === 1);
  const admin = admins.find((candidate) => candidate.torn_user_id === userId);
  const name = member?.name ?? admin?.name ?? null;
  if (admin) return { userId: null, name, message: `${name ?? `Torn user ${userId}`} is already an admin.`, warning: false };
  if (member) return { userId, name, message: `${name} [${userId}]`, warning: false };
  return {
    userId, name, warning: true,
    message: members.length === 0
      ? "The faction roster is unavailable, so this ID could not be checked."
      : "No current faction member has this ID. Only faction members can sign in.",
  };
}

export function adminGrantConfirmation(target: AdminGrantTarget): string {
  const access = "They will be able to change wars, Discord settings and other admins' access.";
  return target.name && !target.warning
    ? `Give ${target.name} [${target.userId}] admin access? ${access}`
    : `Give Torn user ${target.userId} admin access? ${target.message} ${access}`;
}
