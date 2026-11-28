import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { Friendship } from "../src/models/Friendship.js";
import { User } from "../src/models/User.js";
import { splitFriendships, toFriendView, validateInviteInput } from "../src/validation/friend.js";

/*
 * Ces tests ne nécessitent pas MongoDB : ils vérifient la validation, la
 * présentation des relations, le schéma et les réponses HTTP renvoyées AVANT
 * tout accès à la base (401, 400, 404).
 */

let server, base, authHeader;

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const secret = process.env.JWT_SECRET || "tp1-development-secret";
  const token = jwt.sign({ sub: new mongoose.Types.ObjectId().toString(), email: "friend@example.com" }, secret);
  authHeader = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
});

test.after(() => server.close());

const me = new User({ name: "Moi", email: "moi@example.com" });
const ada = new User({ name: "Ada", email: "ada@example.com" });
const zoe = new User({ name: "Zoé", email: "zoe@example.com" });
const bob = new User({ name: "Bob", email: "bob@example.com" });

/** Relation avec les deux utilisateurs « peuplés », comme après populate("…", "name"). */
function friendship(requester, recipient, status) {
  const doc = new Friendship({ requester: requester._id, recipient: recipient._id, status });
  doc.requester = requester;
  doc.recipient = recipient;
  return doc;
}

// ---------- Validation ----------

test("invitation : l'e-mail est normalisé comme à l'inscription", () => {
  assert.deepEqual(validateInviteInput({ email: "  Ada@Example.COM " }), { value: "ada@example.com" });
});

test("invitation : e-mail absent, invalide ou injecté refusé", () => {
  const bodies = [
    undefined,
    {},
    { email: "" },
    { email: "ada" },
    { email: "a b@c.fr" },
    { email: { $ne: null } },
    { email: `${"a".repeat(250)}@x.fr` },
  ];
  for (const body of bodies) {
    assert.ok(validateInviteInput(body).error, JSON.stringify(body));
  }
});

// ---------- Présentation des relations ----------

test("vue d'une relation : l'autre utilisateur, le sens, jamais d'e-mail", () => {
  const sent = toFriendView(friendship(me, ada, "pending"), me._id);
  assert.equal(sent.direction, "outgoing");
  assert.deepEqual(sent.user, { id: ada.id, name: "Ada" });
  assert.equal(JSON.stringify(sent).includes("@"), false);

  const received = toFriendView(friendship(ada, me, "pending"), me._id);
  assert.equal(received.direction, "incoming");
  assert.equal(received.user.name, "Ada");
});

test("liste : amis triés par nom, invitations reçues et envoyées séparées", () => {
  const result = splitFriendships(
    [
      friendship(me, zoe, "accepted"),
      friendship(ada, me, "accepted"),
      friendship(bob, me, "pending"),
      friendship(me, new User({ name: "Eve", email: "eve@example.com" }), "pending"),
    ],
    me._id,
  );
  assert.deepEqual(result.friends.map((f) => f.user.name), ["Ada", "Zoé"]);
  assert.deepEqual(result.incoming.map((f) => f.user.name), ["Bob"]);
  assert.deepEqual(result.outgoing.map((f) => f.user.name), ["Eve"]);
});

// ---------- Schéma ----------

test("schéma : invitation en attente par défaut, statut contrôlé, relation unique", () => {
  const pending = new Friendship({ requester: me._id, recipient: ada._id });
  assert.equal(pending.status, "pending");
  assert.equal(pending.validateSync(), undefined);
  assert.equal(pending.otherUserId(me._id), ada.id);
  assert.equal(pending.otherUserId(ada._id), me.id);

  const invalid = new Friendship({ requester: me._id, recipient: ada._id, status: "blocked" });
  assert.ok(invalid.validateSync().errors.status);

  const unique = Friendship.schema.indexes().find(([fields]) => fields.requester === 1 && fields.recipient === 1);
  assert.equal(unique?.[1].unique, true);
});

// ---------- HTTP (sans accès à la base) ----------

test("HTTP : toutes les routes /api/friends exigent un JWT", async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const calls = [
    ["GET", "/api/friends"],
    ["POST", "/api/friends/requests"],
    ["PUT", `/api/friends/requests/${id}/accept`],
    ["DELETE", `/api/friends/${id}`],
    ["GET", "/api/friends/activity"],
  ];
  for (const [method, url] of calls) {
    const response = await fetch(base + url, { method });
    assert.equal(response.status, 401, `${method} ${url}`);
  }
});

test("HTTP : invitation avec e-mail invalide renvoie 400", async () => {
  const response = await fetch(`${base}/api/friends/requests`, {
    method: "POST",
    headers: authHeader,
    body: JSON.stringify({ email: "pas-un-email" }),
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).message, "Adresse e-mail invalide");
});

test("HTTP : identifiant de relation invalide renvoie 404", async () => {
  for (const [method, url] of [
    ["PUT", "/api/friends/requests/pas-un-id/accept"],
    ["DELETE", "/api/friends/pas-un-id"],
  ]) {
    const response = await fetch(base + url, { method, headers: authHeader });
    assert.equal(response.status, 404, `${method} ${url}`);
  }
});
