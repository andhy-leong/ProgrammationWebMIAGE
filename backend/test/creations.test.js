import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { Creation, MAX_EVENTS } from "../src/models/Creation.js";
import { User } from "../src/models/User.js";
import {
  escapeRegex,
  HUB_DEFAULT_LIMIT,
  HUB_MAX_LIMIT,
  isValidSlot,
  isValidVisibility,
  parseHubQuery,
  withBefore,
  validateCreationInput,
} from "../src/validation/creation.js";

/*
 * Ces tests ne nécessitent pas MongoDB : ils vérifient la validation, le schéma
 * et les réponses HTTP renvoyées AVANT tout accès à la base (401, 400, 404).
 */

let server, base, authHeader;

/** Exemple de création valide, réutilisé et modifié dans chaque test. */
function validBody(overrides = {}) {
  return {
    title: "  Ma première perf  ",
    durationMs: 4000,
    initialPreset: "Flexi - mindblob",
    events: [
      { t: 1500, type: "preset", preset: "Geiss - Reaction Diffusion 2" },
      { t: 200, type: "note", note: "La4", frequency: 440, durationMs: 300 },
    ],
    thumbnail: null,
    slot: 2,
    ...overrides,
  };
}

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const secret = process.env.JWT_SECRET || "tp1-development-secret";
  const token = jwt.sign({ sub: new mongoose.Types.ObjectId().toString(), email: "creator@example.com" }, secret);
  authHeader = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
});

test.after(() => server.close());

// ---------- Validation (fonction pure) ----------

test("validation : une création valide est nettoyée et triée", () => {
  const { value, error } = validateCreationInput(validBody());
  assert.equal(error, undefined);
  assert.equal(value.title, "Ma première perf");
  assert.equal(value.slot, 2);
  // Les événements sont remis dans l'ordre chronologique
  assert.deepEqual(value.events.map((e) => e.t), [200, 1500]);
});

test("validation : les champs inconnus (ownerId, visibility…) sont ignorés", () => {
  const { value } = validateCreationInput(
    validBody({ ownerId: "hack", visibility: "public", $where: "1", events: [{ t: 10, type: "preset", preset: "X", extra: 1 }] }),
  );
  assert.equal(value.ownerId, undefined);
  assert.equal(value.visibility, undefined);
  assert.equal(value.$where, undefined);
  assert.deepEqual(value.events[0], { t: 10, type: "preset", preset: "X" });
});

test("validation : titre, durée et effet de départ obligatoires", () => {
  assert.match(validateCreationInput(validBody({ title: "   " })).error, /titre/);
  assert.match(validateCreationInput(validBody({ title: "x".repeat(81) })).error, /titre/);
  assert.match(validateCreationInput(validBody({ durationMs: 0 })).error, /Durée/);
  assert.match(validateCreationInput(validBody({ durationMs: 11 * 60 * 1000 })).error, /Durée/);
  assert.match(validateCreationInput(validBody({ initialPreset: "" })).error, /effet de départ/);
  assert.match(validateCreationInput(null).error, /JSON/);
});

test("validation : événements incorrects refusés", () => {
  const bad = (event) => validateCreationInput(validBody({ events: [event] })).error;
  assert.match(bad({ t: 5000, type: "preset", preset: "X" }), /Instant/); // après la fin
  assert.match(bad({ t: -1, type: "preset", preset: "X" }), /Instant/);
  assert.match(bad({ t: 10, type: "boom" }), /Type/);
  assert.match(bad({ t: 10, type: "note", note: "La4", frequency: 5, durationMs: 10 }), /Fréquence/);
  assert.match(bad({ t: 10, type: "note", note: "", frequency: 440, durationMs: 10 }), /note/);
  assert.match(bad({ t: 10, type: "preset", preset: "" }), /effet/);
  assert.match(validateCreationInput(validBody({ events: "pas une liste" })).error, /events/);
});

test("validation : trop d'événements refusés", () => {
  const events = Array.from({ length: MAX_EVENTS + 1 }, () => ({ t: 1, type: "preset", preset: "X" }));
  assert.match(validateCreationInput(validBody({ events })).error, /events/);
});

test("validation : miniature JPEG uniquement", () => {
  assert.equal(validateCreationInput(validBody({ thumbnail: "data:image/jpeg;base64,AAAA" })).error, undefined);
  assert.match(validateCreationInput(validBody({ thumbnail: "data:image/png;base64,AAAA" })).error, /Miniature/);
  assert.match(validateCreationInput(validBody({ thumbnail: "javascript:alert(1)" })).error, /Miniature/);
});

