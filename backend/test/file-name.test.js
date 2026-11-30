import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { fixFileNameEncoding } from "../src/utils/file-name.js";
import { Track } from "../src/models/Track.js";

test("répare les accents cassés par une lecture en latin1", () => {
  assert.equal(
    fixFileNameEncoding("Les Sardines - Patrick SÃ©bastien (KaraokÃ©).mp3"),
    "Les Sardines - Patrick Sébastien (Karaoké).mp3",
  );
  // « à » en UTF-8 = octets C3 A0 ; lu en latin1, A0 devient une espace insécable ( )
  assert.equal(fixFileNameEncoding("Ã§a fait dÃ©jÃ  lÃ "), "ça fait déjà là");
});

test("laisse intact un nom déjà correct (on peut réparer plusieurs fois)", () => {
  assert.equal(fixFileNameEncoding("Sébastien.mp3"), "Sébastien.mp3");
  assert.equal(fixFileNameEncoding("é"), "é");
  assert.equal(fixFileNameEncoding("blues.mp3"), "blues.mp3");
  assert.equal(fixFileNameEncoding("Prix 5 € 🎸.mp3"), "Prix 5 € 🎸.mp3");
  assert.equal(fixFileNameEncoding(fixFileNameEncoding("SÃ©bastien")), "Sébastien");
});

test("toPublic renvoie le nom et le titre réparés d'une ancienne piste", () => {
  const track = new Track({
    ownerId: new mongoose.Types.ObjectId(),
    title: "KaraokÃ©.mp3",
    originalName: "KaraokÃ©.mp3",
    storedName: "x.mp3",
    mimeType: "audio/mpeg",
    size: 42,
  });

  const output = track.toPublic();
  assert.equal(output.title, "Karaoké.mp3");
  assert.equal(output.originalName, "Karaoké.mp3");
});
