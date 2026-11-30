import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { PlayHistory } from "../src/models/PlayHistory.js";
import { Track } from "../src/models/Track.js";
import { HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT, parseHistoryLimit, validateHistoryInput } from "../src/validation/history.js";

/*
 * Ces tests ne nécessitent pas MongoDB : ils vérifient la validation, le schéma
 * et les réponses HTTP renvoyées AVANT tout accès à la base (401, 400).
 */

let server, base, authHeader;

test.before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const secret = process.env.JWT_SECRET || "tp1-development-secret";
  const token = jwt.sign({ sub: new mongoose.Types.ObjectId().toString(), email: "history@example.com" }, secret);
  authHeader = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
});

test.after(() => server.close());

// ---------- Validation ----------

test("historique : limit absent, invalide ou trop grand est ramené dans les bornes", () => {
  assert.equal(parseHistoryLimit({}), HISTORY_DEFAULT_LIMIT);
  assert.equal(parseHistoryLimit({ limit: "abc" }), HISTORY_DEFAULT_LIMIT);
  assert.equal(parseHistoryLimit({ limit: "0" }), HISTORY_DEFAULT_LIMIT);
  assert.equal(parseHistoryLimit({ limit: "2.5" }), HISTORY_DEFAULT_LIMIT);
  assert.equal(parseHistoryLimit({ limit: "20" }), 20);
  assert.equal(parseHistoryLimit({ limit: "5000" }), HISTORY_MAX_LIMIT);
});

test("historique : trackId absent, invalide ou injecté est refusé", () => {
  for (const body of [undefined, {}, { trackId: "" }, { trackId: "abc" }, { trackId: { $gt: "" } }, { trackId: 42 }]) {
    assert.ok(validateHistoryInput(body).error, `refusé : ${JSON.stringify(body)}`);
  }
  const id = new mongoose.Types.ObjectId().toString();
  assert.deepEqual(validateHistoryInput({ trackId: id }), { value: id });
});

// ---------- Schéma ----------

test("historique : toPublic renvoie l'écoute avec la piste au format public", () => {
  const track = new Track({
    ownerId: new mongoose.Types.ObjectId(),
    title: "Blues",
    originalName: "b.mp3",
    storedName: "secret.mp3",
    mimeType: "audio/mpeg",
    size: 42,
  });
  const entry = new PlayHistory({ userId: track.ownerId, track: track._id });
  entry.track = track;

  const output = entry.toPublic();
  assert.equal(output.track.title, "Blues");
  assert.ok(output.playedAt instanceof Date);
  // Le nom de stockage sur le disque ne doit jamais sortir
  assert.equal(output.track.storedName, undefined);
});

// ---------- HTTP (avant la base) ----------

test("historique : toutes les routes exigent un token", async () => {
  for (const method of ["GET", "POST", "DELETE"]) {
    const response = await fetch(base + "/api/history", { method });
    assert.equal(response.status, 401, method);
  }
  const counts = await fetch(base + "/api/history/counts");
  assert.equal(counts.status, 401, "GET /counts");
});

test("historique : POST refuse un trackId invalide (400)", async () => {
  const response = await fetch(base + "/api/history", {
    method: "POST",
    headers: authHeader,
    body: JSON.stringify({ trackId: "pas-un-id" }),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /trackId/);
});