test("validation : emplacements 0 à 7 ou null", () => {
  assert.equal(isValidSlot(null), true);
  assert.equal(isValidSlot(0), true);
  assert.equal(isValidSlot(7), true);
  assert.equal(isValidSlot(8), false);
  assert.equal(isValidSlot(-1), false);
  assert.equal(isValidSlot(1.5), false);
  assert.equal(isValidSlot("2"), false);
  assert.match(validateCreationInput(validBody({ slot: 9 })).error, /Emplacement/);
});

test("validation : remixOf (mix de deux créations)", () => {
  const [idA, idB] = [new mongoose.Types.ObjectId().toString(), new mongoose.Types.ObjectId().toString()];
  // Absent : liste vide
  assert.deepEqual(validateCreationInput(validBody()).value.remixOf, []);
  assert.deepEqual(validateCreationInput(validBody({ remixOf: [idA, idB] })).value.remixOf, [idA, idB]);
  // Doublons supprimés
  assert.deepEqual(validateCreationInput(validBody({ remixOf: [idA, idA] })).value.remixOf, [idA]);
  // Refusés : pas une liste, trop d'identifiants, identifiant invalide ou opérateur MongoDB
  for (const remixOf of ["abc", [idA, idB, idA], ["pas-un-id"], [{ $ne: null }]]) {
    assert.match(validateCreationInput(validBody({ remixOf })).error, /remixOf/);
  }
});

// ---------- Schéma Mongoose ----------

test("schéma : valeurs par défaut et relation avec User", () => {
  const creation = new Creation({
    ownerId: new mongoose.Types.ObjectId(),
    title: "Test",
    durationMs: 1000,
    initialPreset: "X",
    events: [],
  });
  assert.equal(creation.visibility, "private");
  assert.equal(creation.slot, null);
  assert.equal(Creation.schema.path("ownerId").options.ref, "User");
  assert.equal(creation.validateSync(), undefined);

  const publicShape = creation.toPublic();
  assert.deepEqual(Object.keys(publicShape).sort(), [
    "createdAt", "durationMs", "events", "id", "initialPreset", "ownerId", "remixOf", "slot", "thumbnail", "title", "updatedAt", "visibility",
  ]);
  assert.deepEqual(publicShape.remixOf, []);
});

test("schéma : remixOf référence des créations, 2 au maximum", () => {
  assert.equal(Creation.schema.path("remixOf").options.type[0].ref, "Creation");
  const ids = [1, 2, 3].map(() => new mongoose.Types.ObjectId());
  const creation = new Creation({ ownerId: ids[0], title: "Mix", durationMs: 1000, initialPreset: "X", remixOf: ids });
  assert.ok(creation.validateSync().errors.remixOf);
});

test("schéma : visibilité et emplacement hors limites refusés", () => {
  const creation = new Creation({
    ownerId: new mongoose.Types.ObjectId(),
    title: "Test",
    durationMs: 1000,
    initialPreset: "X",
    visibility: "secret",
    slot: 12,
  });
  const error = creation.validateSync();
  assert.ok(error.errors.visibility);
  assert.ok(error.errors.slot);
});

// ---------- HTTP (sans accès à la base) ----------

test("HTTP : toutes les routes /api/creations et /api/hub exigent un JWT", async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const calls = [
    ["GET", "/api/creations"],
    ["POST", "/api/creations"],
    ["GET", `/api/creations/${id}`],
    ["PUT", `/api/creations/${id}`],
    ["PUT", `/api/creations/${id}/slot`],
    ["DELETE", `/api/creations/${id}`],
    ["PUT", `/api/creations/${id}/visibility`],
    ["GET", "/api/hub/creations"],
    ["GET", `/api/hub/creations/${id}`],
  ];
  for (const [method, url] of calls) {
    const response = await fetch(base + url, { method });
    assert.equal(response.status, 401, `${method} ${url}`);
  }
});

