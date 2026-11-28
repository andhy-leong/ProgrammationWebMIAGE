/** Longueur maximale d'une adresse e-mail (RFC 5321). */
const MAX_EMAIL_LENGTH = 254;
/** Vérification volontairement simple : quelque chose@domaine.extension, sans espace. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Valide le corps de POST /api/friends/requests ({ email }).
 * L'adresse est normalisée comme à l'inscription (minuscules, sans espaces autour).
 *
 * @returns {{ value: string } | { error: string }}
 */
export function validateInviteInput(body) {
  const raw = body?.email;
  if (typeof raw !== "string") {
    return { error: "L'adresse e-mail de l'ami est obligatoire" };
  }
  const email = raw.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return { error: "Adresse e-mail invalide" };
  }
  return { value: email };
}

/**
 * Présente une relation d'amitié vue par `userId` : l'autre utilisateur
 * (identifiant et nom uniquement, jamais son e-mail) et le sens de l'invitation.
 * `requester` et `recipient` doivent avoir été peuplés avec leur nom.
 */
export function toFriendView(friendship, userId) {
  const isRequester = String(friendship.requester?._id ?? friendship.requester) === String(userId);
  const other = isRequester ? friendship.recipient : friendship.requester;
  return {
    id: String(friendship._id),
    status: friendship.status,
    // incoming : on m'a invité ; outgoing : j'ai invité (n'a de sens que pour "pending")
    direction: isRequester ? "outgoing" : "incoming",
    user: { id: String(other?._id ?? other), name: other?.name ?? "Utilisateur inconnu" },
    createdAt: friendship.createdAt,
    updatedAt: friendship.updatedAt,
  };
}

/** Range les relations d'un utilisateur : amis, invitations reçues, invitations envoyées. */
export function splitFriendships(friendships, userId) {
  const result = { friends: [], incoming: [], outgoing: [] };
  for (const friendship of friendships) {
    const view = toFriendView(friendship, userId);
    if (view.status === "accepted") {
      result.friends.push(view);
    } else {
      result[view.direction].push(view);
    }
  }
  result.friends.sort((a, b) => a.user.name.localeCompare(b.user.name, "fr"));
  return result;
}
