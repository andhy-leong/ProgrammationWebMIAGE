/** Une relation d'amitié vue par l'utilisateur connecté (voir API_CONTRACT.md, section « Amis »). */
export interface Friend {
  id: string;
  status: 'pending' | 'accepted';
  /** incoming : on m'a invité ; outgoing : j'ai invité. */
  direction: 'incoming' | 'outgoing';
  user: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
}

/** Réponse de GET /api/friends. */
export interface FriendList {
  friends: Friend[];
  incoming: Friend[];
  outgoing: Friend[];
}
