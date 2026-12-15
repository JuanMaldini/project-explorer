import assert from "node:assert/strict";
import { test } from "node:test";

import { extractFolderCode } from "./library.js";
import {
  DEFAULT_NDA_CLIENTS,
  clientsOfPath,
  isProjectOfClients,
  parseNdaClients,
} from "./nda.js";

const CODES = DEFAULT_NDA_CLIENTS.map((client) => client.code);

// The same table is checked in vision-service/tests/test_scanner.py.
const FOLDERS = {
  "ARC029- Sala de Espera": "ARC029",
  "FCi011-First Data": "FCI011",
  "FCi-015-Vivex": "FCI015",
  "FCI018 - Google cafe": "FCI018",
  "Final-FCi011-First Data": "FCI011",
  "Preview - MOH010": "MOH010",
  "MOH06-Condo common area": "MOH006",
  "AOS12-UWG Ingram Library": "AOS012",
  "GDOT003-CMU": "GDOT003",
  "AI003-Shore Capital": "AI003",
  "SEAL-002-R1-Targus": "SEAL002",
  "12D004-Grambling ANIMATION": "12D004",
  "BIP002 ex BEA002-Emperors College": "BIP002",
  "MANUAL01": "",
  "WINDOW 001": "",
  "Cam01": "",
  "CAM 01": "",
  "XMAS2026 - Video Navidad": "",
  "OTSUKA-Cafe": "",
  "permanent links 2": "",
  "00Renders Chetos": "",
};

test("extractFolderCode reads codes as people type them", () => {
  for (const [name, code] of Object.entries(FOLDERS)) assert.equal(extractFolderCode(name), code, name);
});

test("the folder decides the client, whatever the file is called", () => {
  const isFile = true;
  assert.deepEqual([...clientsOfPath("\\\\server\\Jobs3\\MFD002-Close-ups\\Preview\\x.jpg", { isFile })], ["MFD"]);
  assert.deepEqual(
    [...clientsOfPath("\\\\server\\Jobs3\\permanent links 2\\FCI\\Final-FCi011-First Data\\a.jpg", { isFile })],
    ["FCI"],
  );
  assert.deepEqual([...clientsOfPath("J:\\TEC025-Env\\Preview\\SPT002-View.jpg", { isFile })], ["TEC", "SPT"]);
  assert.deepEqual([...clientsOfPath("J:\\LOT004-Seals\\Final\\man001.png", { isFile })], ["LOT"]);
});

test("isProjectOfClients looks at title, folder and images", () => {
  assert.equal(isProjectOfClients({ title: "GLO004-Corby", path: "", images: [] }, CODES), true);
  assert.equal(isProjectOfClients({ title: "Lobby", path: "\\\\s\\Jobs3\\MOH018-New", images: [] }, CODES), true);
  assert.equal(isProjectOfClients({ title: "Lobby", images: ["\\\\s\\J\\ARC029-Sala\\a.jpg"] }, CODES), true);
  assert.equal(isProjectOfClients({ title: "CCN150", path: "\\\\s\\J\\CCN150-x", images: [] }, CODES), false);
  assert.equal(isProjectOfClients({ title: "GLO004", images: [] }, []), false);
});

test("a damaged or empty list falls back to the default one", () => {
  assert.equal(CODES.length, 20);
  for (const text of ["", "{", "[]", "{}", '[{"code":"?"}]']) {
    assert.equal(parseNdaClients(text), DEFAULT_NDA_CLIENTS);
  }
  assert.deepEqual(parseNdaClients('\uFEFF[{"code":" abc "},{"code":"ABC","name":"Abc Inc"}]'), [
    { code: "ABC", name: "Abc Inc" },
  ]);
});
