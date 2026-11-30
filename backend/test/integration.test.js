import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { Creation } from "../src/models/Creation.js";
import { Friendship } from "../src/models/Friendship.js";

/*
 * Tests d'intégration de bout en bout, avec une VRAIE base MongoDB lancée en
 * mémoire (mongodb-memory-server) : aucune donnée n'est écrite dans Atlas et la
 * base disparaît à la fin. Plusieurs comptes interagissent : mix, hub public,
 * amis, partage, arrêt du partage, suppression de compte.
 */

let mongo, server, base;

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([Creation.init(), Friendship.init()]); // crée les index (unicité des relations)
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mongo?.stop();
});

/** Appel JSON de l'API ; renvoie { status, body }. */
async function call(method, url, token, body) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** Crée un compte de test (mot de passe aléatoire, jamais affiché). */
async function register(name) {
  const email = `${name.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const { status, body } = await call("POST", "/api/auth/register", null, {
    name,
    email,
    password: crypto.randomUUID(),
  });
  assert.equal(status, 201, `inscription de ${name}`);
  return { token: body.token, id: body.user.id, email, name };
}

/** Une petite performance valide. */
function performance(title, extra = {}) {
  return {
    title,
    durationMs: 3000,
    initialPreset: "Effet A",
    events: [{ t: 100, type: "note", note: "La4", frequency: 440, durationMs: 200 }],
    slot: null,
    ...extra,
  };
}

async function createCreation(user, title, visibility = "private", extra) {
  const created = await call("POST", "/api/creations", user.token, performance(title, extra));
  assert.equal(created.status, 201, `création « ${title} »`);
  if (visibility !== "private") {
    const updated = await call("PUT", `/api/creations/${created.body.id}/visibility`, user.token, { visibility });
    assert.equal(updated.status, 200);
  }
  return created.body;
}

test("pads : un pad ne contient qu'une création, et seul le propriétaire modifie", async () => {
  const ada = await register("Ada");
  const bob = await register("Bob");
  const first = await createCreation(ada, "Première", "private", { slot: 0 });
  const second = await createCreation(ada, "Seconde", "private", { slot: 0 });

  const list = (await call("GET", "/api/creations", ada.token)).body;
  assert.equal(list.find((c) => c.id === first.id).slot, null); // libérée
  assert.equal(list.find((c) => c.id === second.id).slot, 0);

  // Bob ne voit ni ne modifie les créations d'Ada
  assert.equal((await call("GET", "/api/creations", bob.token)).body.length, 0);
  assert.equal((await call("GET", `/api/creations/${first.id}`, bob.token)).status, 404);
  assert.equal((await call("DELETE", `/api/creations/${first.id}`, bob.token)).status, 404);
  const hijack = await call("PUT", `/api/creations/${first.id}/visibility`, bob.token, { visibility: "public" });
  assert.equal(hijack.status, 404);
});

test("hub public : seules les créations publiques, recherche et pagination", async () => {
  const ada = await register("Ada");
  const viewer = await register("Lea");
  await createCreation(ada, "Secret privé");
  await createCreation(ada, "Réservé aux amis", "friends");
  for (const title of ["Lune 1", "Lune 2", "Soleil"]) {
    await createCreation(ada, title, "public");
  }

  const lune = (await call("GET", "/api/hub/creations?q=Lune", viewer.token)).body.filter((c) => c.ownerId === ada.id);
  assert.deepEqual(lune.map((c) => c.title), ["Lune 2", "Lune 1"]); // plus récentes d'abord
  assert.equal(lune[0].ownerName, "Ada");
  assert.equal("slot" in lune[0], false);
  assert.equal(JSON.stringify(lune).includes(ada.email), false);

  const all = (await call("GET", "/api/hub/creations?limit=50", viewer.token)).body.filter((c) => c.ownerId === ada.id);
  assert.deepEqual(all.map((c) => c.title), ["Soleil", "Lune 2", "Lune 1"]);

  // Pagination : la page suivante commence avant la dernière création reçue
  const page1 = (await call("GET", "/api/hub/creations?q=Lune&limit=1", viewer.token)).body;
  const before = encodeURIComponent(page1[0].createdAt);
  const page2 = (await call("GET", `/api/hub/creations?q=Lune&limit=1&before=${before}`, viewer.token)).body;
  assert.notEqual(page1[0].id, page2[0].id);
  assert.ok(new Date(page2[0].createdAt) < new Date(page1[0].createdAt));
});

test("amis : invitation, partage, remix, arrêt du partage et retrait", async () => {
  const ada = await register("Ada");
  const bob = await register("Bob");
  const shared = await createCreation(ada, "Pour mes amis", "friends");
  const secret = await createCreation(ada, "Rien que pour moi");

  // Avant d'être amis : rien de visible
  assert.deepEqual((await call("GET", "/api/friends/activity", bob.token)).body, []);
  assert.equal((await call("GET", `/api/hub/creations/${shared.id}`, bob.token)).status, 404);
  const tooEarly = await call("POST", "/api/creations", bob.token, performance("Mix interdit", { remixOf: [shared.id] }));
  assert.equal(tooEarly.status, 400);

  // Invitation (e-mail en majuscules) puis doublon et auto-invitation refusés
  const invite = await call("POST", "/api/friends/requests", ada.token, { email: ` ${bob.email.toUpperCase()} ` });
  assert.equal(invite.status, 201);
  assert.deepEqual(invite.body.user, { id: bob.id, name: "Bob" });
  assert.equal((await call("POST", "/api/friends/requests", ada.token, { email: bob.email })).status, 409);
  assert.equal((await call("POST", "/api/friends/requests", ada.token, { email: ada.email })).status, 400);

  // Seul le destinataire peut accepter
  assert.equal((await call("PUT", `/api/friends/requests/${invite.body.id}/accept`, ada.token)).status, 404);
  const bobList = (await call("GET", "/api/friends", bob.token)).body;
  assert.equal(bobList.incoming[0].user.name, "Ada");
  const accepted = await call("PUT", `/api/friends/requests/${invite.body.id}/accept`, bob.token);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, "accepted");
  assert.equal((await call("POST", "/api/friends/requests", bob.token, { email: ada.email })).status, 409);

  // Amis : la création « amis » est visible, la privée non
  const activity = (await call("GET", "/api/friends/activity", bob.token)).body;
  assert.deepEqual(activity.map((c) => c.title), ["Pour mes amis"]);
  assert.equal((await call("GET", `/api/hub/creations/${shared.id}`, bob.token)).status, 200);
  assert.equal((await call("GET", `/api/hub/creations/${secret.id}`, bob.token)).status, 404);

  // Bob peut remixer la création partagée, pas la privée
  const remix = await call("POST", "/api/creations", bob.token, performance("Remix de Bob", { remixOf: [shared.id] }));
  assert.equal(remix.status, 201);
  assert.deepEqual(remix.body.remixOf, [shared.id]);
  const forbidden = await call("POST", "/api/creations", bob.token, performance("Non", { remixOf: [secret.id] }));
  assert.equal(forbidden.status, 400);

  // Arrêt du partage : repasser en privée
  await call("PUT", `/api/creations/${shared.id}/visibility`, ada.token, { visibility: "private" });
  assert.deepEqual((await call("GET", "/api/friends/activity", bob.token)).body, []);
  assert.equal((await call("GET", `/api/hub/creations/${shared.id}`, bob.token)).status, 404);

  // Partage rétabli, puis Bob retire Ada : plus d'accès
  await call("PUT", `/api/creations/${shared.id}/visibility`, ada.token, { visibility: "friends" });
  assert.equal((await call("GET", "/api/friends/activity", bob.token)).body.length, 1);
  assert.equal((await call("DELETE", `/api/friends/${invite.body.id}`, bob.token)).status, 204);
  assert.deepEqual((await call("GET", "/api/friends/activity", bob.token)).body, []);
  assert.deepEqual((await call("GET", "/api/friends", ada.token)).body.friends, []);
});

test("amis : invitations croisées acceptées d'office, refus et annulation", async () => {
  const ada = await register("Ada");
  const bob = await register("Bob");
  const cleo = await register("Cleo");

  // Bob invite Ada, puis Ada invite Bob : ils deviennent amis
  const fromBob = await call("POST", "/api/friends/requests", bob.token, { email: ada.email });
  const crossed = await call("POST", "/api/friends/requests", ada.token, { email: bob.email });
  assert.equal(crossed.status, 200);
  assert.equal(crossed.body.id, fromBob.body.id);
  assert.equal(crossed.body.status, "accepted");

  // Cleo invite Ada ; Ada refuse. Cleo invite Bob puis annule.
  const toAda = await call("POST", "/api/friends/requests", cleo.token, { email: ada.email });
  assert.equal((await call("DELETE", `/api/friends/${toAda.body.id}`, ada.token)).status, 204);
  const toBob = await call("POST", "/api/friends/requests", cleo.token, { email: bob.email });
  assert.equal((await call("DELETE", `/api/friends/${toBob.body.id}`, cleo.token)).status, 204);
  assert.deepEqual((await call("GET", "/api/friends", cleo.token)).body, { friends: [], incoming: [], outgoing: [] });

  // Un tiers ne peut pas supprimer une relation qui n'est pas la sienne
  assert.equal((await call("DELETE", `/api/friends/${fromBob.body.id}`, cleo.token)).status, 404);
  assert.equal((await call("POST", "/api/friends/requests", ada.token, { email: "inconnu@example.test" })).status, 404);
});

test("activité : paginée, plus récentes d'abord, publiques et « amis » seulement", async () => {
  const ada = await register("Ada");
  const bob = await register("Bob");
  const invite = await call("POST", "/api/friends/requests", ada.token, { email: bob.email });
  await call("PUT", `/api/friends/requests/${invite.body.id}/accept`, bob.token);
  await createCreation(ada, "Une", "friends");
  await createCreation(ada, "Deux", "public");
  await createCreation(ada, "Privée");

  const page1 = (await call("GET", "/api/friends/activity?limit=1", bob.token)).body;
  assert.deepEqual(page1.map((c) => c.title), ["Deux"]);
  const before = encodeURIComponent(page1[0].createdAt);
  const page2 = (await call("GET", `/api/friends/activity?limit=5&before=${before}`, bob.token)).body;
  assert.deepEqual(page2.map((c) => c.title), ["Une"]);
  assert.equal((await call("GET", "/api/friends/activity?before=hier", bob.token)).status, 400);
});

test("musiques : un fichier envoyé se relit à l'identique (mix enregistré en WAV)", async () => {
  const ada = await register("Ada");
  // Petit WAV : en-tête de 44 octets + 4 octets de données
  const wav = Buffer.alloc(48);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  const body = new FormData();
  body.append("audio", new Blob([wav], { type: "audio/wav" }), "mix.wav");
  body.append("title", "Mix A + B");
  const headers = { Authorization: `Bearer ${ada.token}` };

  const created = await fetch(`${base}/api/tracks`, { method: "POST", headers, body });
  assert.equal(created.status, 201);
  const track = await created.json();
  assert.equal(track.title, "Mix A + B");

  // Régression : le dossier du projet commence par un point (".....MASTER") ;
  // sans l'option `root` de sendFile, Express le prenait pour un fichier caché (404)
  const audio = await fetch(`${base}/api/tracks/${track.id}/audio`, { headers });
  assert.equal(audio.status, 200);
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav);

  assert.equal((await fetch(`${base}/api/tracks/${track.id}`, { method: "DELETE", headers })).status, 204);
});

test("suppression de compte : créations et relations d'amitié supprimées", async () => {
  const ada = await register("Ada");
  const bob = await register("Bob");
  const invite = await call("POST", "/api/friends/requests", ada.token, { email: bob.email });
  await call("PUT", `/api/friends/requests/${invite.body.id}/accept`, bob.token);
  await createCreation(ada, "Partagée", "friends");

  assert.equal((await call("DELETE", "/api/users/me", ada.token)).status, 200);
  assert.equal(await Creation.countDocuments({ ownerId: ada.id }), 0);
  assert.equal(await Friendship.countDocuments({ $or: [{ requester: ada.id }, { recipient: ada.id }] }), 0);
  assert.deepEqual((await call("GET", "/api/friends", bob.token)).body.friends, []);
  assert.deepEqual((await call("GET", "/api/friends/activity", bob.token)).body, []);
});