test("HTTP : POST /api/creations invalide renvoie 400", async () => {
  const response = await fetch(base + "/api/creations", {
    method: "POST",
    headers: authHeader,
    body: JSON.stringify(validBody({ title: "" })),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /titre/);
});

test("HTTP : identifiant invalide renvoie 404", async () => {
  for (const method of ["GET", "DELETE"]) {
    const response = await fetch(base + "/api/creations/pas-un-id", { method, headers: authHeader });
    assert.equal(response.status, 404, method);
  }
});

test("HTTP : PUT slot et PUT titre invalides renvoient 400", async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const slot = await fetch(`${base}/api/creations/${id}/slot`, {
    method: "PUT",
    headers: authHeader,
    body: JSON.stringify({ slot: 42 }),
  });
  assert.equal(slot.status, 400);

  const title = await fetch(`${base}/api/creations/${id}`, {
    method: "PUT",
    headers: authHeader,
    body: JSON.stringify({ title: "   " }),
  });
  assert.equal(title.status, 400);
});

// ---------- Étape 3 : hub public ----------

test("validation : visibilités autorisées", () => {
  for (const visibility of ["private", "friends", "public"]) {
    assert.equal(isValidVisibility(visibility), true);
  }
  for (const visibility of ["secret", "", null, undefined, { $ne: null }]) {
    assert.equal(isValidVisibility(visibility), false);
  }
});

test("validation : paramètres de recherche du hub", () => {
  assert.deepEqual(parseHubQuery({}).value, { q: "", limit: HUB_DEFAULT_LIMIT, before: null });
  assert.deepEqual(parseHubQuery({ q: "  lune ", limit: "10" }).value, { q: "lune", limit: 10, before: null });
  // Pagination
  const date = "2026-11-28T10:00:00.000Z";
  assert.equal(parseHubQuery({ before: date }).value.before.toISOString(), date);
  assert.match(parseHubQuery({ before: "hier" }).error, /before/);
  assert.match(parseHubQuery({ before: { $gt: "" } }).error, /before/);
  assert.deepEqual(withBefore({ visibility: "public" }, null), { visibility: "public" });
  assert.deepEqual(withBefore({ visibility: "public" }, new Date(date)), { visibility: "public", createdAt: { $lt: new Date(date) } });
  assert.match(parseHubQuery({ limit: "0" }).error, /limit/);
  assert.match(parseHubQuery({ limit: String(HUB_MAX_LIMIT + 1) }).error, /limit/);
  assert.match(parseHubQuery({ limit: "abc" }).error, /limit/);
  // Express transforme ?q[$ne]=x en objet : refusé
  assert.match(parseHubQuery({ q: { $ne: "x" } }).error, /q doit/);
  assert.match(parseHubQuery({ q: ["a", "b"] }).error, /q doit/);
  assert.match(parseHubQuery({ q: "x".repeat(101) }).error, /q doit/);
});

test("recherche : le texte saisi est cherché tel quel (pas d'expression régulière)", () => {
  const pattern = new RegExp(escapeRegex("a.b*(c)?[d]"), "i");
  assert.equal(pattern.test("A.B*(C)?[D]"), true);
  assert.equal(pattern.test("axbbbc"), false);
});

test("schéma : forme publiée dans le hub (sans pad ni e-mail)", () => {
  const owner = new User({ name: "Ada", email: "ada@example.com" });
  const creation = new Creation({ ownerId: owner._id, title: "Pub", durationMs: 1000, initialPreset: "X", slot: 3 });
  // Sans populate : le nom est inconnu, sans erreur
  assert.equal(creation.toHub().ownerName, "Utilisateur inconnu");

  // Équivalent de populate("ownerId", "name")
  creation.ownerId = owner;
  const shape = creation.toHub();
  assert.equal(shape.slot, undefined);
  assert.equal(shape.ownerName, "Ada");
  assert.equal(shape.ownerId, owner.id);
  assert.equal(JSON.stringify(shape).includes("ada@example.com"), false);
});

test("HTTP : visibilité invalide et recherche invalide renvoient 400", async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const visibility = await fetch(`${base}/api/creations/${id}/visibility`, {
    method: "PUT",
    headers: authHeader,
    body: JSON.stringify({ visibility: "everyone" }),
  });
  assert.equal(visibility.status, 400);

  const search = await fetch(`${base}/api/hub/creations?limit=500`, { headers: authHeader });
  assert.equal(search.status, 400);
});

test("HTTP : identifiant invalide dans le hub renvoie 404", async () => {
  const response = await fetch(`${base}/api/hub/creations/pas-un-id`, { headers: authHeader });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).message, "Création publique inconnue");
});
